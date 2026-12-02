import { expect } from "bun:test";
import type { ModelVendor } from "../src/config.ts";
import type { ExplainRequest, JudgeRequest, SuggestRequest } from "../src/intelligence/types.ts";
import { AnthropicProvider } from "../src/models/anthropic.ts";
import { GoogleProvider } from "../src/models/google.ts";
import { HedgedModel, type HedgedOptions } from "../src/models/hedged.ts";
import { createModelLog } from "../src/models/log.ts";
import { OpenAiProvider } from "../src/models/openai.ts";
import type { Provider, ProviderOptions } from "../src/models/provider.ts";
import { SCHEMAS } from "../src/models/tasks.ts";

export const KEY = "test-key-zqxsecret";
export const SENTINEL = "zqxsaid";

export const JUDGE: JudgeRequest = {
  segment_id: "seg_1",
  sentence: { speaker_label: "usr_zqx", text: `I forgot my um ${SENTINEL}`, language: "en" },
  previous: Array.from({ length: 8 }, (_, i) => ({
    speaker_label: i % 2 ? "usr_zqx" : "Other speaker 1",
    text: `line ${i}`,
    language: "en" as const,
  })),
  speaker: { native_language: "pt-BR", learning_language: "en" },
  reason: "filled_pause",
  context: {
    languages: ["pt-BR", "en"],
    terms: [
      { surface: "sprint", language: "en", kind: "used_as_is", meaning: null },
      { surface: "deploy", language: "en", kind: "used_as_is", meaning: null },
    ],
  },
};

export const EXPLAIN: ExplainRequest = {
  segment_id: "seg_2",
  expression: "circle back",
  sentence: { speaker_label: "usr_ben", text: `Let's circle back ${SENTINEL}`, language: "en" },
  listener_native_language: "pt-BR",
  glossary_meaning: null,
};

export const SUGGEST: SuggestRequest = {
  segment_id: "seg_3",
  text: `I forgot my guarda-chuva ${SENTINEL}`,
  language: "en",
  expression: "umbrella",
  meaning: "guarda-chuva",
};

export const YES = {
  intervene: true,
  signal: "trails_off",
  owner: "speaker",
  expression: "umbrella",
  meaning: "guarda-chuva",
  language: "en",
  plain: null,
  candidates: null,
  confidence: 0.9,
};

export interface Seen {
  path: string;
  query: string;
  headers: Headers;
  // biome-ignore lint/suspicious/noExplicitAny: assertions reach into whatever was sent
  body: any;
  aborted: boolean;
}

export type Behaviour = (seen: Seen) => Response | Promise<Response>;

const servers: { stop(force: boolean): unknown }[] = [];

export function cleanupServers() {
  for (const server of servers.splice(0)) void server.stop(true);
}

export function imitation(behaviour: Behaviour) {
  const requests: Seen[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const url = new URL(request.url);
      const seen: Seen = {
        path: url.pathname,
        query: url.search,
        headers: request.headers,
        body: await request.json(),
        aborted: false,
      };
      request.signal.addEventListener("abort", () => {
        seen.aborted = true;
      });
      requests.push(seen);
      return behaviour(seen);
    },
  });
  servers.push(server);
  return { baseUrl: `http://127.0.0.1:${server.port}`, requests };
}

/** Answers after a delay. */
export const after =
  (ms: number, behaviour: Behaviour): Behaviour =>
  async (seen) => {
    await Bun.sleep(ms);
    return behaviour(seen);
  };

export interface Vendor {
  name: ModelVendor;
  make(options: ProviderOptions): Provider;
  /** A successful response carrying `text`. */
  ok(text: string): unknown;
  refused: unknown;
  truncated: unknown;
  check(seen: Seen, model: string): void;
  model: string;
}

export const VENDORS: Vendor[] = [
  {
    name: "anthropic",
    model: "claude-test-1",
    make: (options) => new AnthropicProvider(options),
    ok: (text) => ({
      content: [
        { type: "thinking", thinking: "" },
        { type: "text", text },
      ],
      stop_reason: "end_turn",
      usage: {
        input_tokens: 10,
        output_tokens: 5,
        cache_read_input_tokens: 90,
        cache_creation_input_tokens: 0,
      },
    }),
    refused: { content: [], stop_reason: "refusal", usage: {} },
    truncated: { content: [{ type: "text", text: "{" }], stop_reason: "max_tokens", usage: {} },
    check({ path, headers, body }, model) {
      expect(path).toBe("/v1/messages");
      expect(headers.get("x-api-key")).toBe(KEY);
      expect(headers.get("anthropic-version")).toBe("2026-10-21");
      expect(body.model).toBe(model);
      expect(body.output_config.effort).toBe("low");
      expect(body.output_config.format).toEqual({ type: "json_schema", schema: SCHEMAS.judge });
      expect(body.system[0].cache_control).toBeUndefined();
      expect(body.system[1].cache_control).toEqual({ type: "ephemeral" });
      for (const gone of ["temperature", "top_p", "top_k", "thinking"])
        expect(body[gone]).toBeUndefined();
    },
  },
  {
    name: "google",
    model: "gemini-3.5-flash-lite",
    make: (options) => new GoogleProvider(options),
    ok: (text) => ({
      candidates: [
        {
          finishReason: "STOP",
          content: { parts: [{ text: "hm", thought: true }, { text }] },
        },
      ],
      usageMetadata: {
        promptTokenCount: 100,
        candidatesTokenCount: 4,
        thoughtsTokenCount: 1,
        cachedContentTokenCount: 90,
      },
    }),
    refused: { promptFeedback: { blockReason: "SAFETY" } },
    truncated: { candidates: [{ finishReason: "MAX_TOKENS" }] },
    check({ path, query, headers, body }, model) {
      expect(path).toBe(`/v1beta/models/${model}:generateContent`);
      expect(query).toBe("");
      expect(headers.get("x-goog-api-key")).toBe(KEY);
      expect(body.store).toBe(false);
      expect(body.systemInstruction.parts).toHaveLength(2);
      const { responseMimeType, responseJsonSchema, thinkingConfig } = body.generationConfig;
      expect(responseMimeType).toBe("application/json");
      const { propertyOrdering, ...schema } = responseJsonSchema;
      expect(schema).toEqual(SCHEMAS.judge);
      expect(propertyOrdering[0]).toBe("intervene");
      expect(thinkingConfig).toEqual({ thinkingLevel: "MINIMAL" });
    },
  },
  {
    name: "openai",
    model: "gpt-6-test",
    make: (options) => new OpenAiProvider(options),
    ok: (text) => ({
      status: "completed",
      output: [
        { type: "reasoning" },
        { type: "message", content: [{ type: "output_text", text }] },
      ],
      usage: {
        input_tokens: 100,
        output_tokens: 5,
        input_tokens_details: { cached_tokens: 90, cache_write_tokens: 0 },
      },
    }),
    refused: {
      status: "completed",
      output: [{ type: "message", content: [{ type: "refusal", refusal: "no" }] }],
    },
    truncated: { status: "incomplete", incomplete_details: { reason: "max_output_tokens" } },
    check({ path, headers, body }, model) {
      expect(path).toBe("/v1/responses");
      expect(headers.get("authorization")).toBe(`Bearer ${KEY}`);
      expect(body.model).toBe(model);
      expect(body.store).toBe(false);
      expect(body.max_output_tokens).toBeGreaterThanOrEqual(16);
      expect(body.reasoning).toEqual({ effort: "low" });
      expect(body.prompt_cache_key).toMatch(/^ignis-judge-[0-9a-f]{32}$/);
      expect(body.text.format).toMatchObject({ type: "json_schema", strict: true });
      expect(body.text.format.schema).toEqual(SCHEMAS.judge);
    },
  },
];

export function model(
  vendor: Vendor,
  baseUrl: string,
  options: Partial<HedgedOptions> = {},
  lines: string[] = [],
) {
  return new HedgedModel({
    primary: vendor.make({ model: vendor.model, apiKey: KEY, baseUrl }),
    log: createModelLog((line) => void lines.push(line)),
    ...options,
  });
}

export const entries = (lines: string[]) => lines.map((line) => JSON.parse(line));
