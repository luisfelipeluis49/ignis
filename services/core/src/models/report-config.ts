// The report model (AGENTS.md 7.7, 10.3, 14): IGNIS_REPORT_MODEL=<vendor>:<model>. No vendor or
// model is chosen (D-001). In dev only it may also be unset or `fake` (never answers, so there is
// no report) or `fake:<path>` (answers from a script, scripted.ts). There is no fallback variable:
// a report is not a live task. Build the port with createModel (index.ts).
import {
  ConfigError,
  type IgnisEnv,
  MODEL_KEY_VARIABLES,
  type ModelConfig,
  type ModelVendor,
  requireTrainingOff,
} from "../config.ts";

export function loadReportModelConfig(
  env: Record<string, string | undefined>,
  ignisEnv: IgnisEnv,
): ModelConfig {
  return loadSingleModelConfig("IGNIS_REPORT_MODEL", env, ignisEnv);
}

/** A task with one model and no fallback variable: the rules above, for the variable `name`. */
export function loadSingleModelConfig(
  name: string,
  env: Record<string, string | undefined>,
  ignisEnv: IgnisEnv,
): ModelConfig {
  const value = env[name] || (ignisEnv === "dev" ? "fake" : "");
  if (!value) throw new ConfigError(`${name} is not set`);
  if (value === "fake" || value.startsWith("fake:")) {
    if (ignisEnv !== "dev")
      throw new ConfigError(`${name} must not be fake unless IGNIS_ENV is dev`);
    return { fake: true, script: value.slice("fake:".length) || null };
  }
  const [, vendor, model] = /^([a-z]+):([A-Za-z0-9][A-Za-z0-9._-]*)$/.exec(value) ?? [];
  if (!vendor || !model || !Object.hasOwn(MODEL_KEY_VARIABLES, vendor))
    throw new ConfigError(`${name} must be <vendor>:<model>, vendor anthropic, google or openai`);
  requireTrainingOff(env, ignisEnv, vendor);
  const variable = MODEL_KEY_VARIABLES[vendor as ModelVendor];
  const apiKey = env[variable];
  if (!apiKey) throw new ConfigError(`${variable} is not set`);
  return { fake: false, primary: { vendor: vendor as ModelVendor, model, apiKey }, fallback: null };
}
