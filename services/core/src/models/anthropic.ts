// Anthropic Messages API, plain fetch.
// https://platform.claude.com/docs/en/api/messages/create
// https://platform.claude.com/docs/en/api/versioning
// https://platform.claude.com/docs/en/build-with-claude/structured-outputs
// https://platform.claude.com/docs/en/build-with-claude/prompt-caching
// https://platform.claude.com/docs/en/build-with-claude/streaming
import {
  type Completion,
  count,
  list,
  MAX_OUTPUT_TOKENS,
  ModelStreamError,
  type Provider,
  type ProviderOptions,
  postJson,
  postSse,
  type Reply,
  record,
  type StreamRequest,
  type Usage,
} from "./provider.ts";

// These reject `output_config.effort`.
const NO_EFFORT = /^claude-(haiku-4-5|sonnet-4-5)/;

// The breakpoint is on the last stable block. A prefix shorter than the model's minimum
// (512 tokens or more, depending on the model) is silently not cached.
function systemBlocks({ instructions, context }: { instructions: string; context: string }) {
  const blocks = [instructions, context].filter(Boolean);
  return blocks.map((text, index) => ({
    type: "text",
    text,
    ...(index === blocks.length - 1 ? { cache_control: { type: "ephemeral" } } : {}),
  }));
}

function usageOf(raw: Record<string, unknown>): Usage {
  const uncached = count(raw.input_tokens);
  const read = count(raw.cache_read_input_tokens) ?? 0;
  const written = count(raw.cache_creation_input_tokens) ?? 0;
  return {
    ...(uncached === undefined ? {} : { input_tokens: uncached + read + written }),
    output_tokens: count(raw.output_tokens),
    cache_read_tokens: read,
    cache_write_tokens: written,
  };
}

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

  #headers() {
    return { "x-api-key": this.#apiKey, "anthropic-version": "2026-10-21" };
  }

  async *stream(request: StreamRequest, signal: AbortSignal): AsyncGenerator<string, Usage> {
    const events = postSse(
      this.#url,
      this.#headers(),
      {
        model: this.model,
        max_tokens: request.maxOutputTokens ?? MAX_OUTPUT_TOKENS,
        system: systemBlocks(request),
        messages: request.messages.map(({ role, text }) => ({ role, content: text })),
        stream: true,
        ...(NO_EFFORT.test(this.model) ? {} : { output_config: { effort: "low" } }),
      },
      signal,
    );
    let raw: Record<string, unknown> = {};
    let stop: unknown;
    let ended = false;
    for await (const event of events) {
      if (event.type === "message_start") raw = record(record(event.message).usage);
      else if (event.type === "content_block_delta") {
        // Thinking and signature deltas are not said.
        const delta = record(event.delta);
        if (delta.type === "text_delta" && typeof delta.text === "string") yield delta.text;
      } else if (event.type === "message_delta") {
        stop = record(event.delta).stop_reason;
        raw = { ...raw, ...record(event.usage) };
      } else if (event.type === "message_stop") ended = true;
      else if (event.type === "error") throw new ModelStreamError("http_error");
    }
    if (stop === "refusal") throw new ModelStreamError("refused");
    if (stop === "max_tokens") throw new ModelStreamError("truncated");
    if (!ended || stop !== "end_turn") throw new ModelStreamError("invalid_output");
    return usageOf(raw);
  }

  async complete(request: Completion, signal: AbortSignal): Promise<Reply> {
    const system = systemBlocks(request);
    // No `thinking` (what is accepted differs by model) and no sampling parameters (rejected
    // by this API version). Low effort is the latency control that current models share.
    const result = await postJson(
      this.#url,
      this.#headers(),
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
    const usage = usageOf(record(body.usage));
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
