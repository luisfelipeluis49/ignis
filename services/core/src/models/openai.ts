// OpenAI Responses API, plain fetch.
// https://developers.openai.com/api/reference/resources/responses/methods/create
// https://developers.openai.com/api/docs/guides/structured-outputs
// https://developers.openai.com/api/docs/guides/prompt-caching
import { createHash } from "node:crypto";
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

// Models that take `reasoning.effort`. "low" is accepted by every current one; "none" is not.
const REASONING = /^(gpt-[5-9]|o\d)/;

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

  async complete(request: Completion, signal: AbortSignal): Promise<Reply> {
    const instructions = [request.instructions, request.context].filter(Boolean).join("\n\n");
    // A digest, so that the key says nothing about the company's terms.
    const digest = createHash("sha256").update(instructions).digest("hex").slice(0, 32);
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
        prompt_cache_key: `ignis-${request.task}-${digest}`,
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
    const raw = record(body.usage);
    const details = record(raw.input_tokens_details);
    const usage: Usage = {
      input_tokens: count(raw.input_tokens),
      output_tokens: count(raw.output_tokens),
      cache_read_tokens: count(details.cached_tokens),
      cache_write_tokens: count(details.cache_write_tokens),
    };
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
