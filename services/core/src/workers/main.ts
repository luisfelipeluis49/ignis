// Entry point "workers" (slow path): takes the queue the gateway fills, keeps word cards, writes
// reports after stop and deletes what has outlived its retention.
import { Redis } from "iovalkey";
import { ConfigError, loadEnv } from "../config.ts";
import { createEmail } from "../integrations/email.ts";
import { createObjects } from "../integrations/objects.ts";
import { createLog, errorCode } from "../log.ts";
import { valkeyPackStore } from "../memory/packstore.ts";
import { createModel } from "../models/index.ts";
import { loadReportModelConfig } from "../models/report-config.ts";
import { guardProcess, onShutdown } from "../process.ts";
import { loadRetentionDays, openStorage } from "../storage/index.ts";
import { dataJobs } from "./datajobs.ts";
import { dropQueued, type Notify, queueNames, startConsumer } from "./queue.ts";
import { loadRecoveryStaleMs, recoverOrphanedSessions } from "./recovery.ts";
import { slowPath } from "./slowpath.ts";

const PURGE_EVERY_MS = 3600_000;
const HEARTBEAT_MS = 60_000;
const JOBS_EVERY_MS = 5000;
const RECOVERY_EVERY_MS = 60_000;

const log = createLog();
guardProcess(log, "workers");

function config() {
  try {
    const env = loadEnv(process.env);
    const { DATABASE_URL: databaseUrl, REDIS_URL: redisUrl } = process.env;
    if (!databaseUrl) throw new ConfigError("DATABASE_URL is not set");
    if (!redisUrl) throw new ConfigError("REDIS_URL is not set");
    const retentionDays = loadRetentionDays(process.env);
    // Staging and production refuse to start without a report model (D-001: there is no default).
    const model = createModel(loadReportModelConfig(process.env, env));
    // Without a bucket (or a dev directory) exports fail; without a sender there is no notice.
    const objects = createObjects(process.env);
    const email = createEmail(process.env);
    const webUrl = process.env.IGNIS_SIGN_IN_URL ?? "";
    const staleAfterMs = loadRecoveryStaleMs(process.env);
    return { databaseUrl, redisUrl, retentionDays, model, objects, email, webUrl, staleAfterMs };
  } catch (error) {
    // Configuration messages name variables, never values.
    if (error instanceof ConfigError) process.stderr.write(`workers: ${error.message}\n`);
    else log("fatal", { service: "workers", code: errorCode(error) });
    process.exit(1);
  }
}

const { databaseUrl, redisUrl, retentionDays, model, objects, email, webUrl, staleAfterMs } =
  config();
const storage = openStorage({
  databaseUrl,
  retentionDays,
  onError: (code) => log("postgres_error", { code }),
});
const handle = slowPath({ storage, model, log });
const consumer = startConsumer({ redisUrl, log, handle });

// A connection of its own: the consumer's block.
const redis = new Redis(redisUrl, { maxRetriesPerRequest: 2 });
redis.on("error", (error: unknown) => log("queue_error", { code: errorCode(error) }));
const names = queueNames();
const notify: Notify = async (notification) => {
  await redis.publish(names.channel, JSON.stringify(notification));
};
const packs = valkeyPackStore(redisUrl, log);
const jobs = dataJobs({
  storage,
  caches: {
    dropQueued: (scope) => dropQueued(redis, scope),
    removePack: (company_id, session_id) => packs.remove(company_id, session_id),
  },
  objects,
  email,
  webUrl,
  log,
});

let working: Promise<void> | null = null;
function work(): void {
  working ??= (async () => {
    while (await jobs.runNext());
    await jobs.sweep();
  })()
    .catch((error) => log("data_job_failed", { code: errorCode(error) }))
    .finally(() => {
      working = null;
    });
}

let recovering: Promise<void> | null = null;
function recover(): void {
  recovering ??= recoverOrphanedSessions({
    storage,
    log,
    staleAfterMs,
    triggerStopped: (job) => handle(job, notify),
  })
    .then((summary) => {
      if (summary.recovered > 0 || summary.failed > 0) {
        log("recovery_sweep", { service: "workers", count: summary.recovered });
      }
    })
    .catch((error) => log("recovery_failed", { service: "workers", code: errorCode(error) }))
    .finally(() => {
      recovering = null;
    });
}

async function purge(): Promise<void> {
  try {
    const { utterances, reports, interventions } = await storage.purgeExpired();
    log("purged", { service: "workers", count: utterances + reports + interventions });
  } catch (error) {
    log("purge_failed", { service: "workers", code: errorCode(error) });
  }
}
const timers = [
  setInterval(() => void purge(), PURGE_EVERY_MS),
  setInterval(work, JOBS_EVERY_MS),
  setInterval(recover, RECOVERY_EVERY_MS),
  setInterval(() => log("healthy", { service: "workers" }), HEARTBEAT_MS),
];
log("started", { service: "workers" });
log("healthy", { service: "workers" });
void purge();
void recover();

onShutdown(async () => {
  for (const timer of timers) clearInterval(timer);
  await consumer.close();
  await working;
  await recovering;
  await packs.close();
  redis.disconnect();
  await storage.close();
  log("stopped", { service: "workers" });
});
