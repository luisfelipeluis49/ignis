// Entry point "gateway": HTTP API and stream socket on HOST:PORT (default 0.0.0.0:8080).
import { createAsrAdapter } from "../asr/index.ts";
import {
  ConfigError,
  loadApiUrl,
  loadDemoLoginConfig,
  loadGatewayConfig,
  loadModelConfig,
  loadSignInOrigins,
  loadTtsConfig,
  loadVoiceConfig,
  readDevTls,
} from "../config.ts";
import { createEmail } from "../integrations/email.ts";
import { createIdentity } from "../integrations/identity-factory.ts";
import { createIntegrations } from "../integrations/index.ts";
import { createObjects } from "../integrations/objects.ts";
import { DEFAULT_SETTINGS } from "../intelligence/index.ts";
import { createLog, errorCode } from "../log.ts";
import { valkeyPackStore } from "../memory/packstore.ts";
import { createModel } from "../models/index.ts";
import { loadReportModelConfig } from "../models/report-config.ts";
import { valkeyPracticeSessions } from "../practice/registry.ts";
import { guardProcess, onShutdown } from "../process.ts";
import { loadRetentionDays, openStorage } from "../storage/index.ts";
import { connectDependencies } from "../storage/ready.ts";
import { AskedWordAudio } from "../tts/cache.ts";
import { createTts } from "../tts/index.ts";
import { createEmbedder } from "../voice/embedder.ts";
import type { VoiceOptions } from "../voice/index.ts";
import { createPublisher } from "../workers/queue.ts";
import { storagePeople } from "./auth.ts";
import { valkeyClusterTransport } from "./cluster.ts";
import { valkeyRateLimiter } from "./ratelimit.ts";
import { valkeyTokenRevocation } from "./revocation.ts";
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
    // Asked words are said aloud when speech synthesis is set up. No engine is chosen yet, so
    // outside dev the gateway runs without it until IGNIS_TTS_ENGINE is set.
    let speech: AskedWordAudio | undefined;
    if (process.env.IGNIS_TTS_ENGINE || loaded.env === "dev") {
      const tts = loadTtsConfig(process.env, loaded.env);
      speech = new AskedWordAudio(createTts(tts, log), tts.voices);
    }
    // IGNIS_PRACTICE_URL: the practice service, when no load balancer routes to it.
    const practiceUrl = process.env.IGNIS_PRACTICE_URL || undefined;
    if (practiceUrl && !/^wss?:\/\/[A-Za-z0-9.:[\]-]+$/.test(practiceUrl))
      throw new ConfigError("IGNIS_PRACTICE_URL must be ws://host[:port] or wss://host[:port]");
    // IGNIS_SIGN_IN_URL: the web app's sign-in address, for the emailed link and for CORS. Never
    // taken from a request. Without a sender (createEmail) sign-in answers 503.
    const url =
      process.env.IGNIS_SIGN_IN_URL ||
      (loaded.env === "dev" ? "http://localhost:5173/sign-in" : "");
    if (url && !/^https?:\/\/[A-Za-z0-9.-]+(:\d{1,5})?(\/[A-Za-z0-9._~/-]*)?$/.test(url))
      throw new ConfigError(
        "IGNIS_SIGN_IN_URL must be an http(s) address without query or fragment",
      );
    const email = createEmail(process.env);
    if (email && loaded.env !== "dev" && !url.startsWith("https://"))
      throw new ConfigError("IGNIS_SIGN_IN_URL must be https to send sign-in links");
    const signIn = { url, email, otherOrigins: loadSignInOrigins(process.env) };
    // The identity service sends the browser back to the same page, with a code (D-077).
    const identity = createIdentity(process.env);
    if (identity && loaded.env !== "dev" && !url.startsWith("https://"))
      throw new ConfigError("IGNIS_SIGN_IN_URL must be https for single sign-on");
    const recognisers = { asr, systemAsr };
    // Glossary terms are extracted with the report model (10.3). Optional here: outside dev the
    // gateway runs without extraction unless IGNIS_REPORT_MODEL is set for it too.
    const extracts = process.env.IGNIS_REPORT_MODEL || loaded.env === "dev";
    const terms = extracts
      ? { model: createModel(loadReportModelConfig(process.env, loaded.env)) }
      : {};
    const port = createIntegrations(process.env);
    const integrations = { port, ...terms };
    const exports = createObjects(process.env);
    const apiUrl = loadApiUrl(process.env, loaded.env);
    const tls = readDevTls(process.env, loaded.env);
    const web = {
      apiUrl,
      tls,
      practiceUrl,
      signIn,
      integrations,
      calendar: port,
      exports,
      identity,
    };
    // Off unless IGNIS_VOICEPRINTS is true; refused outside dev (D-057).
    const voiceConfig = loadVoiceConfig(process.env, loaded.env);
    let voice: VoiceOptions | undefined;
    if (voiceConfig.enabled) {
      const { key, threshold } = voiceConfig;
      voice = { embedder: createEmbedder(loaded.env), key, threshold };
    }
    const demoLogin = loadDemoLoginConfig(process.env, loaded.env);
    return {
      ...loaded,
      recognisers,
      model,
      decision,
      retentionDays,
      speech,
      voice,
      ...(demoLogin ? { demoLogin } : {}),
      ...web,
    };
  } catch (error) {
    // Configuration messages name variables, never values, so they are safe to write.
    if (error instanceof ConfigError) process.stderr.write(`gateway: ${error.message}\n`);
    else log("fatal", { service: "gateway", code: errorCode(error) });
    process.exit(1);
  }
}

const { env, host, port, databaseUrl, redisUrl, signingKey, region, ...rest } = config();
const { recognisers, limits, ...cards } = rest;
const dependencies = connectDependencies(databaseUrl, redisUrl, log);
const storage = openStorage({
  databaseUrl,
  retentionDays: cards.retentionDays,
  onError: (code) => log("postgres_error", { code }),
});
const queue = createPublisher(redisUrl, log);
const practiceSessions = valkeyPracticeSessions(redisUrl, log);

const limiter = valkeyRateLimiter(redisUrl, log);
const packs = valkeyPackStore(redisUrl, log);
const revocation = valkeyTokenRevocation(redisUrl, log);
const cluster = valkeyClusterTransport(redisUrl, log);

const gateway = createGateway({
  env,
  signingKey,
  region,
  people: storagePeople(storage, region),
  signIn: { ...cards.signIn, limiter },
  identity: cards.identity,
  limiter,
  revocation,
  cluster,
  integrations: cards.integrations,
  calendar: cards.calendar,
  ...(cards.apiUrl ? { apiUrl: cards.apiUrl } : {}),
  ...(cards.tls ? { tls: cards.tls } : {}),
  exports: cards.exports,
  packs,
  dependencies,
  ...recognisers,
  limits,
  model: cards.model,
  decision: cards.decision,
  slow: { queue, storage },
  ...(cards.demoLogin ? { demoLogin: cards.demoLogin } : {}),
  ...(cards.speech ? { speech: cards.speech } : {}),
  ...(cards.voice ? { voice: cards.voice } : {}),
  practice: {
    sessions: practiceSessions,
    ...(cards.practiceUrl ? { url: cards.practiceUrl } : {}),
  },
  log,
});

log("listening", { service: "gateway", port: gateway.listen(host, port) });

onShutdown(async () => {
  await gateway.close();
  await cluster.close();
  await queue.close();
  await practiceSessions.close();
  await limiter.close();
  await packs.close();
  await revocation.close();
  await storage.close();
  await dependencies.close();
  log("stopped", { service: "gateway" });
});
