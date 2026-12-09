// Listener help (F4, 7.6, D-042): its timing rules on the fast path alone.
import { describe, expect, it } from "bun:test";
import type { Card } from "@ignis/contracts";
import { FastPath, type Heard } from "../src/gateway/fastpath.ts";
import { ListenerMeter } from "../src/gateway/listener.ts";
import { sessionPack } from "../src/gateway/participants.ts";
import { DEFAULT_SETTINGS, type Intervention } from "../src/intelligence/index.ts";
import { ScriptedModel } from "../src/models/scripted.ts";
import { eventually } from "./helpers.ts";
import { CAKE, CIRCLE, found, SCRIPT } from "./listener-helpers.ts";

describe("listener help on the fast path", () => {
  const person = {
    user_id: "usr_ana",
    display_name: "Ana",
    native_language: "pt-BR",
    learning_language: "en",
  } as const;

  function path(script = SCRIPT, settings = {}) {
    const model = new ScriptedModel(script);
    const cards: Card[] = [];
    const cleared: string[] = [];
    const records: Intervention[] = [];
    const fast = new FastPath({
      sessionId: "ses_1",
      userId: person.user_id,
      profile: "team",
      pack: sessionPack("cmp", "ses_1", person, []),
      model,
      settings: {
        ...DEFAULT_SETTINGS,
        listener_deadline_ms: 200,
        listener_min_gap_ms: 100,
        card_ttl_ms: 100,
        ...settings,
      },
      log: () => {},
      emit: (event) => {
        if (event.type === "card.shown") cards.push(event.payload as Card);
        if (event.type === "card.cleared") cleared.push("cleared");
      },
      shown: new Set(),
      recorded: (record) => records.push(record),
    });
    fast.listen(() => true);
    let n = 0;
    const hear = (text: string, source: "mic" | "system" = "system", extra: Partial<Heard> = {}) =>
      fast.hear({
        line: {
          segment_id: `seg_${++n}`,
          speaker:
            source === "mic"
              ? { user_id: person.user_id, label: "Ana" }
              : { user_id: null, label: "Other speaker 1" },
          text,
          language: "en",
          at: new Date().toISOString(),
          final: true,
        },
        source,
        words: [],
        ago: () => undefined,
        ...extra,
      });
    const expressions = () => cards.map((card) => card.expression);
    return { fast, model, cards, cleared, records, hear, expressions };
  }

  it("explains somebody else's sentence once, with a gap, and never the user's own", async () => {
    const p = path();
    p.hear(CIRCLE, "mic");
    p.hear(CIRCLE, "system", { helped: true });
    await Bun.sleep(20);
    expect(p.model.calls).toEqual([]);
    p.hear(CIRCLE);
    await eventually(() => expect(p.expressions()).toEqual(["circle back"]));
    expect(p.cards[0]).toMatchObject({
      kind: "listener_explain",
      signal: "idiom",
      meaning_source: "model",
      targets: [person.user_id],
      said: null,
    });
    // Within the gap and within the deadline: it waits, then shows.
    p.hear(CAKE);
    await Bun.sleep(30);
    expect(p.expressions()).toEqual(["circle back"]);
    await eventually(() => expect(p.expressions()).toEqual(["circle back", "piece of cake"]));
    await Bun.sleep(150);
    p.hear(CIRCLE);
    await Bun.sleep(30);
    expect(p.expressions().length).toBe(2);
    p.fast.close();
  });

  it("drops a card the gap would make late, without asking the model", async () => {
    const p = path(SCRIPT, { listener_min_gap_ms: 8000 });
    p.hear(CIRCLE);
    await eventually(() => expect(p.cards.length).toBe(1));
    p.hear(CAKE);
    await Bun.sleep(30);
    expect(p.model.calls.length).toBe(1);
    expect(p.cards.length).toBe(1);
    p.fast.close();
  });

  it("drops an answer that comes after the deadline", async () => {
    const p = path([found(CIRCLE, "circle back", 80)], { listener_deadline_ms: 40 });
    p.hear(CIRCLE);
    await eventually(() => expect(p.records.length).toBe(1));
    expect(p.records[0]).toMatchObject({ shown: false, dropped_reason: "late_drop", card: null });
    expect(p.cards).toEqual([]);
    p.fast.close();
  });

  it("waits for a word hint to leave the screen, or drops", async () => {
    const SWITCH = "I need to adiar my meeting tomorrow.";
    const waits = path();
    waits.hear(SWITCH, "mic");
    waits.hear(CIRCLE);
    await Bun.sleep(40);
    expect(waits.expressions()).toEqual(["postpone"]);
    await eventually(() => expect(waits.expressions()).toEqual(["postpone", "circle back"]));
    waits.fast.close();

    const drops = path(SCRIPT, { card_ttl_ms: 1000 });
    drops.hear(SWITCH, "mic");
    drops.hear(CIRCLE);
    await eventually(() => expect(drops.records.length).toBe(2));
    expect(drops.records[1]).toMatchObject({ kind: "listener_explain", shown: false });
    expect(drops.expressions()).toEqual(["postpone"]);
    drops.fast.close();
  });

  it("clears a listener card when a word hint arrives, and says nothing when off", async () => {
    const p = path(SCRIPT, { card_ttl_ms: 5000 });
    p.hear(CIRCLE);
    await eventually(() => expect(p.cards.length).toBe(1));
    p.hear("I need to adiar my meeting tomorrow.", "mic");
    expect(p.cleared.length).toBe(1);
    expect(p.expressions()).toEqual(["circle back", "postpone"]);
    p.fast.close();

    const off = path();
    off.fast.listen(() => false);
    off.hear(CIRCLE);
    await Bun.sleep(30);
    expect(off.model.calls).toEqual([]);
    off.fast.close();
  });

  it("splits time by who shares it and stops at what is left", () => {
    let now = 0;
    const saved: number[] = [];
    const meter = new ListenerMeter({
      leftSeconds: 100,
      sharedBy: 1,
      now: () => now,
      save: (seconds) => saved.push(seconds),
    });
    now = 40_000;
    meter.share(2);
    now = 80_000;
    expect(meter.left()).toBe(true);
    meter.flush();
    now = 500_000;
    expect(meter.left()).toBe(false);
    meter.stop();
    meter.stop();
    expect(saved).toEqual([60, 40]);
  });
});
