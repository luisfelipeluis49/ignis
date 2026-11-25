// Entry point "gateway": HTTP API and stream socket on HOST:PORT (default 0.0.0.0:8080).
import { createAsrAdapter } from "../asr/index.ts";
import { ConfigError, loadGatewayConfig, loadModelConfig } from "../config.ts";
import { DEFAULT_SETTINGS } from "../intelligence/index.ts";
import { createLog, errorCode } from "../log.ts";
import { createModel } from "../models/index.ts";
import { guardProcess, onShutdown } from "../process.ts";
import { loadRetentionDays, openStorage } from "../storage/index.ts";
import { connectDependencies } from "../storage/ready.ts";
import { createPublisher } from "../workers/queue.ts";
import { createGateway } from "./server.ts";

const log = createLog();
guardProcess(log, "gateway");

function config() {
  try {
    const loaded = loadGatewayConfig(process.env);
    const { engine } = loaded.asr;
    const asr = createAsrAdapter(engine, process.env, { log });
    // The fake has no speakers to tell apart: one adapter does for both.
    const systemAsr =
      engine === "fake" ? asr : createAsrAdapter(engine, process.env, { log, diarize: true });
    // Staging and production refuse to start without a judge model (D-001: there is no default).
    const model = createModel(loadModelConfig(process.env, loaded.env), {
      cardTtlMs: loaded.decision.card_ttl_ms,
    });
    const decision = { ...DEFAULT_SETTINGS, ...loaded.decision };
    const retentionDays = loadRetentionDays(process.env);
    return { ...loaded, recognisers: { asr, systemAsr }, model, decision, retentionDays };
  } catch (error) {
    // Configuration messages name variables, never values, so they are safe to write.
    if (error instanceof ConfigError) process.stderr.write(`gateway: ${error.message}\n`);
    else log("fatal", { service: "gateway", code: errorCode(error) });
    process.exit(1);
  }
}

const { env, host, port, databaseUrl, redisUrl, signingKey, recognisers, limits, ...cards } =
  config();
const dependencies = connectDependencies(databaseUrl, redisUrl, log);
const storage = openStorage({
  databaseUrl,
  retentionDays: cards.retentionDays,
  onError: (code) => log("postgres_error", { code }),
});
const queue = createPublisher(redisUrl, log);

const gateway = createGateway({
  env,
  signingKey,
  dependencies,
  ...recognisers,
  limits,
  model: cards.model,
  decision: cards.decision,
  slow: { queue, storage },
  log,
});

log("listening", { service: "gateway", port: gateway.listen(host, port) });

onShutdown(async () => {
  await gateway.close();
  await queue.close();
  await storage.close();
  await dependencies.close();
  log("stopped", { service: "gateway" });
});
