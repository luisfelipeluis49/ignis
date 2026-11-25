// Configuration from the environment (AGENTS.md 14). Errors name variables, never values.
// PORT and HOST are not in section 14: they are the listen address of the gateway.

export type IgnisEnv = "dev" | "staging" | "prod";

export interface GatewayConfig {
  env: IgnisEnv;
  host: string;
  port: number;
  databaseUrl: string;
  redisUrl: string;
  signingKey: string;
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

export function loadGatewayConfig(env: Env): GatewayConfig {
  const port = Number(env.PORT || 8080);
  if (!Number.isInteger(port) || port < 0 || port > 65535)
    throw new ConfigError("PORT must be a port number");
  // Only the fakes exist in M0: refuse anything else rather than silently faking it.
  for (const name of ["IGNIS_ASR_ENGINE", "IGNIS_TTS_ENGINE"]) {
    if (env[name] && env[name] !== "fake") throw new ConfigError(`${name}: only "fake" exists`);
  }
  return {
    env: loadEnv(env),
    host: env.HOST || "0.0.0.0",
    port,
    databaseUrl: required(env, "DATABASE_URL"),
    redisUrl: required(env, "REDIS_URL"),
    signingKey: loadSigningKey(env),
  };
}
