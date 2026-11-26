// The room device's voice (AGENTS.md 6.2, 7.8, 7.9, 7.11) with the scripted model and the fake
// speech synthesis, no database.
import { describe, expect, it } from "bun:test";
import { type Profile, type ServerEvent, validateServerEvent } from "@ignis/contracts";
import type { Heard } from "../src/gateway/fastpath.ts";
import { roomPack } from "../src/gateway/participants.ts";
import { RoomVoice } from "../src/gateway/roomvoice.ts";
import { INTERPRETER_DATA } from "../src/intelligence/index.ts";
import { ScriptedModel } from "../src/models/scripted.ts";
import { AskedWordAudio } from "../src/tts/cache.ts";
import { FakeTts } from "../src/tts/fake.ts";
import { eventually } from "./helpers.ts";

const PT = "Nós vamos enviar o relatório amanhã";
const EN = "We will send the report tomorrow";
const LATE = "Eu preciso de mais tempo";

let segment = 0;
const sentence = (text: string, final = true): Heard => ({
  line: {
    segment_id: `seg_${++segment}`,
    speaker: { user_id: null, label: "Other speaker 1" },
    text,
    language: "pt-BR",
    at: new Date().toISOString(),
    final,
  },
  source: "room",
  words: [],
  ago: () => undefined,
});

function voice(options: { profile?: Profile; allowed?: boolean; people?: string[] } = {}) {
  const events: Pick<ServerEvent, "type" | "payload">[] = [];
  const logs: string[] = [];
  const requested: string[] = [];
  const frames = { count: 0 };
  const stops = { count: 0 };
  const model = new ScriptedModel([
    { text: PT, translate: { answer: "We are going to send the report tomorrow", delay_ms: 30 } },
    { text: EN, translate: { answer: "Vamos enviar o relatório amanhã" } },
    { text: LATE, translate: { answer: "I need more time", delay_ms: 100 } },
  ]);
  const speech = new AskedWordAudio(new FakeTts(() => {}), { en: "fake", "pt-BR": "fake" });
  const room = new RoomVoice({
    sessionId: "ses",
    profile: options.profile ?? "team",
    interpreterAllowed: options.allowed ?? false,
    pack: roomPack("cmp", "ses"),
    participantNames: () => options.people ?? [],
    model,
    speech,
    emit: (event) => {
      const envelope = { v: "1.0", event_id: "evt", seq: 1, session_id: "ses" };
      expect(validateServerEvent({ ...envelope, at: new Date().toISOString(), ...event })).toBe(
        true,
      );
      events.push(event);
    },
    frame: () => frames.count++,
    toRequester: (user_id) => requested.push(user_id),
    stopRoom: () => stops.count++,
    log: (event, fields) => logs.push(`${event} ${JSON.stringify(fields)}`),
  });
  const of = <T extends ServerEvent["type"]>(type: T) =>
    events
      .filter((e) => e.type === type)
      .map((e) => e.payload as Extract<ServerEvent, { type: T }>["payload"]);
  const say = (text: string) => room.hear(sentence(text));
  return { room, model, logs, requested, frames, stops, of, say };
}

describe("a room's voice", () => {
  it("is off at the start, confirms in one line when on, and translates in order", async () => {
    const v = voice();
    expect(v.room.on).toBe(false);
    v.say(PT);
    expect(v.model.calls).toHaveLength(0);

    expect(v.say("Ignis, translate for us")).toMatchObject({ command: true });
    expect(v.room.on).toBe(true);
    await eventually(() => expect(v.of("ignis.speaking")).toHaveLength(1));
    expect(v.of("ignis.speaking")[0]).toEqual({
      text: INTERPRETER_DATA.en?.confirmation as string,
      language: "en",
      reason: "interpreter",
    });
    v.room.interrupt();

    // The first answer is slower than the second: the order is the room's.
    v.say(PT);
    v.say(EN);
    await eventually(() => expect(v.of("translation")).toHaveLength(2));
    expect(v.of("translation").map((t) => [t.language, t.spoken])).toEqual([
      ["en", true],
      ["pt-BR", true],
    ]);
    expect(v.frames.count).toBeGreaterThan(0);

    // A sentence with the name is for Ignis, and a partial is not translated.
    v.say("Ignis, what a day");
    v.room.hear(sentence(PT, false));
    expect(v.model.calls).toHaveLength(2);

    expect(v.say("Ignis, pode parar")).toMatchObject({ command: true });
    expect(v.room.on).toBe(false);
    v.say(PT);
    expect(v.model.calls).toHaveLength(2);
    v.room.close();
  });

  it("sends translations to whoever asked, whoever spoke", async () => {
    const v = voice();
    v.room.hear(sentence("Ignis, translate for us"), "ana");
    v.room.hear(sentence(EN), "bia");
    v.say(PT);
    await eventually(() => expect(v.of("translation")).toHaveLength(2));
    expect(v.requested).toEqual(["ana", "ana"]);
    // Asked again by nobody known, it stays hers; after a stop it is forgotten.
    v.say("Ignis, translate for us");
    v.say("Ignis, stop");
    v.say("Ignis, translate for us");
    v.say(EN);
    await eventually(() => expect(v.of("translation")).toHaveLength(3));
    expect(v.requested).toHaveLength(2);
    v.room.close();
  });

  it("drops what is still being translated when told to stop", async () => {
    const v = voice();
    v.say("Ignis, traduz pra gente");
    v.say(LATE);
    v.say("Ignis, stop");
    await Bun.sleep(200);
    expect(v.of("translation")).toHaveLength(0);
    v.room.close();
  });

  it("knows its own voice, and still obeys a stop said over it", async () => {
    const v = voice();
    v.say("Ignis, translate for us");
    await eventually(() => expect(v.of("ignis.speaking")).toHaveLength(1));
    const confirmation = INTERPRETER_DATA.en?.confirmation as string;
    expect(v.room.isEcho(sentence(confirmation))).toBe(true);
    expect(v.room.isEcho(sentence("I'm Ignis, an AI. I'll translate for", false))).toBe(true);
    expect(v.room.isEcho(sentence("To end it, say Ignis stop"))).toBe(true);
    expect(v.room.isEcho(sentence("Ignis, stop."))).toBe(false);
    expect(v.room.isEcho(sentence("Ignis, pode parar"))).toBe(false);
    v.room.interrupt();

    v.say(PT);
    await eventually(() => expect(v.of("translation")).toHaveLength(1));
    const translated = v.of("translation")[0]?.text as string;
    await eventually(() => expect(v.of("ignis.speaking")).toHaveLength(2));
    expect(v.room.isEcho(sentence(translated))).toBe(true);
    // One word heard wrong is still the echo.
    expect(v.room.isEcho(sentence("We are going to send the reports tomorrow"))).toBe(true);
    expect(v.room.isEcho(sentence("Can we talk about the budget instead"))).toBe(false);
    v.room.close();
  });

  it("speaks asked words and greets in the Team profile only", async () => {
    const team = voice();
    team.room.greet();
    team.room.askedWord("umbrella", "en");
    await eventually(() =>
      expect(team.of("ignis.speaking.ended").map((e) => e.reason)).toEqual([
        "greeting",
        "greeting",
        "asked_word",
      ]),
    );
    expect(team.of("ignis.speaking")[0]?.text).toContain("AI");
    expect(team.of("ignis.speaking")[2]?.text).toBe("umbrella. umbrella.");

    const boardroom = voice({ profile: "boardroom" });
    boardroom.room.greet();
    boardroom.room.askedWord("umbrella", "en");
    boardroom.say("Ignis, translate for us");
    await Bun.sleep(100);
    expect(boardroom.room.on).toBe(false);
    expect(boardroom.frames.count).toBe(0);
    expect(boardroom.logs.join()).toContain("interpreter_refused");

    const allowed = voice({ profile: "boardroom", allowed: true });
    allowed.say("Ignis, translate for us");
    expect(allowed.room.on).toBe(true);
    await eventually(() => expect(allowed.of("ignis.speaking")).toHaveLength(1));
    for (const v of [team, boardroom, allowed]) v.room.close();
  });

  it("marks an unrecognised sentence only for its owner, and counts the rest", () => {
    const v = voice();
    const owner = "ana";
    expect(v.room.hear(sentence("Ignis, me ajuda?"), owner).unrecognised).toBe(true);
    expect(v.logs).toHaveLength(0);
    expect(v.room.hear(sentence("Ignis, como se diz fila?"), owner).unrecognised).toBe(false);
    expect(v.room.hear(sentence("Ignis, can you translate fila?"), owner).unrecognised).toBe(false);
    v.say("Ignis, do the thing with the budget");
    expect(v.logs).toEqual(['ignis_unrecognised {"session_id":"ses","count":1}']);
    v.room.close();
  });

  it("ends the room on a spoken stop only while the interpreter is off (F1, 7.9)", () => {
    const variants = [
      "Ignis, stop",
      "Stop, Ignis",
      "Ignis, pode parar",
      "Ignis, para",
      "Ignis, chega",
    ];
    for (const text of variants) {
      const v = voice();
      expect(v.say(text)).toMatchObject({ command: true });
      expect([text, v.stops.count]).toEqual([text, 1]);
      v.room.close();
    }

    const v = voice();
    v.say("Ignis, quando chega o relatório?");
    v.room.hear(sentence("Ignis, stop", false));
    v.say("Ignis, translate for us");
    v.say("Ignis, stop");
    expect(v.room.on).toBe(false);
    expect(v.stops.count).toBe(0);
    v.say("Ignis, stop");
    expect(v.stops.count).toBe(1);
    v.room.close();

    const refused = voice({ profile: "boardroom" });
    refused.say("Ignis, stop");
    expect(refused.stops.count).toBe(1);
    refused.room.close();
  });

  it("only turns the interpreter off, never the room, when translation is declined", () => {
    for (const text of [
      "Ignis, don't translate",
      "Ignis, stop translating",
      "Ignis, I'll speak myself",
      "Ignis, não precisa mais traduzir",
      "Ignis, para de traduzir",
      "Ignis, eu mesmo falo",
    ]) {
      const v = voice();
      expect(v.say(text)).toMatchObject({ command: true });
      expect([text, v.stops.count]).toEqual([text, 0]);
      v.say("Ignis, translate for us");
      v.say(text);
      expect([text, v.room.on, v.stops.count]).toEqual([text, false, 0]);
      v.room.close();
    }
  });

  it("does not end the room when the name said is a present person's", () => {
    const v = voice({ people: ["Inês Prado"] });
    v.say("Inês, para.");
    v.say("Ines, stop.");
    expect(v.stops.count).toBe(0);
    v.say("Ignis, para.");
    expect(v.stops.count).toBe(1);
    v.room.close();
  });

  it("does not end the room on the echo of its own way out", async () => {
    const v = voice();
    v.say("Ignis, translate for us");
    await eventually(() => expect(v.of("ignis.speaking")).toHaveLength(1));
    v.say("Ignis, stop");
    expect(v.room.on).toBe(false);
    // The tail of "...say: Ignis, stop." arrives with the interpreter already off.
    v.say("Ignis, stop.");
    v.say("Agnes, stop.");
    expect(v.stops.count).toBe(0);
    v.say("Ignis, pode parar");
    expect(v.stops.count).toBe(1);
    v.room.close();
  });
});
