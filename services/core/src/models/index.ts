// Builds a ModelPort from the configuration: the judge's (config.ts, loadModelConfig) or the
// report's (report-config.ts, loadReportModelConfig).
import type { ModelChoice, ModelConfig, ModelVendor } from "../config.ts";
import { AnthropicProvider } from "./anthropic.ts";
import { GoogleProvider } from "./google.ts";
import { HedgedModel, type HedgedOptions } from "./hedged.ts";
import { OpenAiProvider } from "./openai.ts";
import type { Provider, ProviderOptions } from "./provider.ts";
import { ScriptedModel } from "./scripted.ts";
import type { ModelPort } from "./types.ts";

const PROVIDERS: Record<ModelVendor, new (options: ProviderOptions) => Provider> = {
  anthropic: AnthropicProvider,
  google: GoogleProvider,
  openai: OpenAiProvider,
};

export function createProvider({ vendor, model, apiKey }: ModelChoice): Provider {
  return new PROVIDERS[vendor]({ model, apiKey });
}

export function createModel(
  config: ModelConfig,
  options: Omit<HedgedOptions, "primary" | "fallback"> = {},
): ModelPort {
  if (config.fake)
    return config.script
      ? ScriptedModel.fromFile(config.script, options)
      : new ScriptedModel([], options);
  const fallback = config.fallback && createProvider(config.fallback);
  return new HedgedModel({ ...options, primary: createProvider(config.primary), fallback });
}
