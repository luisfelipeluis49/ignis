// Hedging, scripted fake, judge configuration, and optional live vendor tests.
// Only the last tests reach a vendor, each only with its own key and an explicit IGNIS_LIVE_<VENDOR>_MODEL.
import { afterEach, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadModelConfig, MODEL_KEY_VARIABLES, type ModelVendor } from "../src/config.ts";
import { HedgedModel } from "../src/models/hedged.ts";
import { createModel, createProvider } from "../src/models/index.ts";
import { createModelLog } from "../src/models/log.ts";
import { ScriptedModel } from "../src/models/scripted.ts";
import { eventually } from "./helpers.ts";
import {
  after,
  type Behaviour,
  cleanupServers,
  entries,
  imitation,
  JUDGE,
  KEY,
  model,
  SUGGEST,
  VENDORS,
  type Vendor,
  YES,
} from "./models-helpers.ts";

afterEach(cleanupServers);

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
