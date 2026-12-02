// Practice turn detection, backpressure, and worker thread voice models (AGENTS.md 7.11).
// The last block runs the real models in the worker thread and is skipped unless they were downloaded.
import { describe, expect, it } from "bun:test";
import { MEL_FRAMES, MELS, turnFeatures } from "../src/practice/features.ts";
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
import { eventually } from "./helpers.ts";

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
