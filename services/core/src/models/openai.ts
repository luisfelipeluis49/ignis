// OpenAI Responses API, plain fetch.
// https://developers.openai.com/api/reference/resources/responses/methods/create
// https://developers.openai.com/api/docs/guides/structured-outputs
// https://developers.openai.com/api/docs/guides/prompt-caching
// https://developers.openai.com/api/reference/resources/responses/streaming-events
import { createHash } from "node:crypto";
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

// Models that take `reasoning.effort`. "low" is accepted by every current one; "none" is not.
const REASONING = /^(gpt-[5-9]|o\d)/;

// A digest, so that the key says nothing about the company's terms or the person's history.
function cacheKey(task: string, instructions: string): string {
  const digest = createHash("sha256").update(instructions).digest("hex").slice(0, 32);
  return `ignis-${task}-${digest}`;
}

function usageOf(raw: Record<string, unknown>): Usage {
  const details = record(raw.input_tokens_details);
  return {
    input_tokens: count(raw.input_tokens),
    output_tokens: count(raw.output_tokens),
    cache_read_tokens: count(details.cached_tokens),
    cache_write_tokens: count(details.cache_write_tokens),
  };
}

export class OpenAiProvider implements Provider {
  readonly vendor = "openai";
  readonly model: string;
  readonly #apiKey: string;
  readonly #url: string;

  constructor({ model, apiKey, baseUrl = "https://api.openai.com" }: ProviderOptions) {
    this.model = model;
    this.#apiKey = apiKey;
    this.#url = `${baseUrl}/v1/responses`;
  }

  async *stream(request: StreamRequest, signal: AbortSignal): AsyncGenerator<string, Usage> {
    const instructions = [request.instructions, request.context].filter(Boolean).join("\n\n");
    const events = postSse(
      this.#url,
      { authorization: `Bearer ${this.#apiKey}` },
      {
        model: this.model,
        store: false,
        stream: true,
        instructions,
        input: request.messages.map(({ role, text }) => ({ role, content: text })),
        max_output_tokens: request.maxOutputTokens ?? MAX_OUTPUT_TOKENS,
        prompt_cache_key: cacheKey("practice", instructions),
        ...(REASONING.test(this.model) ? { reasoning: { effort: "low" } } : {}),
      },
      signal,
    );
    for await (const event of events) {
      const response = record(event.response);
      switch (event.type) {
        case "response.output_text.delta":
          if (typeof event.delta === "string") yield event.delta;
          break;
        case "response.refusal.delta":
          throw new ModelStreamError("refused");
        case "response.completed":
          return usageOf(record(response.usage));
        case "response.incomplete": {
          const reason = record(response.incomplete_details).reason;
          if (reason === "content_filter") throw new ModelStreamError("refused");
          if (reason === "max_output_tokens") throw new ModelStreamError("truncated");
          throw new ModelStreamError("invalid_output");
        }
        case "response.failed":
        case "error":
          throw new ModelStreamError("http_error");
      }
    }
    // The stream stopped without saying that the answer was complete.
    throw new ModelStreamError("invalid_output");
  }

  async complete(request: Completion, signal: AbortSignal): Promise<Reply> {
    const instructions = [request.instructions, request.context].filter(Boolean).join("\n\n");
    const result = await postJson(
      this.#url,
      { authorization: `Bearer ${this.#apiKey}` },
      {
        model: this.model,
        // The default is true, which keeps the response for at least 30 days.
        store: false,
        instructions,
        input: request.input,
        max_output_tokens: request.maxOutputTokens ?? MAX_OUTPUT_TOKENS,
        prompt_cache_key: cacheKey(request.task, instructions),
        text: {
          format: {
            type: "json_schema",
            name: request.task,
            strict: true,
            schema: request.schema,
          },
        },
        ...(REASONING.test(this.model) ? { reasoning: { effort: "low" } } : {}),
      },
      signal,
    );
    if ("ok" in result) return result;
    const { body, status } = result;
    const usage = usageOf(record(body.usage));
    const reason = record(body.incomplete_details).reason;
    if (reason === "content_filter") return { ok: false, failure: "refused", usage, status };
    if (reason === "max_output_tokens") return { ok: false, failure: "truncated", usage, status };
    const content = list(body.output)
      .filter((item) => item.type === "message")
      .flatMap((item) => list(item.content));
    if (content.some((part) => part.type === "refusal"))
      return { ok: false, failure: "refused", usage, status };
    const text = content
      .filter((part) => part.type === "output_text" && typeof part.text === "string")
      .map((part) => part.text)
      .join("");
    if (body.status !== "completed" || !text)
      return { ok: false, failure: "invalid_output", usage, status };
    return { ok: true, text, usage, status };
  }
}
