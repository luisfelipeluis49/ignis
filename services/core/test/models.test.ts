// The model adapters against local imitations of the vendors. Only the last tests reach a vendor,
// each only with its own key and an explicit IGNIS_LIVE_<VENDOR>_MODEL.
import { afterEach, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadModelConfig, MODEL_KEY_VARIABLES, type ModelVendor } from "../src/config.ts";
import type { ExplainRequest, JudgeRequest, SuggestRequest } from "../src/intelligence/types.ts";
import { AnthropicProvider } from "../src/models/anthropic.ts";
import { GoogleProvider } from "../src/models/google.ts";
import { HedgedModel, type HedgedOptions } from "../src/models/hedged.ts";
import { createModel, createProvider } from "../src/models/index.ts";
import { createModelLog } from "../src/models/log.ts";
import { OpenAiProvider } from "../src/models/openai.ts";
import type { Provider, ProviderOptions } from "../src/models/provider.ts";
import { ScriptedModel } from "../src/models/scripted.ts";
import { judgeCompletion, PROMPT_VERSIONS, parseJudge, SCHEMAS } from "../src/models/tasks.ts";
import { eventually } from "./helpers.ts";

const KEY = "test-key-zqxsecret";
const SENTINEL = "zqxsaid";

const JUDGE: JudgeRequest = {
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
const EXPLAIN: ExplainRequest = {
  segment_id: "seg_2",
  expression: "circle back",
  sentence: { speaker_label: "usr_ben", text: `Let's circle back ${SENTINEL}`, language: "en" },
  listener_native_language: "pt-BR",
  glossary_meaning: null,
};
const SUGGEST: SuggestRequest = {
  segment_id: "seg_3",
  text: `I forgot my guarda-chuva ${SENTINEL}`,
  language: "en",
  expression: "umbrella",
  meaning: "guarda-chuva",
};

const YES = {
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

interface Seen {
  path: string;
  query: string;
  headers: Headers;
  // biome-ignore lint/suspicious/noExplicitAny: assertions reach into whatever was sent
  body: any;
  aborted: boolean;
}

type Behaviour = (seen: Seen) => Response | Promise<Response>;

const servers: { stop(force: boolean): unknown }[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) void server.stop(true);
});

function imitation(behaviour: Behaviour) {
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
const after =
  (ms: number, behaviour: Behaviour): Behaviour =>
  async (seen) => {
    await Bun.sleep(ms);
    return behaviour(seen);
  };

interface Vendor {
  name: ModelVendor;
  make(options: ProviderOptions): Provider;
  /** A successful response carrying `text`. */
  ok(text: string): unknown;
  refused: unknown;
  truncated: unknown;
  check(seen: Seen, model: string): void;
  model: string;
}

const VENDORS: Vendor[] = [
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

function model(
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

const entries = (lines: string[]) => lines.map((line) => JSON.parse(line));

describe.each(VENDORS)("$name adapter", (vendor) => {
  it("translates a sentence, logging none of it", async () => {
    const server = imitation(() => Response.json(vendor.ok('{"translation":"Bom dia"}')));
    const lines: string[] = [];
    const request = {
      segment_id: "seg_4",
      text: `Good morning ${SENTINEL}`,
      language: "en" as const,
      languages: ["en", "pt-BR"] as const,
    };
    const result = await model(vendor, server.baseUrl, {}, lines).translate(request, 2000);
    expect(result).toBe("Bom dia");
    const sent = JSON.stringify(server.requests[0]?.body);
    expect(sent).toContain(SENTINEL);
    expect(sent).toContain("guessed_language");
    expect(sent).not.toContain("seg_4");
    expect(entries(lines)[0]).toMatchObject({ task: "translate", outcome: "ok" });
    expect(lines.join()).not.toContain(SENTINEL);
  });

  it("sends a structured request and reads the answer and the tokens", async () => {
    const server = imitation(() => Response.json(vendor.ok(JSON.stringify(YES))));
    const lines: string[] = [];
    const result = await model(vendor, server.baseUrl, {}, lines).judge(JUDGE, 2000);
    expect(result).toEqual(YES as never);
    const [seen] = server.requests;
    vendor.check(seen as Seen, vendor.model);
    const [call, summary] = entries(lines);
    expect(call).toMatchObject({
      event: "model_call",
      task: "judge",
      vendor: vendor.name,
      model: vendor.model,
      role: "primary",
      outcome: "ok",
      status: 200,
      segment_id: "seg_1",
      input_tokens: 100,
      output_tokens: 5,
      cache_read_tokens: 90,
    });
    expect(summary).toMatchObject({ event: "model_result", outcome: "ok", vendor: vendor.name });
    expect(lines.join("")).not.toContain("zqx");
    expect(lines.join("")).not.toContain("umbrella");
  });

  it("answers explain and suggest", async () => {
    const server = imitation((seen) => {
      const wantsExplain = JSON.stringify(seen.body).includes("listener_native_language");
      const answer = wantsExplain
        ? { meaning: "voltar ao assunto", plain: "return to it later" }
        : { sentence: "I forgot my umbrella." };
      return Response.json(vendor.ok(JSON.stringify(answer)));
    });
    const subject = model(vendor, server.baseUrl, { now: () => 0, newId: (p) => `${p}_1` });
    expect(await subject.explain(EXPLAIN, 2000)).toEqual({
      intervention_id: "int_1",
      kind: "listener_explain",
      signal: "idiom",
      targets: [],
      expression: "circle back",
      meaning: "voltar ao assunto",
      language: "en",
      plain: "return to it later",
      meaning_source: "model",
      example: null,
      said: null,
      candidates: null,
      tier: 2,
      expires_at: "1970-01-01T00:00:08.000Z",
    });
    expect(await subject.suggest(SUGGEST)).toBe("I forgot my umbrella.");
  });

  it.each([
    ["refused", () => Response.json(vendor.refused)],
    ["truncated", () => Response.json(vendor.truncated)],
    ["invalid_output", () => Response.json(vendor.ok("not json"))],
    ["invalid_output", () => Response.json(vendor.ok(JSON.stringify({ ...YES, signal: "x" })))],
    ["invalid_output", () => Response.json(vendor.ok(JSON.stringify({ ...YES, confidence: 7 })))],
    ["invalid_output", () => new Response("<html>")],
    ["http_error", () => new Response(`bad ${SENTINEL} ${KEY}`, { status: 429 })],
    [
      "network_error",
      () => new Response(null, { status: 302, headers: { location: "http://127.0.0.1:1/" } }),
    ],
  ])("gives null when the answer is %s", async (outcome, behaviour) => {
    const server = imitation(behaviour);
    const lines: string[] = [];
    expect(await model(vendor, server.baseUrl, {}, lines).judge(JUDGE, 2000)).toBeNull();
    expect(entries(lines)[0].outcome).toBe(outcome);
    expect(entries(lines)[1]).toMatchObject({ event: "model_result", outcome: "failed" });
    expect(lines.join("")).not.toContain("zqx");
  });

  it("gives up at the deadline and aborts the request", async () => {
    const server = imitation(after(1000, () => Response.json(vendor.ok(JSON.stringify(YES)))));
    const lines: string[] = [];
    const started = performance.now();
    expect(await model(vendor, server.baseUrl, {}, lines).judge(JUDGE, 80)).toBeNull();
    expect(performance.now() - started).toBeLessThan(500);
    await eventually(() => expect(server.requests[0]?.aborted).toBe(true));
    await eventually(() => expect(lines).toHaveLength(2));
    expect(entries(lines).map((entry) => entry.outcome)).toEqual(["timeout", "timeout"]);
  });
});

describe("hedging", () => {
  const [anthropic, google] = VENDORS as [Vendor, Vendor, Vendor];
  const yes = (vendor: Vendor, expression: string) => () =>
    Response.json(vendor.ok(JSON.stringify({ ...YES, expression })));

  function pair(first: Behaviour, second: Behaviour, hedgeAfterMs: number) {
    const one = imitation(first);
    const two = imitation(second);
    const lines: string[] = [];
    const fallback = google.make({ model: google.model, apiKey: KEY, baseUrl: two.baseUrl });
    const subject = model(anthropic, one.baseUrl, { fallback, hedgeAfterMs }, lines);
    return { one, two, lines, subject };
  }

  it("does not ask the fallback when the first is quick", async () => {
    const { two, subject } = pair(yes(anthropic, "first"), yes(google, "second"), 200);
    expect((await subject.judge(JUDGE, 2000))?.expression).toBe("first");
    await Bun.sleep(300);
    expect(two.requests).toHaveLength(0);
  });

  it("takes the fallback when the first is slow, and aborts the first", async () => {
    const slow = after(1000, yes(anthropic, "first"));
    const { one, lines, subject } = pair(slow, yes(google, "second"), 30);
    expect((await subject.judge(JUDGE, 2000))?.expression).toBe("second");
    await eventually(() => expect(one.requests[0]?.aborted).toBe(true));
    await eventually(() => expect(lines).toHaveLength(3));
    const calls = entries(lines).filter((entry) => entry.event === "model_call");
    expect(calls.map((c) => [c.role, c.outcome]).sort()).toEqual([
      ["fallback", "ok"],
      ["primary", "lost"],
    ]);
  });

  it("still takes the first when it beats the fallback", async () => {
    const first = after(80, yes(anthropic, "first"));
    const second = after(1000, yes(google, "second"));
    const { two, subject } = pair(first, second, 20);
    expect((await subject.judge(JUDGE, 2000))?.expression).toBe("first");
    await eventually(() => expect(two.requests[0]?.aborted).toBe(true));
  });

  it("asks the fallback at once when the first fails", async () => {
    const failing = () => new Response("no", { status: 500 });
    const { subject } = pair(failing, yes(google, "second"), 60_000);
    const started = performance.now();
    expect((await subject.judge(JUDGE, 10_000))?.expression).toBe("second");
    expect(performance.now() - started).toBeLessThan(2000);
  });

  it("waits for the first when the fallback fails, and gives null when both do", async () => {
    const failing = () => new Response("no", { status: 500 });
    const slow = pair(after(80, yes(anthropic, "first")), failing, 20);
    expect((await slow.subject.judge(JUDGE, 2000))?.expression).toBe("first");
    const both = pair(failing, failing, 20);
    expect(await both.subject.judge(JUDGE, 2000)).toBeNull();
    expect(both.two.requests).toHaveLength(1);
  });

  it("calls nobody without time", async () => {
    const { one, subject } = pair(yes(anthropic, "first"), yes(google, "second"), 20);
    expect(await subject.judge(JUDGE, 0)).toBeNull();
    expect(one.requests).toHaveLength(0);
  });
});

describe("requests", () => {
  it("sends six sentences before, no ids, and the same context in any order", () => {
    const request = judgeCompletion(JUDGE);
    const input = JSON.parse(request.input);
    expect(input.previous).toHaveLength(6);
    expect(input.previous[0].text).toBe("line 2");
    expect(new Set(input.previous.map((s: { speaker: string }) => s.speaker))).toEqual(
      new Set(["S1", "S2"]),
    );
    expect(`${request.input}${request.context}`).not.toContain("usr_zqx");
    expect(`${request.input}${request.context}`).not.toContain("seg_1");
    const reversed = {
      languages: [...JUDGE.context.languages].reverse(),
      terms: [...JUDGE.context.terms].reverse(),
    };
    expect(judgeCompletion({ ...JUDGE, context: reversed }).context).toBe(request.context);
    expect(Object.keys(request.schema.properties)[0]).toBe("intervene");
    expect(PROMPT_VERSIONS.judge).toBe(2);
    expect(request.instructions).toContain("2–3 distinct words clearly fit");
    expect(request.instructions).toContain("Never infer");
  });

  it("normalises an answer that does not intervene", async () => {
    const [vendor] = VENDORS as [Vendor, Vendor, Vendor];
    const server = imitation(() =>
      Response.json(
        vendor.ok(
          JSON.stringify({
            ...YES,
            intervene: false,
            candidates: [{ expression: "x", meaning: "y" }],
            confidence: 0.1,
          }),
        ),
      ),
    );
    expect(await model(vendor, server.baseUrl).judge(JUDGE, 2000)).toMatchObject({
      intervene: false,
      signal: null,
      expression: null,
      candidates: null,
      confidence: 0.1,
    });
  });

  it("parses judge candidates with backward compat, promotion, dedup, cap, and rejection", async () => {
    // 1. Omitted `candidates` stays backward compatible with `candidates: null`.
    const withoutCandidates = {
      intervene: true,
      signal: "trails_off",
      owner: "speaker",
      expression: "umbrella",
      meaning: "guarda-chuva",
      language: "en",
      plain: null,
      confidence: 0.9,
    } as const;
    expect(parseJudge(JSON.stringify(withoutCandidates))).toEqual({
      value: {
        intervene: true,
        signal: "trails_off",
        owner: "speaker",
        expression: "umbrella",
        meaning: "guarda-chuva",
        language: "en",
        plain: null,
        candidates: null,
        confidence: 0.9,
      },
    });

    // 2. When `expression` is set alongside `candidates`, `candidates` is cleared to `null`.
    expect(
      parseJudge(
        JSON.stringify({
          ...withoutCandidates,
          candidates: [
            { expression: "parasol", meaning: "sombrinha" },
            { expression: "raincoat", meaning: "capa de chuva" },
          ],
        }),
      ),
    ).toEqual({
      value: { ...withoutCandidates, candidates: null },
    });

    // 3. Single valid candidate (after filtering invalid entries) promotes to `expression` + `meaning`.
    expect(
      parseJudge(
        JSON.stringify({
          intervene: true,
          signal: "restarts",
          owner: "speaker",
          expression: null,
          meaning: null,
          language: "en",
          plain: null,
          candidates: [
            { expression: " ", meaning: "vazio" },
            { expression: "  postpone  ", meaning: " adiar " },
            { expression: "delay", meaning: "" },
          ],
          confidence: 0.85,
        }),
      ),
    ).toEqual({
      value: {
        intervene: true,
        signal: "restarts",
        owner: "speaker",
        expression: "postpone",
        meaning: "adiar",
        language: "en",
        plain: null,
        candidates: null,
        confidence: 0.85,
      },
    });

    // 4. 2-3 valid candidates deduplicate by lowercase trimmed expression and cap at 3.
    const multiRaw = JSON.stringify({
      intervene: true,
      signal: "talks_around",
      owner: "speaker",
      expression: null,
      meaning: null,
      language: "en",
      plain: null,
      candidates: [
        { expression: " postpone ", meaning: " adiar " },
        { expression: "POSTPONE", meaning: "adiar de novo" },
        { expression: "defer", meaning: "postergar" },
        { expression: "reschedule", meaning: "reagendar" },
        { expression: "push back", meaning: "empurrar" },
      ],
      confidence: 0.82,
    });
    const parsedMulti = {
      intervene: true,
      signal: "talks_around" as const,
      owner: "speaker" as const,
      expression: null,
      meaning: null,
      language: "en" as const,
      plain: null,
      candidates: [
        { expression: "postpone", meaning: "adiar" },
        { expression: "defer", meaning: "postergar" },
        { expression: "reschedule", meaning: "reagendar" },
      ],
      confidence: 0.82,
    };
    expect(parseJudge(multiRaw)).toEqual({ value: parsedMulti });

    // Also passes end-to-end through a vendor adapter.
    const [vendor] = VENDORS as [Vendor, Vendor, Vendor];
    const server = imitation(() => Response.json(vendor.ok(multiRaw)));
    expect(await model(vendor, server.baseUrl).judge(JUDGE, 2000)).toEqual(parsedMulti);

    // 5. Rejects null `expression` with 0 valid candidates or non-array `candidates`.
    const noExpr = {
      intervene: true,
      signal: "trails_off",
      owner: "speaker",
      expression: null,
      meaning: null,
      language: "en",
      plain: null,
      confidence: 0.8,
    };
    expect(parseJudge(JSON.stringify({ ...noExpr, candidates: null }))).toBeNull();
    expect(parseJudge(JSON.stringify({ ...noExpr, candidates: [] }))).toBeNull();
    expect(
      parseJudge(JSON.stringify({ ...noExpr, candidates: [{ expression: "x", meaning: " " }] })),
    ).toBeNull();
    expect(parseJudge(JSON.stringify({ ...noExpr, candidates: "bad" }))).toBeNull();

    // 6. Enforces allowed CANDIDATE_SIGNALS when `expression` is null (for 1 or 2-3 candidates).
    for (const signal of ["trails_off", "talks_around", "restarts", "says_unknown"] as const) {
      expect(
        parseJudge(
          JSON.stringify({
            ...noExpr,
            signal,
            candidates: [
              { expression: "postpone", meaning: "adiar" },
              { expression: "defer", meaning: "postergar" },
            ],
          }),
        )?.value.signal,
      ).toBe(signal);
    }
    for (const signal of ["code_switch", "false_friend", "not_understood"] as const) {
      expect(
        parseJudge(
          JSON.stringify({
            ...noExpr,
            signal,
            candidates: [{ expression: "postpone", meaning: "adiar" }],
          }),
        ),
      ).toBeNull();
      expect(
        parseJudge(
          JSON.stringify({
            ...noExpr,
            signal,
            candidates: [
              { expression: "postpone", meaning: "adiar" },
              { expression: "defer", meaning: "postergar" },
            ],
          }),
        ),
      ).toBeNull();
    }
  });

  it("takes a null suggestion as an answer, not a failure", async () => {
    const [vendor] = VENDORS as [Vendor, Vendor, Vendor];
    const server = imitation(() => Response.json(vendor.ok('{"sentence":null}')));
    const lines: string[] = [];
    expect(await model(vendor, server.baseUrl, {}, lines).suggest(SUGGEST)).toBeNull();
    expect(entries(lines)[1].outcome).toBe("ok");
  });

  it("translates from its script, and nothing else", async () => {
    const model = new ScriptedModel([{ text: "Bom dia", translate: { answer: "Good morning" } }]);
    const languages = ["en", "pt-BR"] as const;
    const ask = (text: string) =>
      model.translate({ segment_id: "s", text, language: "pt-BR", languages }, 100);
    expect(await ask("bom dia!")).toBe("Good morning");
    expect(await ask("Boa noite")).toBeNull();
  });
});

describe("explanations and finish reasons", () => {
  const [, google] = VENDORS as [Vendor, Vendor, Vendor];

  it("keeps the company's meaning over the model's", async () => {
    const answer = JSON.stringify({ meaning: "the model's", plain: "later" });
    const server = imitation(() => Response.json(google.ok(answer)));
    const request = { ...EXPLAIN, glossary_meaning: "the company's" };
    const card = await model(google, server.baseUrl).explain(request, 2000);
    expect(card).toMatchObject({ signal: "term", meaning: "the company's", plain: "later" });
  });

  it.each([
    ["SAFETY", "refused"],
    ["OTHER", "invalid_output"],
    ["MALFORMED_RESPONSE", "invalid_output"],
  ])("reads Gemini's %s as %s", async (finishReason, outcome) => {
    const server = imitation(() => Response.json({ candidates: [{ finishReason }] }));
    const lines: string[] = [];
    await model(google, server.baseUrl, {}, lines).judge(JUDGE, 2000);
    expect(entries(lines)[0].outcome).toBe(outcome);
  });
});

describe("scripted fake", () => {
  const text = "We should… we need to… make it later.";
  const request = (said: string) => ({
    ...JUDGE,
    sentence: { ...JUDGE.sentence, text: said },
  });

  it("answers by the sentence's text and says nothing otherwise", async () => {
    const subject = new ScriptedModel([
      { text, judge: { answer: { intervene: true, signal: "restarts", confidence: 0.95 } } },
    ]);
    const answer = await subject.judge(request("we should we need to make it later"), 100);
    expect(answer).toMatchObject({ intervene: true, signal: "restarts", plain: null });
    expect(await subject.judge(request("hello"), 100)).toMatchObject({ intervene: false });
    expect(await subject.suggest(SUGGEST)).toBeNull();
    expect(subject.calls.map((call) => call.task)).toEqual(["judge", "judge", "suggest"]);
  });

  it("refuses two entries for the same sentence", () => {
    expect(() => new ScriptedModel([{ text: "Hello there." }, { text: "hello, there" }])).toThrow(
      "same text",
    );
  });

  it("is late like a model, or late with its answer", async () => {
    const slept: number[] = [];
    const sleep = async (ms: number) => void slept.push(ms);
    const answer = { intervene: true, signal: "restarts" as const };
    const honest = new ScriptedModel([{ text, judge: { answer, delay_ms: 5000 } }], { sleep });
    expect(await honest.judge(request(text), 2000)).toBeNull();
    const late = new ScriptedModel([{ text, judge: { answer, delay_ms: 5000, late: true } }], {
      sleep,
    });
    expect(await late.judge(request(text), 2000)).toMatchObject(answer);
    expect(slept).toEqual([2000, 5000]);
  });

  it("is chosen with fake:<file>", async () => {
    const directory = mkdtempSync(join(tmpdir(), "ignis-script-"));
    try {
      const path = join(directory, "script.json");
      writeFileSync(path, JSON.stringify([{ text: SUGGEST.text, suggest: { answer: "Better." } }]));
      const config = loadModelConfig({ IGNIS_JUDGE_MODEL: `fake:${path}` }, "dev");
      expect(await createModel(config).suggest(SUGGEST)).toBe("Better.");
      writeFileSync(path, "{}");
      expect(() => createModel(config)).toThrow("script");
    } finally {
      rmSync(directory, { recursive: true });
    }
  });
});

describe("judge model configuration", () => {
  it("is the fake when unset, in dev only", () => {
    expect(loadModelConfig({}, "dev")).toEqual({ fake: true, script: null });
    for (const stage of ["staging", "prod"] as const) {
      expect(() => loadModelConfig({}, stage)).toThrow("IGNIS_JUDGE_MODEL is not set");
      for (const IGNIS_JUDGE_MODEL of ["fake", "fake:/tmp/x.json"])
        expect(() => loadModelConfig({ IGNIS_JUDGE_MODEL }, stage)).toThrow("fake");
    }
  });

  it("reads vendor, model and only the keys it needs", () => {
    const env = { IGNIS_JUDGE_MODEL: "openai:ft:gpt", OPENAI_API_KEY: KEY };
    expect(() => loadModelConfig(env, "prod")).toThrow("<vendor>:<model>");
    const good = {
      IGNIS_JUDGE_MODEL: "anthropic:claude-x",
      IGNIS_JUDGE_FALLBACK_MODEL: "google:gemini-x",
      ANTHROPIC_API_KEY: "a",
    };
    // The fallback receives the same text, so it needs the same statement.
    expect(() => loadModelConfig(good, "prod")).toThrow("IGNIS_GOOGLE_TRAINING_OFF");
    const confirmed = { ...good, IGNIS_GOOGLE_TRAINING_OFF: "confirmed" };
    expect(() => loadModelConfig(confirmed, "prod")).toThrow("GEMINI_API_KEY");
    expect(loadModelConfig({ ...confirmed, GEMINI_API_KEY: "g" }, "prod")).toEqual({
      fake: false,
      primary: { vendor: "anthropic", model: "claude-x", apiKey: "a" },
      fallback: { vendor: "google", model: "gemini-x", apiKey: "g" },
    });
  });

  it.each(["claude-x", "mistral:x", "openai:", "google:../x", "toString:x"])(
    "refuses %s",
    (value) => {
      expect(() => loadModelConfig({ IGNIS_JUDGE_MODEL: value }, "dev")).toThrow(
        "IGNIS_JUDGE_MODEL",
      );
    },
  );

  it("refuses a fallback beside the fake", () => {
    expect(() => loadModelConfig({ IGNIS_JUDGE_FALLBACK_MODEL: "openai:x" }, "dev")).toThrow(
      "IGNIS_JUDGE_FALLBACK_MODEL",
    );
  });
});

// Synthetic text only. Check the vendor's retention terms before setting these (AGENTS.md 8.4).
describe("live", () => {
  for (const vendor of Object.keys(MODEL_KEY_VARIABLES) as ModelVendor[]) {
    const apiKey = process.env[MODEL_KEY_VARIABLES[vendor]];
    const name = process.env[`IGNIS_LIVE_${vendor.toUpperCase()}_MODEL`];
    it.skipIf(!apiKey || !name)(
      `${vendor} judges and suggests`,
      async () => {
        const lines: string[] = [];
        const subject = new HedgedModel({
          primary: createProvider({ vendor, model: name as string, apiKey: apiKey as string }),
          log: createModelLog((line) => void lines.push(line)),
          suggestTimeoutMs: 20_000,
        });
        const judged = await subject.judge(JUDGE, 20_000);
        expect(judged, lines.join("")).not.toBeNull();
        await subject.suggest(SUGGEST);
        expect(entries(lines).at(-1).outcome, lines.join("")).toBe("ok");
      },
      60_000,
    );
  }
});
