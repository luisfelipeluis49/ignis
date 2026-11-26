// The practice model (AGENTS.md 7.5, 10.3, 14): IGNIS_PRACTICE_MODEL=<vendor>:<model>. No vendor
// or model is chosen (D-001). In dev only it may also be unset or `fake` (says canned lines) or
// `fake:<path>` (a script, scripted.ts). Build the port with createModel (index.ts).
import type { IgnisEnv, ModelConfig } from "../config.ts";
import { loadSingleModelConfig } from "./report-config.ts";

export function loadPracticeModelConfig(
  env: Record<string, string | undefined>,
  ignisEnv: IgnisEnv,
): ModelConfig {
  return loadSingleModelConfig("IGNIS_PRACTICE_MODEL", env, ignisEnv);
}
