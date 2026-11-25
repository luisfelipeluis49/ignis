// Entry point "workers" (slow path): takes the queue the gateway fills, keeps word cards, writes
// reports after stop and deletes what has outlived its retention.
import { ConfigError, loadEnv } from "../config.ts";
import { createLog, errorCode } from "../log.ts";
import { createModel } from "../models/index.ts";
import { loadReportModelConfig } from "../models/report-config.ts";
import { guardProcess, onShutdown } from "../process.ts";
import { loadRetentionDays, openStorage } from "../storage/index.ts";
import { startConsumer } from "./queue.ts";
import { slowPath } from "./slowpath.ts";

const PURGE_EVERY_MS = 3600_000;
const HEARTBEAT_MS = 60_000;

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
    return { databaseUrl, redisUrl, retentionDays, model };
  } catch (error) {
    // Configuration messages name variables, never values.
    if (error instanceof ConfigError) process.stderr.write(`workers: ${error.message}\n`);
    else log("fatal", { service: "workers", code: errorCode(error) });
    process.exit(1);
  }
}

const { databaseUrl, redisUrl, retentionDays, model } = config();
const storage = openStorage({
  databaseUrl,
  retentionDays,
  onError: (code) => log("postgres_error", { code }),
});
const consumer = startConsumer({ redisUrl, log, handle: slowPath({ storage, model, log }) });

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
  setInterval(() => log("healthy", { service: "workers" }), HEARTBEAT_MS),
];
log("started", { service: "workers" });
log("healthy", { service: "workers" });
void purge();

onShutdown(async () => {
  for (const timer of timers) clearInterval(timer);
  await consumer.close();
  await storage.close();
  log("stopped", { service: "workers" });
});
