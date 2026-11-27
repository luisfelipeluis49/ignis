// Report generation (AGENTS.md 7.7): the rules, the scripted fake, the configuration and the three
// vendor adapters against a local imitation. Only the last tests reach a vendor, each only with its
// own key and an explicit IGNIS_LIVE_<VENDOR>_MODEL.
import { afterEach, describe, expect, it } from "bun:test";
import {
  type MistakeKind,
  type MistakeTopic,
  type ReportBody,
  validateReportBody,
} from "@ignis/contracts";
import { MODEL_KEY_VARIABLES, type ModelVendor } from "../src/config.ts";
import { createLog } from "../src/log.ts";
import { HedgedModel } from "../src/models/hedged.ts";
import { createModel, createProvider } from "../src/models/index.ts";
import { createModelLog } from "../src/models/log.ts";
import { loadReportModelConfig } from "../src/models/report-config.ts";
import { type ScriptEntry, ScriptedModel } from "../src/models/scripted.ts";
import { parseReport, REPORT_MAX_OUTPUT_TOKENS, reportCompletion } from "../src/models/tasks.ts";
import type { ReportOwnSentence, ReportRequest } from "../src/models/types.ts";
import {
  applyReportRules,
  generateReport,
  MIN_WORD_CONFIDENCE,
} from "../src/workers/report/index.ts";

const KEY = "test-key-zqxsecret";
const SENTINEL = "zqxsaid";

/** Words as a recogniser gives them; `unsure` maps a word to its confidence. */
function sentence(
  segment_id: string,
  text: string,
  unsure: Record<string, number> = {},
  language: ReportOwnSentence["language"] = "en",
): ReportOwnSentence {
  const words = text
    .split(/\s+/)
    .map((word) => word.replace(/[.,?!]/g, ""))
    .map((word) => ({ text: word, confidence: unsure[word] ?? 0.98 }));
  return { segment_id, text, language, words };
}

const SLIDES = "I finish the slides yesterday.";
const SEND = "We send the build last week.";
const FINE = "The team agreed on the scope.";
const OWN = "Eu vou mandar depois.";

function request(sentences?: ReportOwnSentence[]): ReportRequest {
  return {
    session_id: "ses_1",
    learning_language: "en",
    native_language: "pt-BR",
    sentences: sentences ?? [
      sentence("seg_1", SLIDES),
      sentence("seg_2", SEND),
      sentence("seg_3", FINE),
    ],
    words_needed: [
      { expression: "postpone", meaning: "adiar", times: 1 },
      { expression: "Postpone", meaning: "adiar", times: 2 },
    ],
  };
}

type Fix = [n: number, better: string, kind?: MistakeKind, topic?: MistakeTopic];

const raw = (fixes: Fix[], focus = "Passado dos verbos.") =>
  JSON.stringify({
    corrections: fixes.map(([n, better, kind = "grammar", topic = "verb_tense"]) => ({
      n,
      better,
      mistakes: [{ kind, topic, why: "O verbo vai\npara o passado." }],
    })),
    went_well: ["Foi claro.", "Boa pergunta.", "Terceira."],
    focus_next: focus,
  });

function ruled(req: ReportRequest, fixes: Fix[]): ReportBody {
  const body = applyReportRules(req, parseReport(raw(fixes), req)?.value ?? null);
  if (!body) throw new Error("no report");
  return body;
}

const betters = (req: ReportRequest, fixes: Fix[]) =>
  ruled(req, fixes).my_sentences.map((s) => s.better);

function expectContract(body: ReportBody) {
  expect(validateReportBody(body)).toBe(true);
}

describe("report rules", () => {
  it("builds a ReportBody, grouped by kind and topic, with one line of why", () => {
    const body = ruled(request(), [
      [1, "I finished the slides yesterday."],
      [2, "We sent the build last week."],
    ]);
    expectContract(body);
    expect(body.my_sentences).toEqual([
      {
        segment_id: "seg_1",
        text: SLIDES,
        better: "I finished the slides yesterday.",
        topic: "verb_tense",
      },
      {
        segment_id: "seg_2",
        text: SEND,
        better: "We sent the build last week.",
        topic: "verb_tense",
      },
    ]);
    expect(body.mistakes).toEqual([
      {
        kind: "grammar",
        topic: "verb_tense",
        said: SLIDES,
        better: "I finished the slides yesterday.",
        why: "O verbo vai para o passado.",
        count: 2,
      },
    ]);
    expect(body.words_needed).toEqual([{ expression: "postpone", meaning: "adiar", times: 3 }]);
    expect(body.went_well).toEqual(["Foi claro.", "Boa pergunta."]);
    expect(body.focus_next).toBe("Passado dos verbos.");
  });

  it("drops a correction of a word the recogniser was not sure of", () => {
    const low = MIN_WORD_CONFIDENCE - 0.01;
    const fix: Fix[] = [[1, "I finished the slides yesterday."]];
    const others = [sentence("seg_2", SEND), sentence("seg_3", FINE)];
    const on = (unsure: Record<string, number>) =>
      betters(request([sentence("seg_1", SLIDES, unsure), ...others]), fix).length;
    expect(on({ finish: low })).toBe(0);
    expect(on({ finish: MIN_WORD_CONFIDENCE })).toBe(1);
    // An unsure word the correction does not touch changes nothing.
    expect(on({ slides: low })).toBe(1);
  });

  it("checks both neighbours of an inserted word", () => {
    const text = "I am engineer here.";
    const fix: Fix[] = [[1, "I am an engineer here.", "grammar", "articles"]];
    const others = [sentence("seg_2", SEND), sentence("seg_3", FINE)];
    const on = (unsure: Record<string, number>) =>
      betters(request([sentence("seg_1", text, unsure), ...others]), fix).length;
    expect(on({})).toBe(1);
    expect(on({ am: 0.2 })).toBe(0);
    expect(on({ engineer: 0.2 })).toBe(0);
    expect(on({ here: 0.2 })).toBe(1);
  });

  it("trusts no word without a confidence", () => {
    const req = request();
    for (const row of req.sentences) row.words = [];
    const body = ruled(req, [[1, "I finished the slides yesterday."]]);
    expect(body.mistakes).toEqual([]);
    // The advice was about what was dropped.
    expect(body.focus_next).toBe("");
  });

  it("drops corrections that change nothing a listener hears", () => {
    const req = request([
      sentence("seg_1", "um I dont know"),
      sentence("seg_2", "send the e-mail"),
      sentence("seg_3", FINE),
    ]);
    expect(
      betters(req, [
        [1, "I don't know."],
        [2, "Send the email."],
        [3, FINE],
      ]),
    ).toEqual([]);
  });

  it("drops sentences that are not in the input or not in the language being learned", () => {
    const req = request([
      sentence("seg_1", SLIDES),
      sentence("seg_2", OWN, {}, "pt-BR"),
      sentence("seg_3", FINE),
    ]);
    const body = ruled(req, [
      [9, "Invented."],
      [2, "Eu vou enviar depois."],
    ]);
    expect(body.my_sentences).toEqual([]);
    expect(body.mistakes).toEqual([]);

    // The same for a model port that answers with a body of its own.
    const invented = { segment_id: "seg_x", text: "Never said.", better: "Never.", topic: "other" };
    const answer: ReportBody = {
      my_sentences: [
        invented as ReportBody["my_sentences"][number],
        { segment_id: "seg_1", text: "Not what I said.", better: "No.", topic: "other" },
      ],
      mistakes: [
        {
          kind: "grammar",
          topic: "other",
          said: "Never said.",
          better: "Never.",
          why: "x",
          count: 1,
        },
      ],
      words_needed: [{ expression: "invented", meaning: "x", times: 9 }],
      went_well: [],
      focus_next: "x",
    };
    const out = applyReportRules(req, answer);
    expect(out?.my_sentences).toEqual([]);
    expect(out?.mistakes).toEqual([]);
    expect(out?.words_needed).toEqual([{ expression: "postpone", meaning: "adiar", times: 3 }]);
  });

  it("gives no report under three sentences or without an answer", () => {
    const two = request([sentence("seg_1", SLIDES), sentence("seg_2", SEND)]);
    expect(applyReportRules(two, parseReport(raw([]), two)?.value ?? null)).toBeNull();
    expect(applyReportRules(request(), null)).toBeNull();
    // An answer with nothing wrong is a report.
    expect(ruled(request(), []).mistakes).toEqual([]);
  });

  it("refuses a malformed answer instead of reading it as nothing wrong", () => {
    const req = request();
    for (const bad of [
      "not json",
      "{}",
      '{"corrections":[{"n":1}],"went_well":[],"focus_next":""}',
      raw([[1, "I finished.", "style" as MistakeKind]]),
    ])
      expect(parseReport(bad, req)).toBeNull();
  });
});

describe("generateReport", () => {
  const entries: ScriptEntry[] = [
    {
      text: SLIDES,
      report: {
        answer: {
          better: "I finished the slides yesterday.",
          mistakes: [{ kind: "grammar", topic: "verb_tense", why: "Passado." }],
          went_well: [`Claro ${SENTINEL}`],
          focus_next: "Passado.",
        },
      },
    },
  ];

  it("runs the scripted model and logs no text", async () => {
    const lines: string[] = [];
    const log = createLog((line) => void lines.push(line));
    const body = await generateReport(request(), {
      model: new ScriptedModel(entries),
      enabled: true,
      log,
    });
    expect(body?.mistakes).toHaveLength(1);
    expectContract(body as ReportBody);
    const written = lines.join("");
    expect(JSON.parse(written)).toMatchObject({ event: "report", code: "ok", count: 1 });
    for (const text of [SENTINEL, "slides", "Passado"]) expect(written).not.toContain(text);
  });

  it("does not call the model when disabled or too short", async () => {
    const model = new ScriptedModel(entries);
    expect(await generateReport(request(), { model, enabled: false })).toBeNull();
    const short = request([sentence("seg_1", SLIDES)]);
    expect(await generateReport(short, { model, enabled: true })).toBeNull();
    expect(model.calls).toHaveLength(0);
  });

  it("does not call the model with nothing in the language being learned", async () => {
    const model = new ScriptedModel(entries);
    const own = ["seg_1", "seg_2", "seg_3"].map((id) => sentence(id, OWN, {}, "pt-BR"));
    expect(await generateReport(request(own), { model, enabled: true })).toBeNull();
    expect(model.calls).toHaveLength(0);
  });

  it("gives no report when the model has no answer or fails", async () => {
    const options = { enabled: true };
    expect(await generateReport(request(), { ...options, model: new ScriptedModel() })).toBeNull();
    const failing = { report: () => Promise.reject(new Error(SENTINEL)) };
    expect(await generateReport(request(), { ...options, model: failing })).toBeNull();
  });
});

describe("report model configuration", () => {
  it("has no default vendor, and the fake only in dev", async () => {
    expect(loadReportModelConfig({}, "dev")).toEqual({ fake: true, script: null });
    expect(await createModel(loadReportModelConfig({}, "dev")).report(request())).toBeNull();
    for (const stage of ["staging", "prod"] as const) {
      expect(() => loadReportModelConfig({}, stage)).toThrow("IGNIS_REPORT_MODEL is not set");
      for (const IGNIS_REPORT_MODEL of ["fake", "fake:x.json"])
        expect(() => loadReportModelConfig({ IGNIS_REPORT_MODEL }, stage)).toThrow("fake");
    }
  });

  it("reads <vendor>:<model> and its key", () => {
    const env = { IGNIS_REPORT_MODEL: "google:gemini-x" };
    const confirmed = { ...env, IGNIS_GOOGLE_TRAINING_OFF: "confirmed" };
    expect(() => loadReportModelConfig(env, "prod")).toThrow("IGNIS_GOOGLE_TRAINING_OFF");
    expect(() => loadReportModelConfig(confirmed, "prod")).toThrow("GEMINI_API_KEY");
    expect(loadReportModelConfig({ ...confirmed, GEMINI_API_KEY: KEY }, "prod")).toEqual({
      fake: false,
      primary: { vendor: "google", model: "gemini-x", apiKey: KEY },
      fallback: null,
    });
    for (const IGNIS_REPORT_MODEL of ["acme:x", "openai:", "openai", "toString:x"])
      expect(() => loadReportModelConfig({ IGNIS_REPORT_MODEL }, "dev")).toThrow(
        "<vendor>:<model>",
      );
  });
});

const servers: { stop(force: boolean): unknown }[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) void server.stop(true);
});

const answer = raw([[1, "I finished the slides yesterday."]]);

const VENDORS: {
  vendor: ModelVendor;
  reply: unknown;
  // biome-ignore lint/suspicious/noExplicitAny: assertions reach into whatever was sent
  sent(body: any): { cap: number; schema: any; input: string };
}[] = [
  {
    vendor: "anthropic",
    reply: { content: [{ type: "text", text: answer }], stop_reason: "end_turn", usage: {} },
    sent: (body) => ({
      cap: body.max_tokens,
      schema: body.output_config.format.schema,
      input: body.messages[0].content,
    }),
  },
  {
    vendor: "google",
    reply: { candidates: [{ content: { parts: [{ text: answer }] }, finishReason: "STOP" }] },
    sent: (body) => ({
      cap: body.generationConfig.maxOutputTokens,
      schema: body.generationConfig.responseJsonSchema,
      input: body.contents[0].parts[0].text,
    }),
  },
  {
    vendor: "openai",
    reply: {
      status: "completed",
      output: [{ type: "message", content: [{ type: "output_text", text: answer }] }],
    },
    sent: (body) => ({
      cap: body.max_output_tokens,
      schema: body.text.format.schema,
      input: body.input,
    }),
  },
];

const PROVIDERS = {
  anthropic: async () => (await import("../src/models/anthropic.ts")).AnthropicProvider,
  google: async () => (await import("../src/models/google.ts")).GoogleProvider,
  openai: async () => (await import("../src/models/openai.ts")).OpenAiProvider,
};

describe.each(VENDORS)("$vendor report", ({ vendor, reply, sent }) => {
  it("sends only the learning-language sentences, without ids, and logs no text", async () => {
    // biome-ignore lint/suspicious/noExplicitAny: whatever was sent
    const bodies: any[] = [];
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(incoming) {
        bodies.push(await incoming.json());
        return Response.json(reply);
      },
    });
    servers.push(server);
    const Provider = await PROVIDERS[vendor]();
    const lines: string[] = [];
    const model = new HedgedModel({
      primary: new Provider({
        model: "test-1",
        apiKey: KEY,
        baseUrl: `http://127.0.0.1:${server.port}`,
      }),
      log: createModelLog((line) => void lines.push(line)),
    });
    const req = request([
      sentence("seg_secret", SLIDES),
      sentence("seg_2", `${OWN} ${SENTINEL}`, {}, "pt-BR"),
      sentence("seg_3", `${FINE} ${SENTINEL}`),
    ]);
    const body = await generateReport(req, { model, enabled: true });
    expect(body?.my_sentences.map((s) => s.segment_id)).toEqual(["seg_secret"]);

    expect(bodies).toHaveLength(1);
    const { cap, schema, input } = sent(bodies[0]);
    expect(cap).toBe(REPORT_MAX_OUTPUT_TOKENS);
    expect(schema.properties.corrections.items.required).toEqual(["n", "better", "mistakes"]);
    expect(schema.properties.corrections.items.additionalProperties).toBe(false);
    expect(JSON.parse(input).sentences.map((s: { n: number }) => s.n)).toEqual([1, 3]);
    const everything = JSON.stringify(bodies[0]);
    for (const secret of ["seg_secret", "ses_1", OWN]) expect(everything).not.toContain(secret);

    const written = lines.join("");
    expect(written).toContain('"task":"report"');
    expect(written).toContain('"session_id":"ses_1"');
    for (const secret of [SENTINEL, "slides", "verbo", KEY]) expect(written).not.toContain(secret);
  });
});

describe("a slow report", () => {
  const provider = (name: string, calls: string[], delay: number, ok: boolean) => ({
    vendor: name,
    model: "m",
    async complete() {
      calls.push(name);
      await Bun.sleep(delay);
      return ok
        ? ({ ok: true, text: answer, usage: {}, status: 200 } as const)
        : ({ ok: false, failure: "http_error", usage: {}, status: 500 } as const);
    },
  });

  it("asks a second provider only when the first fails", async () => {
    for (const [ok, expected] of [
      [true, ["a"]],
      [false, ["a", "b"]],
    ] as const) {
      const calls: string[] = [];
      const model = new HedgedModel({
        primary: provider("a", calls, 30, ok),
        fallback: provider("b", calls, 0, true),
        hedgeAfterMs: 1,
        reportTimeoutMs: 2000,
        log: () => {},
      });
      expect(await model.report(request())).not.toBeNull();
      expect(calls).toEqual([...expected]);
    }
  });

  it("is null after the time budget", async () => {
    const model = new HedgedModel({
      primary: provider("a", [], 200, true),
      reportTimeoutMs: 20,
      log: () => {},
    });
    expect(await model.report(request())).toBeNull();
  });
});

describe("live report", () => {
  for (const vendor of Object.keys(MODEL_KEY_VARIABLES) as ModelVendor[]) {
    const apiKey = process.env[MODEL_KEY_VARIABLES[vendor]];
    const name = process.env[`IGNIS_LIVE_${vendor.toUpperCase()}_MODEL`];
    it.skipIf(!apiKey || !name)(
      vendor,
      async () => {
        const primary = createProvider({ vendor, model: name as string, apiKey: apiKey as string });
        const model = new HedgedModel({ primary, log: () => {} });
        expect(await model.report(request())).not.toBeNull();
      },
      70_000,
    );
  }

  it("sends no sentence ids", () => {
    expect(reportCompletion(request()).input).not.toContain("seg_");
  });
});
