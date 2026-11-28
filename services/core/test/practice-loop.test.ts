// The practice voice loop (AGENTS.md 7.11) with fakes: no vendor is called. The last block runs
// the real models in the worker thread and is skipped unless they were downloaded.
import { afterEach, describe, expect, it } from "bun:test";
import {
  type ClientMessage,
  decodeFrame,
  FRAME_SOURCE,
  type ServerEvent,
  validateSessionCreated,
} from "@ignis/contracts";
import { FakeAsr } from "../src/asr/fake.ts";
import { createLog } from "../src/log.ts";
import { type ScriptEntry, ScriptedModel } from "../src/models/scripted.ts";
import type { PracticeRequest } from "../src/models/types.ts";
import { Clauses } from "../src/practice/clauses.ts";
import { isEcho } from "../src/practice/echo.ts";
import { MEL_FRAMES, MELS, turnFeatures } from "../src/practice/features.ts";
import { createPracticeLog } from "../src/practice/log.ts";
import { PracticeLoop, type PracticeLoopOptions } from "../src/practice/loop.ts";
import { MemoryPracticeSessions } from "../src/practice/registry.ts";
import { buildScene } from "../src/practice/scene.ts";
import { createPracticeServer } from "../src/practice/server.ts";
import {
  ASK_AFTER_MS,
  MAX_BACKLOG,
  SmartTurnDetector,
  type TurnEvents,
} from "../src/practice/turn.ts";
import {
  boundedModels,
  DEFAULT_MODELS_DIR,
  MAX_SESSIONS,
  MAX_WAITING_CALLS,
  modelPaths,
  startWorkerModels,
  VAD_CONTEXT,
  VAD_STATE,
  VAD_WINDOW,
  VoiceBusyError,
  type VoiceModels,
} from "../src/practice/voice.ts";
import { AskedWordAudio } from "../src/tts/cache.ts";
import { FakeTts } from "../src/tts/fake.ts";
import {
  ANA,
  Client,
  eventually,
  KEY,
  people,
  refused,
  START,
  startGateway,
  token,
} from "./helpers.ts";

const VOICES = { en: "fake", "pt-BR": "fake" };
const quiet = createLog(() => {});

const request = (session_id = "s1"): PracticeRequest => ({
  session_id,
  learning_language: "en",
  native_language: "pt-BR",
  ...buildScene({ learning_language: "en", cards: [], moments: [], mistakes: [], past: [] }),
  history: [],
  phase: "scene",
  said_targets: [],
});

const OPENING = "Good morning to you, I have a question.";
const REPLY = "That sounds like a long afternoon. What happens next?";
const script: ScriptEntry[] = [
  { text: "practice:opening", practice: { answer: OPENING } },
  { text: "We shipped it late", practice: { answer: REPLY } },
  { text: "practice:feedback", practice: { answer: "Você explicou bem. Tente dizer postpone." } },
];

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

describe("Smart Turn features", () => {
  it("are 80 mel bins by 800 frames, within Whisper's range", () => {
    const tone = Float32Array.from({ length: 16_000 }, (_, i) => 0.5 * Math.sin(i / 3));
    const features = turnFeatures(tone);
    expect(features.length).toBe(MELS * MEL_FRAMES);
    let min = Number.POSITIVE_INFINITY;
    let max = Number.NEGATIVE_INFINITY;
    for (const value of features) {
      min = Math.min(min, value);
      max = Math.max(max, value);
    }
    expect(Number.isFinite(min)).toBe(true);
    // The floor is 8 decades under the peak, and everything is divided by 4.
    expect(max - min).toBeCloseTo(2, 4);
    // The turn is at the end: the start is padding at the floor.
    expect(features[0]).toBeCloseTo(min, 5);
  });
});

/** Speech is any window with a loud sample; Smart Turn answers what the test says. */
function fakeVoice(complete: () => number) {
  const asked: number[] = [];
  const models: VoiceModels = {
    async vad(input, state) {
      return { probability: input.subarray(VAD_CONTEXT).some((v) => v > 0.1) ? 1 : 0, state };
    },
    async turn(audio) {
      asked.push(audio.length);
      return complete();
    },
    async close() {},
  };
  return { models, asked };
}

const pcm = (ms: number, level: number) => {
  const out = new Int16Array(ms * 16).fill(level);
  return new Uint8Array(out.buffer);
};

describe("turn detector", () => {
  const events = () => {
    const seen: string[] = [];
    const handlers: TurnEvents = {
      speechStarted: () => seen.push("start"),
      turnEnded: (_at, askMs) => seen.push(askMs === null ? "end:silence" : "end:model"),
      failed: () => seen.push("failed"),
    };
    return { seen, handlers };
  };

  it("asks Smart Turn after a short silence", async () => {
    const { seen, handlers } = events();
    const voice = fakeVoice(() => 0.9);
    const detector = new SmartTurnDetector(voice.models, handlers);
    detector.push(pcm(320, 20_000));
    await detector.idle();
    detector.push(pcm(320, 0));
    await detector.idle();
    detector.close();
    expect(seen).toEqual(["start", "end:model"]);
    expect(voice.asked.length).toBe(1);
  });

  it("ends soon after audio stops arriving, and says when the speech ended", async () => {
    let ended: { speechEndAt: number; at: number } | undefined;
    const handlers: TurnEvents = {
      speechStarted: () => {},
      turnEnded: (speechEndAt) => {
        ended = { speechEndAt, at: performance.now() };
      },
      failed: () => {},
    };
    const detector = new SmartTurnDetector(fakeVoice(() => 0.9).models, handlers);
    const pushed = performance.now();
    detector.push(pcm(320, 20_000));
    await eventually(() => expect(ended).toBeDefined());
    detector.close();
    expect(Math.abs((ended?.speechEndAt ?? 0) - pushed)).toBeLessThan(30);
    expect((ended?.at ?? 0) - pushed).toBeLessThan(ASK_AFTER_MS + 200);
  });

  it("ends an unfinished turn after a long silence, also when audio stops arriving", async () => {
    const { seen, handlers } = events();
    const detector = new SmartTurnDetector(fakeVoice(() => 0.1).models, handlers, 10);
    detector.push(pcm(320, 20_000));
    // Nothing more is sent; the silence is made up in real time.
    await eventually(() => expect(seen).toEqual(["start", "end:silence"]), 6000);
    detector.close();
  }, 10_000);
});

describe("backpressure", () => {
  const events: TurnEvents = { speechStarted: () => {}, turnEnded: () => {}, failed: () => {} };

  it("caps practice tasks at 10 sessions and 20 waiting worker calls (D-113)", () => {
    expect(MAX_SESSIONS).toBe(10);
    expect(MAX_WAITING_CALLS).toBe(20);
  });

  it("looks at no more than 500 ms of a session's waiting audio", async () => {
    let windows = 0;
    const gate = Promise.withResolvers<void>();
    const detector = new SmartTurnDetector(
      {
        ...fakeVoice(() => 0).models,
        async vad(_input, state) {
          windows++;
          await gate.promise;
          return { probability: 0, state };
        },
      },
      events,
    );
    for (let i = 0; i < 20; i++) detector.push(pcm(100, 0));
    gate.resolve();
    await detector.idle();
    const most = Math.floor(MAX_BACKLOG / VAD_WINDOW);
    expect(windows).toBe(most);
    // Once looked at, there is room again.
    detector.push(pcm(320, 0));
    await detector.idle();
    detector.close();
    expect(windows).toBeGreaterThan(most);
  });

  it("refuses calls beyond the bound, and a detector skips them", async () => {
    const gate = Promise.withResolvers<number>();
    const models = boundedModels({ ...fakeVoice(() => 0).models, turn: () => gate.promise }, 1);
    const held = models.turn(new Float32Array(1));
    await expect(models.turn(new Float32Array(1))).rejects.toBeInstanceOf(VoiceBusyError);
    let failed = false;
    const detector = new SmartTurnDetector(models, {
      ...events,
      failed: () => {
        failed = true;
      },
    });
    detector.push(pcm(320, 20_000));
    await detector.idle();
    detector.close();
    expect([failed, detector.speaking]).toEqual([false, false]);
    gate.resolve(1);
    await held;
    expect(await models.turn(new Float32Array(1))).toBe(1);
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

const PRACTICE_START: ClientMessage = {
  type: "session.start",
  mode: "practice",
  profile: "team",
  meeting_hint: { calendar_event_id: null, join_code: null },
  sources: ["mic"],
  client: { kind: "desktop", version: "1.0.0", os: "linux" },
};

describe("practice service", () => {
  it("runs a session made by POST /v1/me/practice", async () => {
    const sessions = new MemoryPracticeSessions();
    const logs: string[] = [];
    const server = createPracticeServer({
      region: "sa-east-1",
      people,
      env: "dev",
      signingKey: KEY,
      sessions,
      asr: new FakeAsr(),
      model: new ScriptedModel(script),
      tts: new FakeTts(quiet),
      voices: VOICES,
      voiceModels: null,
      scene: async (_identity, session_id) => request(session_id),
      log: createLog((line) => logs.push(line)),
      practiceLog: createPracticeLog((line) => logs.push(line)),
      frameMs: 0,
    });
    const port = server.listen("127.0.0.1", 0);
    const url = `ws://127.0.0.1:${port}`;
    const gateway = await startGateway("dev", undefined, { practice: { sessions, url } });

    expect((await gateway.post("/v1/me/practice", null, "{}")).status).toBe(401);
    expect((await gateway.post("/v1/me/practice", token(), '{"a":1}')).status).toBe(422);
    const created = await (await gateway.post("/v1/me/practice", token(), "{}")).json();
    expect(validateSessionCreated(created)).toBe(true);
    const { session_id, stream_url } = created as { session_id: string; stream_url: string };
    expect(stream_url).toBe(`${url}/v1/practice/stream?session=${session_id}`);

    expect(await refused(stream_url, null)).toBe(401);
    expect(await refused(stream_url, token("usr_ben"))).toBe(403);
    expect(await refused(stream_url, token("usr_ana", "cmp_other"))).toBe(404);

    // A web page offers the token as a subprotocol (D-063).
    const web = new WebSocket(stream_url, ["ignis.v1", `ignis.token.${token()}`]);
    await new Promise((resolve, reject) => {
      web.onopen = resolve;
      web.onerror = reject;
    });
    expect(web.protocol).toBe("ignis.v1");
    web.close();
    expect(logs.join("")).not.toContain("ignis.token");

    const client = await Client.open(stream_url, token());
    client.send(START(["mic"]));
    expect((await client.next("error")).payload.code).toBe("invalid_message");
    client.send(PRACTICE_START);
    const state = await client.next("session.state");
    expect(state.payload).toMatchObject({ status: "active", mode: "practice", profile: "team" });
    await client.next("ignis.speaking");
    expect((await client.next("ignis.speaking.ended")).payload.interrupted).toBe(false);
    await client.next("ignis.speaking.ended");
    expect((await client.next("ignis.speaking")).payload.text).toBe("I have a question.");
    const down = decodeFrame(client.down[0] ?? new Uint8Array());
    expect(down.source).toBe(FRAME_SOURCE.down);

    const say = await fetch(`http://127.0.0.1:${port}/v1/dev/sessions/${session_id}/say`, {
      method: "POST",
      headers: { authorization: `Bearer ${token()}` },
      body: JSON.stringify({ text: "We shipped it late", speaker_user_id: ANA, source: "mic" }),
    });
    expect(say.status).toBe(204);
    expect((await client.next("ignis.speaking")).payload.text).toBe(
      "That sounds like a long afternoon.",
    );

    client.send({ type: "session.stop", reason: "user" });
    for (;;) if ((await client.next("session.state")).payload.status === "stopped") break;
    expect(sessions.all.size).toBe(0);
    expect(logs.join("")).not.toMatch(/shipped|release|afternoon/i);
    client.socket.close();
    await gateway.close();
    await server.close();
  });
});

describe("asked words on a meeting socket", () => {
  const speech = () => new AskedWordAudio(new FakeTts(quiet), VOICES);

  async function ask(
    options: Parameters<typeof startGateway>[2],
    profile = "team",
    kind = "desktop",
  ) {
    const gateway = await startGateway("dev", undefined, options);
    const { session_id, stream_url } = await gateway.createSession(token());
    const client = await Client.open(stream_url, token());
    client.send({
      ...START(["mic"]),
      profile,
      client: { kind, version: "1", os: "linux" },
    } as ClientMessage);
    await client.next("session.state");
    await gateway.post(
      `/v1/dev/sessions/${session_id}/say`,
      token(),
      JSON.stringify({
        text: "Ignis, what's the word for fila?",
        speaker_user_id: ANA,
        source: "mic",
      }),
    );
    await client.next("card.shown");
    return { gateway, client };
  }

  it("sends the audio after the card", async () => {
    const { gateway, client } = await ask({ speech: speech() });
    const speaking = await client.next("ignis.speaking");
    expect(speaking.payload).toEqual({
      text: "queue. queue.",
      language: "en",
      reason: "asked_word",
    });
    const ended = await client.next("ignis.speaking.ended");
    expect(ended.payload).toEqual({ reason: "asked_word", interrupted: false });
    expect(client.down.length).toBeGreaterThan(0);
    expect(decodeFrame(client.down[0] ?? new Uint8Array()).source).toBe(FRAME_SOURCE.down);
    await gateway.close();
  });

  it("says nothing in a boardroom room, nor without speech synthesis", async () => {
    for (const [options, profile, kind] of [
      [{ speech: speech() }, "boardroom", "room"],
      [{}, "team", "desktop"],
    ] as const) {
      const { gateway, client } = await ask(options, profile, kind);
      await Bun.sleep(100);
      expect(client.events.some((e) => e.type === "ignis.speaking")).toBe(false);
      expect(client.down.length).toBe(0);
      await gateway.close();
    }
  });
});

const downloaded = (() => {
  try {
    modelPaths(DEFAULT_MODELS_DIR);
    return true;
  } catch {
    return false;
  }
})();

describe.skipIf(!downloaded)("the real models in the worker thread", () => {
  it("answer both calls with a probability", async () => {
    const models = await startWorkerModels(DEFAULT_MODELS_DIR);
    const silent = await models.vad(
      new Float32Array(VAD_CONTEXT + VAD_WINDOW),
      new Float32Array(VAD_STATE),
    );
    expect(silent.probability).toBeLessThan(0.5);
    expect(silent.state.length).toBe(VAD_STATE);
    const eight = Float32Array.from({ length: 128_000 }, (_, i) => 0.3 * Math.sin(i / 5));
    await models.turn(eight);
    const started = performance.now();
    const turn = await models.turn(eight);
    console.log(
      `smart turn on 8 s, features included: ${Math.round(performance.now() - started)} ms`,
    );
    expect(turn).toBeGreaterThanOrEqual(0);
    expect(turn).toBeLessThanOrEqual(1);
    await models.close();
  }, 30_000);
});
