// Anthropic Messages API, plain fetch.
// https://platform.claude.com/docs/en/api/messages/create
// https://platform.claude.com/docs/en/api/versioning
// https://platform.claude.com/docs/en/build-with-claude/structured-outputs
// https://platform.claude.com/docs/en/build-with-claude/prompt-caching
import {
  type Completion,
  count,
  list,
  MAX_OUTPUT_TOKENS,
  type Provider,
  type ProviderOptions,
  postJson,
  type Reply,
  record,
  type Usage,
} from "./provider.ts";

// These reject `output_config.effort`.
const NO_EFFORT = /^claude-(haiku-4-5|sonnet-4-5)/;

export class AnthropicProvider implements Provider {
  readonly vendor = "anthropic";
  readonly model: string;
  readonly #apiKey: string;
  readonly #url: string;

  constructor({ model, apiKey, baseUrl = "https://api.anthropic.com" }: ProviderOptions) {
    this.model = model;
    this.#apiKey = apiKey;
    this.#url = `${baseUrl}/v1/messages`;
  }

  async complete(request: Completion, signal: AbortSignal): Promise<Reply> {
    // The breakpoint is on the last stable block. A prefix shorter than the model's minimum
    // (512 tokens or more, depending on the model) is silently not cached.
    const blocks = [request.instructions, request.context].filter(Boolean);
    const system = blocks.map((text, index) => ({
      type: "text",
      text,
      ...(index === blocks.length - 1 ? { cache_control: { type: "ephemeral" } } : {}),
    }));
    // No `thinking` (what is accepted differs by model) and no sampling parameters (rejected
    // by this API version). Low effort is the latency control that current models share.
    const result = await postJson(
      this.#url,
      { "x-api-key": this.#apiKey, "anthropic-version": "2026-10-21" },
      {
        model: this.model,
        max_tokens: request.maxOutputTokens ?? MAX_OUTPUT_TOKENS,
        system,
        messages: [{ role: "user", content: request.input }],
        output_config: {
          format: { type: "json_schema", schema: request.schema },
          ...(NO_EFFORT.test(this.model) ? {} : { effort: "low" }),
        },
      },
      signal,
    );
    if ("ok" in result) return result;
    const { body, status } = result;
    const raw = record(body.usage);
    const uncached = count(raw.input_tokens);
    const read = count(raw.cache_read_input_tokens) ?? 0;
    const written = count(raw.cache_creation_input_tokens) ?? 0;
    const usage: Usage = {
      ...(uncached === undefined ? {} : { input_tokens: uncached + read + written }),
      output_tokens: count(raw.output_tokens),
      cache_read_tokens: read,
      cache_write_tokens: written,
    };
    if (body.stop_reason === "refusal") return { ok: false, failure: "refused", usage, status };
    if (body.stop_reason === "max_tokens")
      return { ok: false, failure: "truncated", usage, status };
    // Thinking blocks may come first.
    const text = list(body.content).find((block) => block.type === "text")?.text;
    if (body.stop_reason !== "end_turn" || typeof text !== "string")
      return { ok: false, failure: "invalid_output", usage, status };
    return { ok: true, text, usage, status };
  }
}
