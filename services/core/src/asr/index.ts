// Choosing a recogniser by name (IGNIS_ASR_ENGINE). Only the named engine's key and settings are
// read from `env`; errors name variables, never values.
import { ConfigError } from "../config.ts";
import { createLog, type Log } from "../log.ts";
import { ASSEMBLYAI_MODELS, AssemblyAiAsr } from "./assemblyai.ts";
import { DeepgramAsr } from "./deepgram.ts";
import { ELEVENLABS_COMMIT_STRATEGIES, ELEVENLABS_MODELS, ElevenLabsAsr } from "./elevenlabs.ts";
import { ASR_ENGINES, ASR_KEY_VARIABLES, type AsrEngine } from "./engines.ts";
import { FakeAsr } from "./fake.ts";
import { GladiaAsr } from "./gladia.ts";
import { SonioxAsr } from "./soniox.ts";
import type { AsrAdapter } from "./types.ts";

export { ASR_ENGINES, type AsrEngine };

export interface CreateAsrOptions {
  log?: Log;
  /** Tell speakers apart, where the engine can (not Gladia or ElevenLabs). */
  diarize?: boolean;
  /** Quiet time before the engine is asked to finish a sentence. */
  finalizeIdleMs?: number;
  /** How long to wait for that final. The benchmark gives every engine the same. */
  abandonMs?: number;
}

type Env = Record<string, string | undefined>;

function oneOf<T extends string>(env: Env, name: string, allowed: readonly T[]): T | undefined {
  const value = env[name];
  if (!value) return undefined;
  const found = allowed.find((entry) => entry === value);
  if (!found) throw new ConfigError(`${name} must be one of ${allowed.join(", ")}`);
  return found;
}

export function createAsrAdapter(
  engine: string,
  env: Env,
  { log = createLog(), diarize = false, finalizeIdleMs, abandonMs }: CreateAsrOptions = {},
): AsrAdapter {
  const known = ASR_ENGINES.find((entry) => entry === engine);
  if (!known) throw new ConfigError(`IGNIS_ASR_ENGINE must be one of ${ASR_ENGINES.join(", ")}`);
  if (known === "fake") return new FakeAsr();
  const variable = ASR_KEY_VARIABLES[known];
  const apiKey = env[variable];
  if (!apiKey) throw new ConfigError(`${variable} is not set`);
  // A key is left out rather than undefined, which would overwrite the adapter's default.
  const options = {
    apiKey,
    log,
    diarize,
    ...(finalizeIdleMs === undefined ? {} : { finalizeIdleMs }),
    ...(abandonMs === undefined ? {} : { abandonMs }),
  };
  switch (known) {
    case "deepgram": {
      const url = env.IGNIS_DEEPGRAM_URL || undefined;
      if (url) {
        if (env.IGNIS_ENV !== "dev")
          throw new ConfigError("IGNIS_DEEPGRAM_URL is allowed in dev only");
        if (!/^wss?:\/\/.+/.test(url) || !URL.canParse(url))
          throw new ConfigError("IGNIS_DEEPGRAM_URL must be ws:// or wss://");
      }
      return new DeepgramAsr({ ...options, ...(url ? { url } : {}) });
    }
    case "soniox":
      return new SonioxAsr(options);
    case "gladia":
      return new GladiaAsr(options);
    case "elevenlabs": {
      const model = oneOf(env, "IGNIS_ELEVENLABS_MODEL", ELEVENLABS_MODELS);
      const commitStrategy = oneOf(
        env,
        "IGNIS_ELEVENLABS_COMMIT_STRATEGY",
        ELEVENLABS_COMMIT_STRATEGIES,
      );
      const retention = oneOf(env, "IGNIS_ELEVENLABS_ZERO_RETENTION", ["true", "false"]);
      const zeroRetention = retention === "true";
      return new ElevenLabsAsr({
        ...options,
        zeroRetention,
        ...(model ? { model } : {}),
        ...(commitStrategy ? { commitStrategy } : {}),
      });
    }
    case "assemblyai": {
      const model = oneOf(env, "IGNIS_ASSEMBLYAI_MODEL", ASSEMBLYAI_MODELS);
      return new AssemblyAiAsr({ ...options, ...(model ? { model } : {}) });
    }
  }
}
