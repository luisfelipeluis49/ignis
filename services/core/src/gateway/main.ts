// Entry point "gateway": HTTP API and stream socket on HOST:PORT (default 0.0.0.0:8080).
import { createAsrAdapter } from "../asr/index.ts";
import { ConfigError, loadGatewayConfig } from "../config.ts";
import { createLog, errorCode } from "../log.ts";
import { guardProcess, onShutdown } from "../process.ts";
import { connectDependencies } from "../storage/ready.ts";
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
    return { ...loaded, recognisers: { asr, systemAsr } };
  } catch (error) {
    // Configuration messages name variables, never values, so they are safe to write.
    if (error instanceof ConfigError) process.stderr.write(`gateway: ${error.message}\n`);
    else log("fatal", { service: "gateway", code: errorCode(error) });
    process.exit(1);
  }
}

const { env, host, port, databaseUrl, redisUrl, signingKey, recognisers, limits } = config();
const dependencies = connectDependencies(databaseUrl, redisUrl, log);

const gateway = createGateway({
  env,
  signingKey,
  dependencies,
  ...recognisers,
  limits,
  log,
});

log("listening", { service: "gateway", port: gateway.listen(host, port) });

onShutdown(async () => {
  await gateway.close();
  await dependencies.close();
  log("stopped", { service: "gateway" });
});
