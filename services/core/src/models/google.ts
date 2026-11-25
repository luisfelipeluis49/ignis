// Gemini API, `models.generateContent`, plain fetch. Google's guides now call this API legacy
// beside the Interactions API, which keeps state by default.
// https://generativelanguage.googleapis.com/$discovery/rest?version=v1beta (the request and
// response fields). The schema goes in `responseJsonSchema`: its description is the one that
// lists `anyOf` and `propertyOrdering`, although it also marks it deprecated for `responseFormat`.
// https://ai.google.dev/gemini-api/docs/thinking
// Caching is implicit and has no request field.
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

// The lowest level the thinking guide lists for each model. A model that is not listed gets no
// thinking setting, because an unsupported one is an error.
const MINIMAL = /^gemini-(3\.6-flash|3\.5-flash-lite|3\.1-flash-lite|3-flash-preview)$/;
const LOW = /^gemini-(4-(carbon|argon|neon|hydrogen)|3\.8-flash|3\.1-pro-preview)$/;

const REFUSALS = new Set(["SAFETY", "BLOCKLIST", "PROHIBITED_CONTENT", "SPII", "RECITATION"]);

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

  async complete(request: Completion, signal: AbortSignal): Promise<Reply> {
    const level = MINIMAL.test(this.model) ? "MINIMAL" : LOW.test(this.model) ? "LOW" : null;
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
          ...(level ? { thinkingConfig: { thinkingLevel: level } } : {}),
        },
      },
      signal,
    );
    if ("ok" in result) return result;
    const { body, status } = result;
    const raw = record(body.usageMetadata);
    const answered = count(raw.candidatesTokenCount);
    const thought = count(raw.thoughtsTokenCount);
    const usage: Usage = {
      input_tokens: count(raw.promptTokenCount),
      ...(answered === undefined && thought === undefined
        ? {}
        : { output_tokens: (answered ?? 0) + (thought ?? 0) }),
      cache_read_tokens: count(raw.cachedContentTokenCount) ?? 0,
    };
    if (record(body.promptFeedback).blockReason)
      return { ok: false, failure: "refused", usage, status };
    const candidate = list(body.candidates)[0];
    const finish = candidate?.finishReason;
    if (finish === "MAX_TOKENS") return { ok: false, failure: "truncated", usage, status };
    if (finish !== "STOP") {
      const failure = REFUSALS.has(String(finish)) ? "refused" : "invalid_output";
      return { ok: false, failure, usage, status };
    }
    const text = list(record(candidate?.content).parts)
      .filter((part) => part.thought !== true && typeof part.text === "string")
      .map((part) => part.text)
      .join("");
    if (!text) return { ok: false, failure: "invalid_output", usage, status };
    return { ok: true, text, usage, status };
  }
}
