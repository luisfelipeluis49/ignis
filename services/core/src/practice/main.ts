// Entry point "practice" (voice loop, AGENTS.md 7.11): the stream socket of practice sessions on
// HOST:PORT. Besides the variables of the gateway it needs IGNIS_PRACTICE_MODEL and the speech
// synthesis settings. IGNIS_VOICE_MODELS_DIR (default services/core/models) holds the files of
// fetch-models.ts; without them only dev starts, with the fake turn detector.
import { createAsrAdapter } from "../asr/index.ts";
import { ConfigError, loadGatewayConfig, loadTtsConfig } from "../config.ts";
import { storagePeople } from "../gateway/auth.ts";
import { valkeyTokenRevocation } from "../gateway/revocation.ts";
import { createLog, errorCode } from "../log.ts";
import { createModel } from "../models/index.ts";
import { loadPracticeModelConfig } from "../models/practice-config.ts";
import { guardProcess, onShutdown } from "../process.ts";
import { loadRetentionDays, openStorage } from "../storage/index.ts";
import { createTts } from "../tts/index.ts";
import { createPublisher } from "../workers/queue.ts";
import { createPracticeLog } from "./log.ts";
import { valkeyPracticeSessions } from "./registry.ts";
import { buildScene, startScene } from "./scene.ts";
import { createPracticeServer } from "./server.ts";
import {
  DEFAULT_MODELS_DIR,
  startWorkerModels,
  type VoiceModels,
  VoiceModelsError,
} from "./voice.ts";

const log = createLog();
guardProcess(log, "practice");

async function setUp() {
  try {
    const loaded = loadGatewayConfig(process.env);
    const asr = createAsrAdapter(loaded.asr.engine, process.env, { log });
    const model = createModel(loadPracticeModelConfig(process.env, loaded.env));
    const speech = loadTtsConfig(process.env, loaded.env);
    const retentionDays = loadRetentionDays(process.env);
    let voiceModels: VoiceModels | null = null;
    try {
      voiceModels = await startWorkerModels(
        process.env.IGNIS_VOICE_MODELS_DIR || DEFAULT_MODELS_DIR,
        // Without its detector the service would answer at the wrong moments: restart.
        () => {
          log("fatal", { service: "practice", code: "voice_worker_lost" });
          process.exit(1);
        },
      );
    } catch (error) {
      // These messages name files, never anything said.
      if (loaded.env !== "dev")
        throw new ConfigError(
          error instanceof VoiceModelsError ? error.message : "the voice models did not load",
        );
      log("voice_models_fake", { service: "practice", code: errorCode(error) });
    }
    return { ...loaded, recogniser: asr, model, speech, retentionDays, voiceModels };
  } catch (error) {
    if (error instanceof ConfigError) process.stderr.write(`practice: ${error.message}\n`);
    else log("fatal", { service: "practice", code: errorCode(error) });
    process.exit(1);
  }
}

const config = await setUp();
const { env, host, port, databaseUrl, redisUrl, signingKey, speech, voiceModels } = config;
const { region } = config;
const storage = openStorage({
  databaseUrl,
  retentionDays: config.retentionDays,
  onError: (code) => log("postgres_error", { code }),
});
const sessions = valkeyPracticeSessions(redisUrl, log);

const queue = createPublisher(redisUrl, log);
const revocation = valkeyTokenRevocation(redisUrl, log);

const server = createPracticeServer({
  queue,
  revocation,
  env,
  signingKey,
  region,
  people: storagePeople(storage, region),
  sessions,
  asr: config.recogniser,
  model: config.model,
  tts: createTts(speech, log),
  voices: speech.voices,
  voiceModels,
  async scene(identity, session_id, { native_language, learning_language }) {
    const session = { session_id, native_language, learning_language };
    try {
      return await startScene(storage.forUser(identity), session);
    } catch (error) {
      // Without the history there is nothing to practise: Ignis chats about the work day.
      log("scene_without_history", { session_id, code: errorCode(error) });
      const empty = { cards: [], moments: [], mistakes: [], past: [] };
      const scene = buildScene({ learning_language: session.learning_language, ...empty });
      return { ...session, ...scene, history: [], phase: "scene", said_targets: [] };
    }
  },
  log,
  practiceLog: createPracticeLog(),
});

log("listening", { service: "practice", port: server.listen(host, port) });

onShutdown(async () => {
  await server.close();
  await voiceModels?.close();
  await sessions.close();
  await revocation.close();
  await queue.close();
  await storage.close();
  log("stopped", { service: "practice" });
});
