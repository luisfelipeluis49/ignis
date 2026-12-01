// Configuration from the environment (AGENTS.md 14). Errors name variables, never values.
// PORT and HOST are not in section 14: they are the listen address of the gateway.
import { readFileSync } from "node:fs";
import type { Language } from "@ignis/contracts";
import { ASR_ENGINES, ASR_KEY_VARIABLES, type AsrEngine } from "./asr/engines.ts";
import { DEV_REGION } from "./region.ts";
import { TTS_ENGINES, TTS_KEY_VARIABLES, type TtsEngine } from "./tts/engines.ts";

export type IgnisEnv = "dev" | "staging" | "prod";

export interface GatewayConfig {
  env: IgnisEnv;
  host: string;
  port: number;
  databaseUrl: string;
  redisUrl: string;
  signingKey: string;
  /** The deployment's: it serves this region's companies only (D-099). */
  region: string;
  asr: { engine: "fake" } | { engine: Exclude<AsrEngine, "fake">; apiKey: string };
  limits: { maxMs: number; silencePauseMs: number };
  /** Deadlines of a card and how long it stays (7.2, 13.3). */
  decision: {
    hint_deadline_ms: number;
    listener_deadline_ms: number;
    card_ttl_ms: number;
    listener_min_gap_ms: number;
  };
}

type Env = Record<string, string | undefined>;

export class ConfigError extends Error {
  override name = "ConfigError";
}

function required(env: Env, name: string): string {
  const value = env[name];
  if (!value) throw new ConfigError(`${name} is not set`);
  return value;
}

export function loadEnv(env: Env): IgnisEnv {
  const value = required(env, "IGNIS_ENV");
  if (value !== "dev" && value !== "staging" && value !== "prod")
    throw new ConfigError("IGNIS_ENV must be dev, staging or prod");
  return value;
}

export function loadSigningKey(env: Env): string {
  const key = required(env, "SESSION_SIGNING_KEY");
  if (key.length < 32) throw new ConfigError("SESSION_SIGNING_KEY must be at least 32 characters");
  return key;
}

/** AWS_REGION: set by AWS where the services run. Only dev may leave it out. */
export function loadRegion(env: Env, ignisEnv: IgnisEnv): string {
  const region = env.AWS_REGION || (ignisEnv === "dev" ? DEV_REGION : "");
  if (!region) throw new ConfigError("AWS_REGION is not set");
  if (!/^[a-z]{2}(-[a-z]+)+-[0-9]$/.test(region))
    throw new ConfigError("AWS_REGION must be an AWS region name");
  return region;
}

/**
 * IGNIS_DEV_TLS_CERT / IGNIS_DEV_TLS_KEY: load-test-only local TLS certificate paths for the
 * gateway's Bun server. Refused outside dev so production always terminates TLS at the load balancer.
 */
export function loadDevTls(
  env: Env,
  ignisEnv: IgnisEnv,
): { certPath: string; keyPath: string } | undefined {
  const certPath = env.IGNIS_DEV_TLS_CERT || "";
  const keyPath = env.IGNIS_DEV_TLS_KEY || "";
  if (!certPath && !keyPath) return undefined;
  if (ignisEnv !== "dev")
    throw new ConfigError("IGNIS_DEV_TLS_CERT and IGNIS_DEV_TLS_KEY are allowed in dev only");
  if (!certPath || !keyPath)
    throw new ConfigError("IGNIS_DEV_TLS_CERT and IGNIS_DEV_TLS_KEY must both be set");
  return { certPath, keyPath };
}

/** Reads local dev TLS PEM files configured by loadDevTls. Kept outside gateway/ for the privacy rule. */
export function readDevTls(
  env: Env,
  ignisEnv: IgnisEnv,
): { cert: string; key: string } | undefined {
  const paths = loadDevTls(env, ignisEnv);
  return paths
    ? { cert: readFileSync(paths.certPath, "utf8"), key: readFileSync(paths.keyPath, "utf8") }
    : undefined;
}

/**
 * IGNIS_API_URL: this region's public API, https://<host> with no port (clients refuse one) and no
 * path. Dev may use plain http and a port. Unset: undefined.
 */
export function loadApiUrl(env: Env, ignisEnv: IgnisEnv): string | undefined {
  const url = env.IGNIS_API_URL || undefined;
  if (!url) return undefined;
  const shape =
    ignisEnv === "dev" ? /^https?:\/\/[A-Za-z0-9.-]+(:\d{1,5})?$/ : /^https:\/\/[A-Za-z0-9.-]+$/;
  if (!shape.test(url) || !URL.canParse(url))
    throw new ConfigError("IGNIS_API_URL must be https://<host> with no port and no path");
  return url;
}

/**
 * IGNIS_SIGN_IN_ORIGINS: other regions' web app origins that may start a sign-in here (D-095),
 * comma-separated. Each exactly as a browser sends it: https, no wildcard, no path.
 */
export function loadSignInOrigins(env: Env): ReadonlySet<string> {
  const origins = (env.IGNIS_SIGN_IN_ORIGINS ?? "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
  const exact = (origin: string) =>
    /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)*(:\d{1,5})?$/.test(origin) &&
    URL.parse(origin)?.origin === origin;
  if (!origins.every(exact))
    throw new ConfigError("IGNIS_SIGN_IN_ORIGINS must be https://host[:port] origins");
  return new Set(origins);
}

function minutes(env: Env, name: string, fallback: number): number {
  const value = Number(env[name] || fallback);
  if (!Number.isFinite(value) || value <= 0)
    throw new ConfigError(`${name} must be a positive number of minutes`);
  return value * 60_000;
}

/** The deadlines of 7.2 are upper limits: they may only be tightened. */
function millis(env: Env, name: string, fallback: number, max: number): number {
  const value = Number(env[name] || fallback);
  if (!Number.isInteger(value) || value <= 0 || value > max)
    throw new ConfigError(`${name} must be a whole number of milliseconds, at most ${max}`);
  return value;
}

// AGENTS.md 8.2: no training on a company's data without its written opt-in. These vendors train on
// what they are sent unless the account says otherwise (for Google: unless the key is on the paid
// service) or, for Cartesia, do not say whether they do; none documents a way to say no in a request
// (docs/security/subprocessors.yaml). Outside dev each needs a person's statement that training is
// off for the account.
export const TRAINING_OFF_VARIABLES = {
  cartesia: "IGNIS_CARTESIA_TRAINING_OFF",
  elevenlabs: "IGNIS_ELEVENLABS_TRAINING_OFF",
  gladia: "IGNIS_GLADIA_TRAINING_OFF",
  assemblyai: "IGNIS_ASSEMBLYAI_TRAINING_OFF",
  google: "IGNIS_GOOGLE_TRAINING_OFF",
} as const;

/** `vendor` is an engine or model vendor name; those not listed above need nothing. */
export function requireTrainingOff(env: Env, ignisEnv: IgnisEnv, vendor: string): void {
  if (ignisEnv === "dev" || !Object.hasOwn(TRAINING_OFF_VARIABLES, vendor)) return;
  const variable = TRAINING_OFF_VARIABLES[vendor as keyof typeof TRAINING_OFF_VARIABLES];
  if (env[variable] !== "confirmed")
    throw new ConfigError(
      `${vendor} needs ${variable}=confirmed unless IGNIS_ENV is dev: set it only once a person has confirmed that training on our data is off for the account`,
    );
}

// The fake recogniser makes up text from real audio: it is for development only, and so is the
// default. The other recognisers of M2 are for development and the benchmark too: no engine is
// chosen, and not all of them can be told to retain nothing (8.2).
function recogniser(env: Env, ignisEnv: IgnisEnv): GatewayConfig["asr"] {
  const name = env.IGNIS_ASR_ENGINE || (ignisEnv === "dev" ? "fake" : "");
  if (ignisEnv !== "dev" && name !== "deepgram")
    throw new ConfigError('IGNIS_ASR_ENGINE must be "deepgram" unless IGNIS_ENV is dev');
  const engine = ASR_ENGINES.find((entry) => entry === name);
  if (!engine) throw new ConfigError(`IGNIS_ASR_ENGINE must be one of ${ASR_ENGINES.join(", ")}`);
  if (engine === "fake") return { engine };
  // Behind the rule above, so that lifting it for an engine does not lift this one.
  requireTrainingOff(env, ignisEnv, engine);
  return { engine, apiKey: required(env, ASR_KEY_VARIABLES[engine]) };
}

export function loadGatewayConfig(env: Env): GatewayConfig {
  const port = Number(env.PORT || 8080);
  if (!Number.isInteger(port) || port < 0 || port > 65535)
    throw new ConfigError("PORT must be a port number");
  const ignisEnv = loadEnv(env);
  return {
    env: ignisEnv,
    host: env.HOST || "0.0.0.0",
    port,
    databaseUrl: required(env, "DATABASE_URL"),
    redisUrl: required(env, "REDIS_URL"),
    signingKey: loadSigningKey(env),
    asr: recogniser(env, ignisEnv),
    limits: {
      maxMs: minutes(env, "IGNIS_SESSION_MAX_MINUTES", 180),
      silencePauseMs: minutes(env, "IGNIS_SILENCE_PAUSE_MINUTES", 10),
    },
    decision: {
      hint_deadline_ms: millis(env, "IGNIS_HINT_DEADLINE_MS", 2000, 2000),
      listener_deadline_ms: millis(env, "IGNIS_LISTENER_DEADLINE_MS", 3000, 3000),
      card_ttl_ms: millis(env, "IGNIS_CARD_TTL_MS", 8000, 60_000),
      listener_min_gap_ms: millis(env, "IGNIS_LISTENER_MIN_GAP_MS", 8000, 60_000),
    },
    region: loadRegion(env, ignisEnv),
  };
}

// The judge model (10.3). There is no default model (D-001). Not part of loadGatewayConfig:
// whoever uses a model calls this.
export const MODEL_KEY_VARIABLES = {
  anthropic: "ANTHROPIC_API_KEY",
  google: "GEMINI_API_KEY",
  openai: "OPENAI_API_KEY",
} as const;

export type ModelVendor = keyof typeof MODEL_KEY_VARIABLES;

export interface ModelChoice {
  vendor: ModelVendor;
  model: string;
  apiKey: string;
}

export type ModelConfig =
  | { fake: true; script: string | null }
  | { fake: false; primary: ModelChoice; fallback: ModelChoice | null };

function modelChoice(env: Env, ignisEnv: IgnisEnv, name: string, value: string): ModelChoice {
  const [, vendor, model = ""] = /^([^:]*):(.*)$/.exec(value) ?? [];
  const known = (Object.keys(MODEL_KEY_VARIABLES) as ModelVendor[]).find((v) => v === vendor);
  if (!known || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(model))
    throw new ConfigError(`${name} must be <vendor>:<model>, vendor anthropic, google or openai`);
  requireTrainingOff(env, ignisEnv, known);
  return { vendor: known, model, apiKey: required(env, MODEL_KEY_VARIABLES[known]) };
}

/**
 * IGNIS_JUDGE_MODEL is `<vendor>:<model>`. In dev only it may also be unset or `fake` (answers
 * nothing) or `fake:<path>` (answers from a script file, models/scripted.ts).
 */
export function loadModelConfig(env: Env, ignisEnv: IgnisEnv): ModelConfig {
  const value = env.IGNIS_JUDGE_MODEL || (ignisEnv === "dev" ? "fake" : "");
  if (!value) throw new ConfigError("IGNIS_JUDGE_MODEL is not set");
  const second = env.IGNIS_JUDGE_FALLBACK_MODEL;
  if (value === "fake" || value.startsWith("fake:")) {
    if (ignisEnv !== "dev")
      throw new ConfigError("IGNIS_JUDGE_MODEL must not be fake unless IGNIS_ENV is dev");
    if (second) throw new ConfigError("IGNIS_JUDGE_FALLBACK_MODEL cannot be used with the fake");
    return { fake: true, script: value.slice("fake:".length) || null };
  }
  return {
    fake: false,
    primary: modelChoice(env, ignisEnv, "IGNIS_JUDGE_MODEL", value),
    fallback: second ? modelChoice(env, ignisEnv, "IGNIS_JUDGE_FALLBACK_MODEL", second) : null,
  };
}

// Speech synthesis (7.11). No engine is chosen. Not part of loadGatewayConfig: whoever speaks
// calls this. One voice per language, by the vendor's id of a voice from its own library: never
// a clone of a real person or of a participant.
export const TTS_VOICE_VARIABLES = {
  en: "IGNIS_TTS_VOICE_EN",
  "pt-BR": "IGNIS_TTS_VOICE_PT_BR",
  "es-419": "IGNIS_TTS_VOICE_ES_419",
} as const satisfies Record<Language, string>;

export type TtsVoices = Partial<Record<Language, string>>;

export type TtsConfig =
  | { engine: "fake"; voices: TtsVoices }
  | {
      engine: Exclude<TtsEngine, "fake">;
      apiKey: string;
      voices: TtsVoices;
      /** ElevenLabs only: ask it to retain nothing (Enterprise accounts). */
      zeroRetention: boolean;
    };

/** The fake makes tones, not speech: it is the default in dev and refused elsewhere. */
export function loadTtsConfig(env: Env, ignisEnv: IgnisEnv): TtsConfig {
  const name = env.IGNIS_TTS_ENGINE || (ignisEnv === "dev" ? "fake" : "");
  if (!name) throw new ConfigError("IGNIS_TTS_ENGINE is not set");
  const engine = TTS_ENGINES.find((entry) => entry === name);
  if (!engine) throw new ConfigError(`IGNIS_TTS_ENGINE must be one of ${TTS_ENGINES.join(", ")}`);
  if (engine === "fake") {
    if (ignisEnv !== "dev")
      throw new ConfigError("IGNIS_TTS_ENGINE must not be fake unless IGNIS_ENV is dev");
    return { engine, voices: { en: "fake", "pt-BR": "fake", "es-419": "fake" } };
  }
  const apiKey = required(env, TTS_KEY_VARIABLES[engine]);
  const voices: TtsVoices = {};
  for (const [language, variable] of Object.entries(TTS_VOICE_VARIABLES)) {
    // es-419 voice stays optional until a Latin American Spanish voice id is configured in env.
    const value = language === "es-419" ? env[variable] : required(env, variable);
    if (!value) continue;
    if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new ConfigError(`${variable} must be a voice id`);
    voices[language as Language] = value;
  }
  const retention = env.IGNIS_ELEVENLABS_ZERO_RETENTION || "false";
  if (retention !== "true" && retention !== "false")
    throw new ConfigError("IGNIS_ELEVENLABS_ZERO_RETENTION must be true or false");
  const zeroRetention = retention === "true";
  // ElevenLabs keeps text and audio unless told otherwise (8.2, 8.4).
  if (engine === "elevenlabs" && ignisEnv !== "dev" && !zeroRetention)
    throw new ConfigError(
      "IGNIS_ELEVENLABS_ZERO_RETENTION must be true to use elevenlabs unless IGNIS_ENV is dev",
    );
  requireTrainingOff(env, ignisEnv, engine);
  return { engine, apiKey, voices, zeroRetention };
}

// Voice recognition (D-014, D-055, D-057). Off unless asked for. Outside dev it is refused, not
// ignored, until an operator states that the legal review of D-014 is done.
export const VOICEPRINTS_REVIEW_VARIABLE = "IGNIS_VOICEPRINTS_LEGAL_REVIEW";
/** Cosine similarity a voice must reach. Provisional: no real model has been measured. */
export const DEFAULT_VOICE_MATCH_THRESHOLD = 0.75;

export type VoiceConfig = { enabled: false } | { enabled: true; key: Buffer; threshold: number };

export function loadVoiceConfig(env: Env, ignisEnv: IgnisEnv): VoiceConfig {
  const value = env.IGNIS_VOICEPRINTS || "false";
  if (value !== "true" && value !== "false")
    throw new ConfigError("IGNIS_VOICEPRINTS must be true or false");
  if (value === "false") return { enabled: false };
  if (ignisEnv !== "dev" && env[VOICEPRINTS_REVIEW_VARIABLE] !== "completed")
    throw new ConfigError(
      `IGNIS_VOICEPRINTS needs ${VOICEPRINTS_REVIEW_VARIABLE}=completed unless IGNIS_ENV is dev`,
    );
  const hex = required(env, "IGNIS_VOICEPRINT_KEY");
  if (!/^[0-9a-fA-F]{64}$/.test(hex))
    throw new ConfigError("IGNIS_VOICEPRINT_KEY must be 32 bytes as 64 hex characters");
  if (hex === env.SESSION_SIGNING_KEY)
    throw new ConfigError("IGNIS_VOICEPRINT_KEY must not be the session signing key");
  const threshold = Number(env.IGNIS_VOICE_MATCH_THRESHOLD || DEFAULT_VOICE_MATCH_THRESHOLD);
  if (!(threshold > 0 && threshold < 1))
    throw new ConfigError("IGNIS_VOICE_MATCH_THRESHOLD must be between 0 and 1");
  return { enabled: true, key: Buffer.from(hex, "hex"), threshold };
}

export interface DemoLoginConfig {
  email: string;
  password: string;
}

/** Dev-only static credential login (D-144). Refused outside IGNIS_ENV=dev. */
export function loadDemoLoginConfig(env: Env, ignisEnv: IgnisEnv): DemoLoginConfig | undefined {
  const password = env.IGNIS_DEMO_LOGIN_PASSWORD?.trim() ?? "";
  if (!password) return undefined;
  if (ignisEnv !== "dev") throw new ConfigError("IGNIS_DEMO_LOGIN_PASSWORD is only allowed in dev");
  const email = (env.IGNIS_DEMO_LOGIN_EMAIL?.trim() || "demo_ana@ycombinator.com").toLowerCase();
  return { email, password };
}
