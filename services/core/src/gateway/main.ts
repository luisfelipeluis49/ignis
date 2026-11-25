// Entry point "gateway": HTTP API and stream socket on HOST:PORT (default 0.0.0.0:8080).
import { DeepgramAsr } from "../asr/deepgram.ts";
import { FakeAsr } from "../asr/fake.ts";
import { ConfigError, loadGatewayConfig } from "../config.ts";
import { createLog, errorCode } from "../log.ts";
import { guardProcess, onShutdown } from "../process.ts";
import { connectDependencies } from "../storage/ready.ts";
import { createGateway } from "./server.ts";

const log = createLog();
guardProcess(log, "gateway");

function config() {
  try {
    return loadGatewayConfig(process.env);
  } catch (error) {
    // Configuration messages name variables, never values, so they are safe to write.
    if (error instanceof ConfigError) process.stderr.write(`gateway: ${error.message}\n`);
    else log("fatal", { service: "gateway", code: errorCode(error) });
    process.exit(1);
  }
}

const { env, host, port, databaseUrl, redisUrl, signingKey, asr, limits } = config();
const dependencies = connectDependencies(databaseUrl, redisUrl, log);

function recognisers() {
  if (asr.engine === "fake") return { asr: new FakeAsr() };
  const { apiKey } = asr;
  return {
    asr: new DeepgramAsr({ apiKey, log }),
    systemAsr: new DeepgramAsr({ apiKey, log, diarize: true }),
  };
}

const gateway = createGateway({
  env,
  signingKey,
  dependencies,
  ...recognisers(),
  limits,
  log,
});

log("listening", { service: "gateway", port: gateway.listen(host, port) });

onShutdown(async () => {
  await gateway.close();
  await dependencies.close();
  log("stopped", { service: "gateway" });
});
