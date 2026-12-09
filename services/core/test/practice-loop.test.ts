// The practice voice loop (AGENTS.md 7.11) with fakes: no vendor is called.
import { afterEach, describe, expect, it } from "bun:test";
import type { ServerEvent } from "@ignis/contracts";
import { ScriptedModel } from "../src/models/scripted.ts";
import { Clauses } from "../src/practice/clauses.ts";
import { isEcho } from "../src/practice/echo.ts";
import { createPracticeLog } from "../src/practice/log.ts";
import { PracticeLoop, type PracticeLoopOptions } from "../src/practice/loop.ts";
import type { TurnEvents } from "../src/practice/turn.ts";
import { FakeTts } from "../src/tts/fake.ts";
import { eventually } from "./helpers.ts";
import { OPENING, quiet, REPLY, request, script, VOICES } from "./practice-helpers.ts";

describe("clauses", () => {
  it("cuts the first at a comma and later ones at sentence ends", () => {
    const clauses = new Clauses();
    const got = ["Good morning to you, I ", "have a question, really. ", "And then"].flatMap((p) =>
      clauses.push(p),
    );
    expect(got).toEqual(["Good morning to you,", "I have a question, really."]);
    expect(clauses.flush()).toEqual(["And then"]);
  });
});

describe("echo guard", () => {
  const line = { text: "How did the release go?", endedAt: null };
  const spoken = [line];

  it("drops what Ignis is saying or just said", () => {
    expect(isEcho("the release", spoken, 0)).toBe(true);
    expect(isEcho("how did the release go", [{ ...line, endedAt: 0 }], 1000)).toBe(true);
    expect(isEcho("did the release", [{ ...line, endedAt: 0 }], 1000)).toBe(true);
  });

  it("keeps what the person says", () => {
    expect(isEcho("It went well", spoken, 0)).toBe(false);
    expect(isEcho("the release", [{ ...line, endedAt: 0 }], 1000)).toBe(false);
    expect(isEcho("how did the release go", [{ ...line, endedAt: 0 }], 60_000)).toBe(false);
  });
});

describe("practice loop", () => {
  let loop: PracticeLoop;
  afterEach(() => loop.close());

  function setUp(extra: Partial<PracticeLoopOptions> = {}) {
    const events: Pick<ServerEvent, "type" | "payload">[] = [];
    const frames: Uint8Array[] = [];
    const logs: string[] = [];
    const model = new ScriptedModel(script);
    loop = new PracticeLoop({
      request: request(),
      model,
      tts: new FakeTts(quiet),
      voices: VOICES,
      emit: (event) => events.push(event),
      audio: (frame) => frames.push(frame),
      log: createPracticeLog((line) => logs.push(line)),
      frameMs: 0,
      ...extra,
    });
    const types = () => events.map((event) => event.type);
    const spoken = () =>
      events.flatMap((e) => (e.type === "ignis.speaking" ? [e.payload as { text: string }] : []));
    return { events, frames, logs, model, types, spoken };
  }

  const pairs = (types: string[]) => {
    for (let i = 0; i < types.length; i += 2)
      expect(types.slice(i, i + 2)).toEqual(["ignis.speaking", "ignis.speaking.ended"]);
  };

  it("speaks the opening clause by clause, each line started and ended once", async () => {
    const t = setUp();
    loop.start();
    await eventually(() => expect(t.types().length).toBe(4));
    pairs(t.types());
    expect(t.spoken().map((s) => s.text)).toEqual(["Good morning to you,", "I have a question."]);
    expect(t.frames.length).toBeGreaterThan(0);
    expect(loop.history).toEqual([{ role: "ignis", text: OPENING }]);
  });

  it("answers a sentence, and logs ids and timings but no words", async () => {
    const t = setUp();
    loop.start();
    await eventually(() => expect(loop.history.length).toBe(1));
    await Bun.sleep(50);
    loop.final("We shipped it late", "seg-1", true);
    await eventually(() => expect(loop.history.at(-1)).toEqual({ role: "ignis", text: REPLY }));
    await eventually(() => expect(t.logs.join("")).toContain('"stage":"turn","outcome":"done"'));
    const logs = t.logs.join("");
    for (const stage of ["asr_final", "model_first_clause", "tts_first_audio", "first_audio"])
      expect(logs).toContain(stage);
    expect(logs).not.toMatch(/shipped|release|afternoon/i);
  });

  it("stops at an interrupt and keeps the cut text, marked", async () => {
    // Real-time frames: the line is still playing when the person talks over it.
    const t = setUp({ frameMs: 20 });
    loop.start();
    await eventually(() => expect(t.frames.length).toBeGreaterThan(0));
    loop.interrupt();
    const sent = t.frames.length;
    expect(t.events.at(-1)).toEqual({
      type: "ignis.speaking.ended",
      payload: { reason: "practice", interrupted: true },
    });
    await Bun.sleep(100);
    expect(t.frames.length).toBe(sent);
    expect(t.types()).toEqual(["ignis.speaking", "ignis.speaking.ended"]);
    expect(loop.history).toEqual([
      { role: "ignis", text: t.spoken()[0]?.text ?? "", interrupted: true },
    ]);
  });

  it("answers all the same after an interrupt that came before anything was heard", async () => {
    const slow = new ScriptedModel([
      { text: "We shipped it late", practice: { answer: REPLY, delay_ms: 100 } },
    ]);
    const t = setUp({ model: slow, finalWaitMs: 20 });
    loop.final("We shipped it late", "seg-1", true);
    loop.interrupt();
    await eventually(() => expect(loop.history.at(-1)).toEqual({ role: "ignis", text: REPLY }));
    expect(t.logs.join("")).toContain('"outcome":"folded"');
    expect(slow.calls.length).toBe(2);
  });

  it("synthesises at most two clauses beyond the one being spoken", async () => {
    const asked: string[] = [];
    const tts = new FakeTts(quiet);
    const t = setUp({
      frameMs: 20,
      model: new ScriptedModel([
        { text: "practice:opening", practice: { answer: "One. Two. Three. Four. Five." } },
      ]),
      tts: {
        speak: (text, language, voice, signal) => {
          asked.push(text);
          return tts.speak(text, language, voice, signal);
        },
      },
    });
    loop.start();
    await eventually(() => expect(t.frames.length).toBeGreaterThan(0));
    expect(asked).toEqual(["One.", "Two.", "Three."]);
    await eventually(() => expect(t.spoken().length).toBe(2));
    expect(asked).toEqual(["One.", "Two.", "Three.", "Four."]);
    loop.interrupt();
    await Bun.sleep(50);
    expect(asked.length).toBe(4);
  });

  it("drops a sentence that is Ignis coming back", async () => {
    const t = setUp({ frameMs: 20 });
    loop.start();
    await eventually(() => expect(t.frames.length).toBeGreaterThan(0));
    loop.final(t.spoken()[0]?.text ?? "", "seg-echo", true);
    expect(loop.history.some((line) => line.role === "learner")).toBe(false);
    expect(t.logs.join("")).toContain('"stage":"echo"');
  });

  it("folds a sentence into the next while nothing was said yet", async () => {
    const slow = new ScriptedModel([
      { text: "First part", practice: { answer: "No.", delay_ms: 200 } },
      { text: "and the second", practice: { answer: "I see both parts now." } },
    ]);
    const t = setUp({ model: slow });
    loop.final("First part", "seg-1", true);
    loop.final("and the second", "seg-2", true);
    await eventually(() => expect(t.types().length).toBe(2));
    await Bun.sleep(250);
    expect(t.spoken().map((s) => s.text)).toEqual(["I see both parts now."]);
    expect(loop.history.map((line) => line.text)).toEqual([
      "First part",
      "and the second",
      "I see both parts now.",
    ]);
  });

  it("gives the feedback in the person's own language, and nothing after it", async () => {
    const asked: string[] = [];
    const tts = new FakeTts(quiet);
    const t = setUp({
      tts: {
        speak: (text, language, voice, signal) => {
          asked.push(language);
          return tts.speak(text, language, voice, signal);
        },
      },
    });
    loop.giveFeedback();
    await eventually(() => expect(t.types().length).toBe(4));
    expect(asked).toEqual(["pt-BR", "pt-BR"]);
    expect(t.events[0]?.payload).toMatchObject({ language: "pt-BR", reason: "practice" });
    loop.final("We shipped it late", "seg-9", true);
    await Bun.sleep(30);
    expect(t.types().length).toBe(4);
  });

  it("waits for the end of the turn when there is a detector", async () => {
    let events!: TurnEvents;
    const t = setUp({
      detector: (handlers) => {
        events = handlers;
        return { speaking: false, push: () => {}, close: () => {} };
      },
    });
    events.speechStarted();
    loop.final("We shipped it late", "seg-1");
    await Bun.sleep(30);
    expect(t.types()).toEqual([]);
    events.turnEnded(performance.now() - 200, 80);
    await eventually(() => expect(t.spoken().length).toBeGreaterThan(0));
  });

  it("says that the model or the synthesis failed", async () => {
    const t = setUp({
      tts: {
        // biome-ignore lint/correctness/useYield: it fails before any audio.
        async *speak() {
          throw new Error("down");
        },
      },
    });
    loop.start();
    await eventually(() => expect(t.types()).toEqual(["error"]));
    expect(t.events[0]?.payload).toMatchObject({ code: "tts_unavailable" });
  });
});
