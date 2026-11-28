// The fast path through a real socket: dev "say" in, cards out, with a scripted judge.
import { afterEach, describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { loadGatewayConfig } from "../src/config.ts";
import { devLanguage } from "../src/gateway/devlanguage.ts";
import { FastPath } from "../src/gateway/fastpath.ts";
import { sessionPack } from "../src/gateway/participants.ts";
import { DEFAULT_SETTINGS } from "../src/intelligence/index.ts";
import { type ScriptEntry, ScriptedModel } from "../src/models/scripted.ts";
import {
  ANA,
  BEN,
  Client,
  eventually,
  type Gateway,
  KEY,
  STOP,
  startGateway,
  token,
} from "./helpers.ts";

const SWITCH = "I need to adiar my meeting tomorrow.";
const SWITCHED = "I need to postpone my meeting tomorrow.";
const AROUND = "The paper they give you when you pay.";
const RESTART = "We should... we need to... make it later.";

const PERSON = {
  user_id: ANA,
  display_name: ANA,
  native_language: "pt-BR",
  learning_language: "en",
} as const;

type Judge = NonNullable<ScriptEntry["judge"]>;

const judged = (expression: string, delay_ms = 0, late = false): Judge => ({
  answer: {
    intervene: true,
    signal: "talks_around",
    owner: "speaker",
    expression,
    meaning: "recibo",
    language: "en",
    confidence: 0.95,
  },
  delay_ms,
  late,
});

let gateway: Gateway;
afterEach(async () => {
  await gateway.close();
});

async function start(script: ScriptEntry[] = [], decision = {}) {
  const model = new ScriptedModel(script);
  gateway = await startGateway("dev", undefined, {
    model,
    decision: { ...DEFAULT_SETTINGS, ...decision },
  });
  return model;
}

async function join(user = ANA) {
  const auth = token(user);
  const session = await gateway.createSession(auth);
  const client = await Client.open(session.stream_url, auth);
  await client.start();
  const say = async (text: string, source: "mic" | "system" = "mic") => {
    const response = await gateway.post(
      `/v1/dev/sessions/${session.session_id}/say`,
      auth,
      JSON.stringify({ text, speaker_user_id: user, source }),
    );
    expect(response.status).toBe(204);
    await client.next("transcript.line");
  };
  const of = (type: string) => client.events.filter((event) => event.type === type);
  const payloads = (type: string) => of(type).map((event) => event.payload);
  return { session, client, say, of, payloads };
}

const logged = () => gateway.logs.map((line) => JSON.parse(line) as Record<string, unknown>);
const lateDrops = () => logged().filter((entry) => entry.event === "late_drop");

describe("fast path", () => {
  it("shows a gate card, then the suggestion, then clears the card", async () => {
    const model = await start([{ text: SWITCH, suggest: { answer: SWITCHED } }], {
      card_ttl_ms: 150,
    });
    const ana = await join();
    await ana.say(SWITCH);
    const card = await ana.client.next("card.shown");
    expect(card.payload).toMatchObject({
      kind: "word_hint",
      signal: "code_switch",
      expression: "postpone",
      targets: [ANA],
      tier: 1,
    });
    const suggestion = await ana.client.next("suggestion.shown");
    expect(suggestion.payload).toMatchObject({
      for_intervention_id: card.payload.intervention_id,
      text: SWITCHED,
      language: "en",
    });
    expect(suggestion.seq).toBeGreaterThan(card.seq);
    const cleared = await ana.client.next("card.cleared");
    expect(cleared.payload).toEqual({ intervention_id: card.payload.intervention_id });
    // A gate card needs no judge.
    expect(model.calls.map((call) => call.task)).toEqual(["suggest"]);
    for (const stage of ["gate", "delivery", "suggest"])
      expect(logged().some((e) => e.stage === stage && String(e.segment_id))).toBe(true);
  });

  it("does not show a suggestion the rules drop", async () => {
    await start([{ text: SWITCH, suggest: { answer: SWITCH } }]);
    const ana = await join();
    await ana.say(SWITCH);
    await ana.client.next("card.shown");
    await eventually(() => expect(logged().some((e) => e.stage === "suggest")).toBe(true));
    expect(ana.of("suggestion.shown")).toEqual([]);
  });

  it("shows a judged card, with what is left of the deadline", async () => {
    const model = await start([{ text: AROUND, judge: judged("receipt") }]);
    const ana = await join();
    await ana.say(AROUND);
    const card = await ana.client.next("card.shown");
    expect(card.payload).toMatchObject({ expression: "receipt", tier: 2 });
    const [call] = model.calls;
    expect(call?.task).toBe("judge");
    if (call?.task !== "judge") return;
    expect(call.deadlineMs).toBeLessThanOrEqual(DEFAULT_SETTINGS.hint_deadline_ms);
    expect(call.request.sentence.text).toBe(AROUND);
    expect(logged().some((e) => e.stage === "judge" && e.segment_id)).toBe(true);
  });

  it("never delays a gate card for a slow judge, whose card is dropped late", async () => {
    const asks = "Sorry, what do you mean?";
    // The slow answer comes after its deadline all the same, so that decide() sees it.
    const slow = judged("budget", 700, true);
    slow.answer.signal = "not_understood";
    await start([{ text: asks, judge: slow }], { hint_deadline_ms: 300 });
    const ana = await join();
    await ana.say("We need to make the money thing of the project go lower.");
    // On the other source, so that the call is not made stale.
    await ana.say(asks, "system");
    const began = performance.now();
    await ana.say(SWITCH);
    const card = await ana.client.next("card.shown");
    expect(performance.now() - began).toBeLessThan(250);
    expect(card.payload).toMatchObject({ expression: "postpone", tier: 1 });
    await eventually(() => expect(lateDrops()).toHaveLength(1));
    expect(ana.of("card.shown")).toHaveLength(1);
  });

  it("logs late_drop when the model gives up at the deadline", async () => {
    await start([{ text: AROUND, judge: judged("receipt", 900) }], { hint_deadline_ms: 100 });
    const ana = await join();
    await ana.say(AROUND);
    await eventually(() => expect(lateDrops()).toHaveLength(1));
    expect(lateDrops()[0]).toMatchObject({ stage: "judge" });
    expect(lateDrops()[0]?.segment_id).toBeString();
    expect(ana.of("card.shown")).toEqual([]);
  });

  it("cancels a stale call and folds its text into the next", async () => {
    const both = `${AROUND} ${RESTART}`;
    const model = await start([
      { text: AROUND, judge: judged("stale", 300) },
      { text: both, judge: judged("postpone") },
    ]);
    const ana = await join();
    await ana.say(AROUND);
    await ana.say(RESTART);
    const card = await ana.client.next("card.shown");
    expect(card.payload.expression).toBe("postpone");
    const sentences = model.calls.flatMap((call) => (call.task === "judge" ? [call.request] : []));
    expect(sentences.map((request) => request.sentence.text)).toEqual([AROUND, both]);
    // What is folded in is not also context.
    expect(sentences[1]?.previous).toEqual([]);
    await eventually(() =>
      expect(logged().some((e) => e.stage === "judge" && e.outcome === "stale")).toBe(true),
    );
    expect(ana.of("card.shown")).toHaveLength(1);
  });

  it("takes a not-understood from system audio to the learner who spoke before", async () => {
    const before = "We need to make the money thing of the project go lower.";
    const asks = "Sorry, what do you mean?";
    const answer = judged("budget");
    answer.answer.signal = "not_understood";
    const model = await start([{ text: asks, judge: answer, suggest: { answer: SWITCHED } }]);
    const ana = await join();
    await ana.say(before);
    await ana.say(asks, "system");
    const card = await ana.client.next("card.shown");
    expect(card.payload).toMatchObject({ signal: "not_understood", targets: [ANA] });
    // Another person's words are not put right.
    expect(model.calls.filter((call) => call.task === "suggest")).toEqual([]);
  });

  it("gives the judge only sentences a card could belong to", async () => {
    const model = await start();
    const ana = await join();
    // Other people stumbling, with no learner heard before them, and the user's own language.
    await ana.say(AROUND, "system");
    await ana.say(RESTART, "system");
    await ana.say("Sorry, what do you mean?", "system");
    await ana.say("Pronto, já voltei.");
    expect(model.calls).toEqual([]);
  });

  it.each([
    ["a code switch", SWITCH],
    ["a false friend", "I pretend to travel in July."],
    ["a question to Ignis", "Ignis, what's the word for fila?"],
    ["a question to anyone", "How do you say guarda-chuva?"],
    ["a trailing off", "It's raining and I forgot my... um..."],
    ["a circumlocution", AROUND],
    ["a restart", RESTART],
  ])("takes %s in system audio as nobody's word", async (_name, text) => {
    // A model that would answer, were it asked.
    const model = await start([{ text, judge: judged("receipt"), suggest: { answer: SWITCHED } }]);
    const ana = await join();
    // The learner has just spoken, so that only the source keeps this from being judged.
    await ana.say("Good morning, we can begin.");
    const calls = model.calls.length;
    await ana.say(text, "system");
    await ana.client.settled();
    expect(model.calls).toHaveLength(calls);
    expect(ana.of("card.shown")).toEqual([]);
    expect(logged().filter((e) => e.event === "intervention")).toEqual([]);
  });

  it("judges a not-understood in system audio even when it also trails off", async () => {
    const asks = "Um, what do you mean...";
    const answer = judged("budget");
    answer.answer.signal = "not_understood";
    await start([{ text: asks, judge: answer }]);
    const ana = await join();
    await ana.say("We need to make the money thing of the project go lower.");
    await ana.say(asks, "system");
    const card = await ana.client.next("card.shown");
    expect(card.payload).toMatchObject({ signal: "not_understood", expression: "budget" });
  });

  it("shows nothing for system audio when the judge names another signal", async () => {
    const asks = "Sorry, what do you mean?";
    const model = await start([{ text: asks, judge: judged("receipt") }]);
    const ana = await join();
    await ana.say("We need to make the money thing of the project go lower.");
    const calls = model.calls.length;
    await ana.say(asks, "system");
    await eventually(() =>
      expect(logged().some((e) => e.stage === "judge" && e.source === "system")).toBe(true),
    );
    expect(model.calls).toHaveLength(calls + 1);
    expect(ana.of("card.shown")).toEqual([]);
  });

  it("does not fold later system audio into a not-understood call", async () => {
    const asks = "Sorry, what do you mean?";
    const answer = judged("budget", 200);
    answer.answer.signal = "not_understood";
    const model = await start([{ text: asks, judge: answer }]);
    const ana = await join();
    await ana.say("We need to make the money thing of the project go lower.");
    const calls = model.calls.length;
    await ana.say(asks, "system");
    await ana.say(AROUND, "system");
    const card = await ana.client.next("card.shown");
    expect(card.payload).toMatchObject({ expression: "budget" });
    const sent = model.calls
      .slice(calls)
      .flatMap((call) => (call.task === "judge" ? [call.request.sentence.text] : []));
    expect(sent).toEqual([asks]);
  });

  it("forgets the learner once the talk has left the judge's window", async () => {
    const model = await start();
    const ana = await join();
    await ana.say("We need to make the money thing of the project go lower.");
    const calls = model.calls.length;
    for (let i = 0; i < 6; i++) await ana.say("Good morning.", "system");
    await ana.say("Sorry, what do you mean?", "system");
    expect(model.calls).toHaveLength(calls);
  });

  it("sends nothing to a second user", async () => {
    await start([{ text: SWITCH, suggest: { answer: SWITCHED } }], { card_ttl_ms: 100 });
    const ana = await join(ANA);
    const ben = await join(BEN);
    await ana.say(SWITCH);
    await ana.client.next("card.shown");
    await ana.client.next("suggestion.shown");
    await ana.client.next("card.cleared");
    await ben.client.settled();
    expect(ben.client.events.map((event) => event.type)).toEqual(["session.state"]);
  });

  it("clears the cards at stop and forgets a call in flight", async () => {
    await start([{ text: AROUND, judge: judged("receipt", 100) }]);
    const ana = await join();
    await ana.say(SWITCH);
    await ana.client.next("card.shown");
    await ana.say(AROUND, "system");
    await ana.say(AROUND);
    ana.client.send(STOP);
    await ana.client.next("card.cleared");
    await Bun.sleep(150);
    expect(ana.of("card.shown")).toHaveLength(1);
  });

  it("logs feedback as ids and a verdict only, and no id a client made up", async () => {
    await start([{ text: SWITCH, suggest: { answer: SWITCHED } }]);
    const ana = await join();
    await ana.say(SWITCH);
    const card = await ana.client.next("card.shown");
    await ana.client.next("suggestion.shown");
    const { intervention_id } = card.payload;
    ana.client.send({ type: "card.feedback", intervention_id, verdict: "wrong" });
    ana.client.send({ type: "card.feedback", intervention_id: "int_zqxmade", verdict: "helpful" });
    await ana.client.settled();
    const feedback = logged().filter((entry) => entry.event === "card_feedback");
    expect(feedback.map(({ at, session_id, event, ...rest }) => rest)).toEqual([
      { intervention_id, verdict: "wrong" },
      { outcome: "unknown_intervention" },
    ]);
    const all = gateway.logs.join("");
    for (const said of ["adiar", "postpone", "meeting", "zqxmade"]) expect(all).not.toContain(said);
  });
});

describe("partials", () => {
  it("fire the gate card before the final, once, with the suggestion after the final", async () => {
    gateway = await startGateway();
    const model = new ScriptedModel([{ text: SWITCH, suggest: { answer: SWITCHED } }]);
    const events: string[] = [];
    const path = new FastPath({
      sessionId: "ses_1",
      userId: ANA,
      profile: "team",
      pack: sessionPack("cmp_dev", "ses_1", PERSON),
      model,
      settings: DEFAULT_SETTINGS,
      log: () => {},
      emit: (event) => events.push(event.type),
      shown: new Set(),
    });
    const hear = (text: string, final: boolean) =>
      path.hear({
        line: {
          segment_id: "seg_1",
          speaker: { user_id: ANA, label: ANA },
          text,
          language: "en",
          at: new Date().toISOString(),
          final,
        },
        source: "mic",
        words: [],
        ago: () => undefined,
      });
    hear("I need to adiar my", false);
    expect(events).toEqual(["card.shown"]);
    expect(model.calls).toEqual([]);
    hear("I need to adiar my meeting", false);
    hear(SWITCH, true);
    hear(SWITCH, true);
    await eventually(() => expect(events).toEqual(["card.shown", "suggestion.shown"]));
    expect(model.calls.map((call) => call.task)).toEqual(["suggest"]);
    path.close();
    expect(events.at(-1)).toBe("card.cleared");
  });

  it("fires a switched word at the end of a partial once speech pauses, without duplicating on final", async () => {
    gateway = await startGateway();
    const model = new ScriptedModel([]);
    const shown: unknown[] = [];
    const path = new FastPath({
      sessionId: "ses_1",
      userId: ANA,
      profile: "team",
      pack: sessionPack("cmp_dev", "ses_1", PERSON),
      model,
      settings: { ...DEFAULT_SETTINGS, card_ttl_ms: 500 },
      log: () => {},
      emit: (event) => {
        if (event.type === "card.shown") shown.push(event.payload);
      },
      shown: new Set(),
      settleMs: 30,
    });
    const send = (text: string, final: boolean) =>
      path.hear({
        line: {
          segment_id: "seg_end",
          speaker: { user_id: ANA, label: ANA },
          text,
          language: "en",
          at: new Date().toISOString(),
          final,
        },
        source: "mic",
        words: [],
        ago: () => 0,
      });
    send("Can you send me the planilha", false);
    expect(shown).toHaveLength(0);
    await eventually(() => expect(shown).toHaveLength(1));
    expect(shown[0]).toMatchObject({
      signal: "code_switch",
      expression: "spreadsheet",
      said: "planilha",
      tier: 1,
    });
    // Final arrives later: must not show a second card.
    send("Can you send me the planilha?", true);
    await Bun.sleep(40);
    expect(shown).toHaveLength(1);
    path.close();
  });
});

describe("system audio partials", () => {
  it("fire no gate card, on the partial or the final", async () => {
    gateway = await startGateway();
    const model = new ScriptedModel([{ text: SWITCH, suggest: { answer: SWITCHED } }]);
    const events: string[] = [];
    const path = new FastPath({
      sessionId: "ses_1",
      userId: ANA,
      profile: "team",
      pack: sessionPack("cmp_dev", "ses_1", PERSON),
      model,
      settings: DEFAULT_SETTINGS,
      log: () => {},
      emit: (event) => events.push(event.type),
      shown: new Set(),
    });
    for (const [text, final] of [
      ["I need to adiar my", false],
      [SWITCH, true],
    ] as const)
      path.hear({
        line: {
          segment_id: "seg_1",
          speaker: { user_id: null, label: "Other speaker 1" },
          text,
          language: "en",
          at: new Date().toISOString(),
          final,
        },
        source: "system",
        words: [],
        ago: () => undefined,
      });
    await Bun.sleep(20);
    expect(events).toEqual([]);
    expect(model.calls).toEqual([]);
    path.close();
  });
});

describe("the dev say path's language", () => {
  it("is the labelled one for every sentence of the ordinary talk", async () => {
    gateway = await startGateway();
    const file = new URL("../../../bench/fixtures/ordinary-talk.jsonl", import.meta.url);
    const rows = readFileSync(file, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as { n: number; text: string; language: string });
    const wrong = rows.filter((row) => devLanguage(row.text) !== row.language);
    expect(wrong.map((row) => row.n)).toEqual([]);
  });

  it("reaches the transcript line", async () => {
    await start();
    const ana = await join();
    await ana.say("Pronto, já voltei.");
    expect(ana.payloads("transcript.line")).toMatchObject([{ language: "pt-BR" }]);
  });
});

describe("deadline configuration", () => {
  const env = {
    IGNIS_ENV: "dev",
    DATABASE_URL: "postgresql://x",
    REDIS_URL: "redis://x",
    SESSION_SIGNING_KEY: KEY,
  };
  it("defaults to the limits of 7.2 and only tightens them", async () => {
    gateway = await startGateway();
    expect(loadGatewayConfig(env).decision).toEqual({
      hint_deadline_ms: 2000,
      listener_deadline_ms: 3000,
      card_ttl_ms: 8000,
      listener_min_gap_ms: 8000,
    });
    expect(loadGatewayConfig({ ...env, IGNIS_HINT_DEADLINE_MS: "1500" }).decision).toMatchObject({
      hint_deadline_ms: 1500,
    });
    expect(loadGatewayConfig({ ...env, IGNIS_LISTENER_MIN_GAP_MS: "5000" }).decision).toMatchObject(
      { listener_min_gap_ms: 5000 },
    );
    for (const [name, value] of [
      ["IGNIS_HINT_DEADLINE_MS", "2001"],
      ["IGNIS_LISTENER_DEADLINE_MS", "3001"],
      ["IGNIS_CARD_TTL_MS", "x"],
      ["IGNIS_LISTENER_MIN_GAP_MS", "0"],
    ] as const)
      expect(() => loadGatewayConfig({ ...env, [name]: value })).toThrow(name);
  });
});
