// Gemini API, `models.generateContent`, plain fetch. Google's guides now call this API legacy
// beside the Interactions API, which keeps state by default.
// https://generativelanguage.googleapis.com/$discovery/rest?version=v1beta (the request and
// response fields). The schema goes in `responseJsonSchema`: its description is the one that
// lists `anyOf` and `propertyOrdering`, although it also marks it deprecated for `responseFormat`.
// https://ai.google.dev/gemini-api/docs/thinking
// Streaming is `models.streamGenerateContent?alt=sse`, with the same request and, per event,
// the same response: https://aistudio.google.com/api-reference/generate-content
// Caching is implicit and has no request field.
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

// The lowest level the thinking guide lists for each model. A model that is not listed gets no
// thinking setting, because an unsupported one is an error.
const MINIMAL = /^gemini-(3\.6-flash|3\.5-flash-lite|3\.1-flash-lite|3-flash-preview)$/;
const LOW = /^gemini-(4-(carbon|argon|neon|hydrogen)|3\.8-flash|3\.1-pro-preview)$/;

const REFUSALS = new Set(["SAFETY", "BLOCKLIST", "PROHIBITED_CONTENT", "SPII", "RECITATION"]);

function usageOf(raw: Record<string, unknown>): Usage {
  const answered = count(raw.candidatesTokenCount);
  const thought = count(raw.thoughtsTokenCount);
  return {
    input_tokens: count(raw.promptTokenCount),
    ...(answered === undefined && thought === undefined
      ? {}
      : { output_tokens: (answered ?? 0) + (thought ?? 0) }),
    cache_read_tokens: count(raw.cachedContentTokenCount) ?? 0,
  };
}

/** The text parts, without the model's thoughts. */
function textOf(candidate: Record<string, unknown> | undefined): string {
  return list(record(candidate?.content).parts)
    .filter((part) => part.thought !== true && typeof part.text === "string")
    .map((part) => part.text)
    .join("");
}

export class GoogleProvider implements Provider {
  readonly vendor = "google";
  readonly model: string;
  readonly #apiKey: string;
  readonly #url: string;

  constructor({
    model,
    apiKey,
    baseUrl = "https://generativelanguage.googleapis.com",
  }: ProviderOptions) {
    this.model = model;
    this.#apiKey = apiKey;
    this.#url = `${baseUrl}/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  }

  #thinking() {
    const level = MINIMAL.test(this.model) ? "MINIMAL" : LOW.test(this.model) ? "LOW" : null;
    return level ? { thinkingConfig: { thinkingLevel: level } } : {};
  }

  async *stream(request: StreamRequest, signal: AbortSignal): AsyncGenerator<string, Usage> {
    const parts = [request.instructions, request.context].filter(Boolean).map((text) => ({ text }));
    const events = postSse(
      this.#url.replace(/:generateContent$/, ":streamGenerateContent?alt=sse"),
      { "x-goog-api-key": this.#apiKey },
      {
        store: false,
        systemInstruction: { parts },
        contents: request.messages.map(({ role, text }) => ({
          role: role === "assistant" ? "model" : "user",
          parts: [{ text }],
        })),
        generationConfig: {
          maxOutputTokens: request.maxOutputTokens ?? MAX_OUTPUT_TOKENS,
          ...this.#thinking(),
        },
      },
      signal,
    );
    let usage: Usage = {};
    let finish: unknown;
    for await (const body of events) {
      if (body.error) throw new ModelStreamError("http_error");
      if (body.usageMetadata) usage = usageOf(record(body.usageMetadata));
      if (record(body.promptFeedback).blockReason) throw new ModelStreamError("refused");
      const candidate = list(body.candidates)[0];
      const text = textOf(candidate);
      if (text) yield text;
      finish = candidate?.finishReason ?? finish;
    }
    if (finish === "MAX_TOKENS") throw new ModelStreamError("truncated");
    if (REFUSALS.has(String(finish))) throw new ModelStreamError("refused");
    if (finish !== "STOP") throw new ModelStreamError("invalid_output");
    return usage;
  }

  async complete(request: Completion, signal: AbortSignal): Promise<Reply> {
    const parts = [request.instructions, request.context].filter(Boolean).map((text) => ({ text }));
    const schema = { ...request.schema, propertyOrdering: Object.keys(request.schema.properties) };
    // The key goes in a header, never in the URL.
    const result = await postJson(
      this.#url,
      { "x-goog-api-key": this.#apiKey },
      {
        // Overrides the project's request logging. It does not change abuse monitoring.
        store: false,
        systemInstruction: { parts },
        contents: [{ role: "user", parts: [{ text: request.input }] }],
        generationConfig: {
          maxOutputTokens: request.maxOutputTokens ?? MAX_OUTPUT_TOKENS,
          responseMimeType: "application/json",
          responseJsonSchema: schema,
          ...this.#thinking(),
        },
      },
      signal,
    );
    if ("ok" in result) return result;
    const { body, status } = result;
    const usage = usageOf(record(body.usageMetadata));
    if (record(body.promptFeedback).blockReason)
      return { ok: false, failure: "refused", usage, status };
    const candidate = list(body.candidates)[0];
    const finish = candidate?.finishReason;
    if (finish === "MAX_TOKENS") return { ok: false, failure: "truncated", usage, status };
    if (finish !== "STOP") {
      const failure = REFUSALS.has(String(finish)) ? "refused" : "invalid_output";
      return { ok: false, failure, usage, status };
    }
    const text = textOf(candidate);
    if (!text) return { ok: false, failure: "invalid_output", usage, status };
    return { ok: true, text, usage, status };
  }
}
