// Fast path partials, dev say language tagging, and deadline configuration.
import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { loadGatewayConfig } from "../src/config.ts";
import { devLanguage } from "../src/gateway/devlanguage.ts";
import { FastPath } from "../src/gateway/fastpath.ts";
import { sessionPack } from "../src/gateway/participants.ts";
import { DEFAULT_SETTINGS } from "../src/intelligence/index.ts";
import { ScriptedModel } from "../src/models/scripted.ts";
import { PERSON, SWITCH, SWITCHED, setupFastpath } from "./fastpath-helpers.ts";
import { ANA, eventually, KEY, startGateway } from "./helpers.ts";

const { state, start, join } = setupFastpath();

describe("partials", () => {
  it("fire the gate card before the final, once, with the suggestion after the final", async () => {
    state.gateway = await startGateway();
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
    state.gateway = await startGateway();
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
    state.gateway = await startGateway();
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
    state.gateway = await startGateway();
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
    state.gateway = await startGateway();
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
