// The limits of a practice (AGENTS.md 7.5, F11) on a clock that the test moves, which words count
// as recalled (7.4), and how a session ends. Fakes only.
import { afterEach, describe, expect, it } from "bun:test";
import type { ClientMessage } from "@ignis/contracts";
import { FakeAsr } from "../src/asr/fake.ts";
import { createLog } from "../src/log.ts";
import { ScriptedModel } from "../src/models/scripted.ts";
import type { PracticeRequest } from "../src/models/types.ts";
import { createPracticeLog } from "../src/practice/log.ts";
import {
  type Clock,
  FEEDBACK_AT_MS,
  HARD_STOP_MS,
  PracticeLoop,
  type PracticeLoopOptions,
} from "../src/practice/loop.ts";
import { MemoryPracticeSessions } from "../src/practice/registry.ts";
import { buildScene } from "../src/practice/scene.ts";
import { createPracticeServer } from "../src/practice/server.ts";
import { FakeTts } from "../src/tts/fake.ts";
import { ANA, Client, eventually, KEY, people, refused, startGateway, token } from "./helpers.ts";

const quiet = createLog(() => {});
const practiceQuiet = createPracticeLog(() => {});
const VOICES = { en: "fake", "pt-BR": "fake" };

const request = (session_id = "s1"): PracticeRequest => ({
  session_id,
  learning_language: "en",
  native_language: "pt-BR",
  ...buildScene({ learning_language: "en", cards: [], moments: [], mistakes: [], past: [] }),
  targets: [
    { expression: "postpone", meaning: "adiar" },
    { expression: "umbrella", meaning: "guarda-chuva" },
  ],
  history: [],
  phase: "scene",
  said_targets: [],
});

function fakeClock() {
  let now = 1000;
  const waiting = new Set<{ at: number; run: () => void }>();
  const clock: Clock = {
    now: () => now,
    after: (ms, run) => {
      const timer = { at: now + ms, run };
      waiting.add(timer);
      return () => waiting.delete(timer);
    },
  };
  const advance = (ms: number) => {
    now += ms;
    for (const timer of [...waiting].sort((a, b) => a.at - b.at))
      if (timer.at <= now && waiting.delete(timer)) timer.run();
  };
  return { clock, advance, waiting };
}

const model = () =>
  new ScriptedModel([
    { text: "practice:opening", practice: { answer: "Hello there." } },
    { text: "Tell me more", practice: { answer: "Did you bring an umbrella?" } },
    { text: "practice:feedback", practice: { answer: "Muito bem." } },
  ]);

describe("scene limits", () => {
  let loop: PracticeLoop;
  afterEach(() => loop.close());

  function setUp(extra: Partial<PracticeLoopOptions> = {}) {
    const time = fakeClock();
    const spoken: string[] = [];
    const interrupted: boolean[] = [];
    const ended: string[] = [];
    const scripted = model();
    loop = new PracticeLoop({
      request: request(),
      model: scripted,
      tts: new FakeTts(quiet),
      voices: VOICES,
      emit: (event) => {
        if (event.type === "ignis.speaking") spoken.push((event.payload as { text: string }).text);
        if (event.type === "ignis.speaking.ended")
          interrupted.push((event.payload as { interrupted: boolean }).interrupted);
      },
      audio: () => {},
      log: practiceQuiet,
      frameMs: 0,
      clock: time.clock,
      ended: (why) => ended.push(why),
      ...extra,
    });
    const phases = () =>
      scripted.calls.flatMap((c) => (c.task === "practice" ? [c.request.phase] : []));
    return { ...time, spoken, interrupted, ended, phases };
  }

  it("ends the scene with feedback from minute four, then the session", async () => {
    const t = setUp();
    loop.start();
    await eventually(() => expect(t.interrupted.length).toBe(1));
    t.advance(FEEDBACK_AT_MS - 1);
    await Bun.sleep(20);
    expect(t.spoken).toEqual(["Hello there."]);
    t.advance(1);
    await eventually(() => expect(t.ended).toEqual(["feedback"]));
    expect(t.spoken).toEqual(["Hello there.", "Muito bem."]);
    expect(t.phases()).toEqual(["scene", "feedback"]);
  });

  it("waits for a person who is talking before the feedback", async () => {
    const voice = { speaking: false, push: () => {}, close: () => {} };
    const t = setUp({ detector: () => voice });
    loop.start();
    await eventually(() => expect(t.interrupted.length).toBe(1));
    voice.speaking = true;
    t.advance(FEEDBACK_AT_MS);
    await Bun.sleep(30);
    expect(t.spoken).toEqual(["Hello there."]);
  });

  it("stops at seven minutes, cutting what is playing", async () => {
    // Real-time frames: the opening is still playing.
    const t = setUp({ frameMs: 20 });
    loop.start();
    await eventually(() => expect(t.spoken.length).toBe(1));
    // The feedback cannot start while a line plays, and the stop does not wait for it.
    t.advance(HARD_STOP_MS);
    expect(t.ended).toEqual(["time"]);
    expect(t.interrupted).toEqual([true]);
    loop.close();
    expect(t.waiting.size).toBe(0);
  });

  it("goes straight to the feedback on a reconnect after minute four", async () => {
    const t = setUp({ startedAt: 1000 - FEEDBACK_AT_MS });
    loop.start();
    await eventually(() => expect(t.ended).toEqual(["feedback"]));
    expect(t.phases()).toEqual(["feedback"]);
  });

  it("never counts a target that Ignis said earlier, and logs that it did", async () => {
    const scene = request();
    const logs: string[] = [];
    const t = setUp({
      request: scene,
      log: createPracticeLog((line) => logs.push(line)),
      model: new ScriptedModel([
        { text: "Tell me more", practice: { answer: "Did you bring an umbrella?" } },
        { text: "My umbrella, we should postpone", practice: { answer: "Go on." } },
        { text: "And then", practice: { answer: "I see." } },
      ]),
    });
    const lastLine = () => loop.history.findLast((line) => line.role === "ignis")?.text;
    expect(loop.final("Tell me more", "a", true)).toEqual({ recalled: [] });
    await eventually(() => expect(t.interrupted.length).toBe(1));
    // Ignis just said "umbrella".
    expect(loop.final("My umbrella, we should postpone", "b", true)).toEqual({
      recalled: ["postpone"],
    });
    expect(scene.said_targets).toEqual(["postpone"]);
    // Nor later, after other lines of Ignis's.
    await eventually(() => expect(lastLine()).toBe("Go on."));
    await eventually(() => expect(t.interrupted.length).toBe(2));
    loop.final("And then", "x", true);
    await eventually(() => expect(lastLine()).toBe("I see."));
    expect(loop.final("Where is my umbrella now", "d", true)).toEqual({ recalled: [] });
    const leaks = logs.filter((line) => line.includes('"stage":"target_leak"'));
    expect(leaks.length).toBe(1);
    expect(leaks[0]).not.toContain("umbrella");
    // Nor is a sentence of another language.
    expect(loop.final("Eu vou postpone isso", "c", true, "pt-BR")).toEqual({ recalled: [] });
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

describe("how a practice ends", () => {
  async function stack(extra: { maxSessions?: number } = {}) {
    const time = fakeClock();
    const sessions = new MemoryPracticeSessions();
    const server = createPracticeServer({
      region: "sa-east-1",
      people,
      env: "dev",
      signingKey: KEY,
      sessions,
      asr: new FakeAsr(),
      model: model(),
      tts: new FakeTts(quiet),
      voices: VOICES,
      voiceModels: null,
      scene: async (_identity, session_id) => request(session_id),
      log: quiet,
      practiceLog: practiceQuiet,
      frameMs: 0,
      clock: time.clock,
      ...extra,
    });
    const url = `ws://127.0.0.1:${server.listen("127.0.0.1", 0)}`;
    const gateway = await startGateway("dev", undefined, { practice: { sessions, url } });
    const create = async (auth = token()) =>
      (await (await gateway.post("/v1/me/practice", auth, "{}")).json()) as {
        session_id: string;
        stream_url: string;
      };
    async function open() {
      const session = await create();
      const client = await Client.open(session.stream_url, token());
      client.send(PRACTICE_START);
      await client.next("session.state");
      return { ...session, client };
    }
    const stopped = async (client: Client) => {
      for (;;) if ((await client.next("session.state")).payload.status === "stopped") return;
    };
    const close = async () => {
      await gateway.close();
      await server.close();
    };
    return { ...time, sessions, gateway, create, open, stopped, close, user: ANA };
  }

  it("stops at the time limit, and a new session starts at once", async () => {
    const t = await stack();
    const first = await t.open();
    t.advance(HARD_STOP_MS);
    await t.stopped(first.client);
    expect(t.sessions.all.size).toBe(0);
    const second = await t.open();
    expect(second.session_id).not.toBe(first.session_id);
    await t.close();
  });

  it("says stopped even when the scene never started", async () => {
    const t = await stack();
    const { stream_url } = await t.create();
    const client = await Client.open(stream_url, token());
    client.send({ type: "session.stop", reason: "user" });
    await t.stopped(client);
    await t.close();
  });

  it("refuses a session beyond the task's cap with 503, but not a reconnect", async () => {
    const t = await stack({ maxSessions: 1 });
    const mine = await t.open();
    const bens = await t.create(token("usr_ben"));
    expect(await refused(bens.stream_url, token("usr_ben"))).toBe(503);
    const again = await Client.open(mine.stream_url, token());
    again.send(PRACTICE_START);
    await again.next("session.state");
    // A session that is over takes no place, though its socket stays open.
    again.send({ type: "session.stop", reason: "user" });
    await t.stopped(again);
    const next = await Client.open(bens.stream_url, token("usr_ben"));
    next.send(PRACTICE_START);
    await next.next("session.state");
    await t.close();
  });

  it("stops over HTTP, for its owner only", async () => {
    const t = await stack();
    const { session_id, client } = await t.open();
    const path = `/v1/sessions/${session_id}/stop`;
    expect((await t.gateway.post(path, token("usr_ben"))).status).toBe(403);
    expect((await t.gateway.post(path, token("usr_ana", "cmp_other"))).status).toBe(404);
    expect((await t.gateway.post(path, token())).status).toBe(204);
    await t.stopped(client);
    expect((await t.gateway.post(path, token())).status).toBe(404);
    await t.close();
  });

  it("keeps one live practice per person: a new one ends the old", async () => {
    const t = await stack();
    const mine = await t.open();
    const bens = await t.create(token("usr_ben"));
    const next = await t.create();
    await t.stopped(mine.client);
    expect([...t.sessions.all.keys()].sort()).toEqual([bens.session_id, next.session_id].sort());
    await t.close();
  });
});
