// The learning rules (AGENTS.md 7.4) as code: idempotency, the contract's shape, the inputs.
import { describe, expect, it } from "bun:test";
import { type Card, validateLearningEvent } from "@ignis/contracts";
import type { Intervention } from "../src/intelligence/types.ts";
import {
  applyLearning,
  type LearningContext,
  type LearningProposal,
  meetingProposals,
  shownExpressions,
  toLearningEvent,
  type Utterance,
  usedOnYourOwn,
  type WordCard,
} from "../src/memory/index.ts";

const T0 = Date.parse("2026-11-25T12:00:00.000Z");
const iso = (seconds: number) => new Date(T0 + seconds * 1000).toISOString();

const context = (cards: readonly WordCard[] = []): LearningContext => {
  let n = 0;
  return { cards, newId: (prefix) => `${prefix}_${++n}` };
};

type Hint = Extract<LearningProposal, { kind: "hint_shown" }>;
const hint = (over: Partial<Hint> = {}): Hint => ({
  kind: "hint_shown",
  user_id: "usr_ana",
  segment_id: "seg_1",
  language: "en",
  expression: "postpone",
  meaning: "adiar",
  signal: "code_switch",
  at: iso(0),
  ...over,
});

type Use = "used_with_help" | "recalled_in_practice" | "used_on_your_own";
const use = (kind: Use, at: number): LearningProposal => ({
  kind,
  user_id: "usr_ana",
  segment_id: `seg_${at}`,
  language: "en",
  expression: "postpone",
  at: iso(at),
});

const only = (cards: WordCard[]): WordCard => {
  expect(cards).toHaveLength(1);
  return cards[0] as WordCard;
};

describe("applyLearning", () => {
  it("creates a card that has the contract's shape", () => {
    const card = only(applyLearning([hint()], context()));
    expect(validateLearningEvent(toLearningEvent(card))).toBe(true);
    expect(card).toMatchObject({
      learning_event_id: "le_1",
      learning_state: "DISCOVERED",
      state_history: [{ learning_state: "DISCOVERED", at: iso(0) }],
      moments: 1,
      last_moment_at: iso(0),
    });
  });

  it("changes nothing when the same batch comes again", () => {
    const batch = [hint(), use("used_with_help", 5)];
    const cards = applyLearning(batch, context());
    expect(only(cards).state_history).toHaveLength(2);
    expect(applyLearning(batch, context(cards))).toEqual([]);
  });

  it("counts a segment once, however often it comes", () => {
    expect(only(applyLearning([hint(), hint()], context())).moments).toBe(1);
  });

  it("orders a batch by time before applying it", () => {
    const card = only(applyLearning([use("used_with_help", 5), hint()], context()));
    expect(card.learning_state).toBe("ASSISTED");
  });

  it("walks every state, appending to the history, and never goes down", () => {
    const uses: Use[] = ["used_with_help", "recalled_in_practice", "used_on_your_own"];
    const card = only(
      applyLearning([hint(), ...uses.map((kind, i) => use(kind, i + 1))], context()),
    );
    expect(card.state_history.map((h) => h.learning_state)).toEqual([
      "DISCOVERED",
      "ASSISTED",
      "REINFORCED",
      "USED_INDEPENDENTLY",
    ]);
    expect(card.moments).toBe(1);
    const again = uses.map((kind) => use(kind, 9));
    expect(applyLearning(again, context([card]))).toEqual([]);
  });

  it("adds a moment and keeps the state on a new hint", () => {
    const assisted = applyLearning([hint(), use("used_with_help", 5)], context());
    const later = hint({ segment_id: "seg_9", at: iso(900) });
    const card = only(applyLearning([later], context(assisted)));
    expect(card).toMatchObject({ learning_state: "ASSISTED", moments: 2 });
    expect(card.state_history).toHaveLength(2);
    expect(card.last_moment_at).toBe(iso(900));
  });

  it("keeps one card per person, language and expression, whatever the case", () => {
    const cards = applyLearning(
      [
        hint(),
        hint({ segment_id: "seg_2", expression: "Postpone" }),
        hint({ segment_id: "seg_3", user_id: "usr_bia" }),
        hint({ segment_id: "seg_4", language: "pt-BR" }),
      ],
      context(),
    );
    expect(cards.map((c) => c.moments)).toEqual([2, 1, 1]);
  });

  it("fills a missing meaning from a later hint", () => {
    const bare = applyLearning([hint({ meaning: null })], context());
    expect(only(bare).meaning).toBe("");
    const filled = applyLearning([hint({ segment_id: "seg_2" })], context(bare));
    expect(only(filled).meaning).toBe("adiar");
  });

  it("ignores a use of a word that has no card", () => {
    expect(applyLearning([use("used_with_help", 1)], context())).toEqual([]);
  });

  it("does not change the cards it is given", () => {
    const cards = applyLearning([hint()], context());
    const before = structuredClone(cards);
    applyLearning([hint({ segment_id: "seg_2" }), use("used_with_help", 2)], context(cards));
    expect(cards).toEqual(before);
  });
});

const wire: Card = {
  intervention_id: "int_1",
  kind: "word_hint",
  signal: "code_switch",
  targets: ["usr_ana"],
  expression: "postpone",
  meaning: "adiar",
  language: "en",
  plain: null,
  meaning_source: null,
  example: null,
  said: "adiar",
  candidates: null,
  tier: 1,
  expires_at: iso(8),
};
const record: Intervention = {
  intervention_id: "int_1",
  session_id: "ses_1",
  segment_id: "seg_1",
  kind: "word_hint",
  signal: "code_switch",
  target_user_id: "usr_ana",
  expression: "postpone",
  meaning: "adiar",
  plain: null,
  tier: 1,
  latency_ms: 100,
  shown: true,
  dropped_reason: null,
  created_at: iso(1),
  card: wire,
};
const sentence = (segment_id: string, text: string, seconds: number): Utterance => ({
  segment_id,
  source: "mic",
  user_id: "usr_ana",
  text,
  language: "en",
  ended_at: T0 + seconds * 1000,
});

describe("meetingProposals", () => {
  const hinted = sentence("seg_1", "I need to adiar it.", 2);
  const used = sentence("seg_2", "Postpone.", 5);

  it("does not let a sentence delivered twice use up the window", () => {
    const filler = sentence("seg_3", "Yes.", 3);
    const proposals = meetingProposals([record], [hinted, filler, filler, filler, used], "usr_ana");
    expect(proposals.map((p) => p.kind)).toEqual(["hint_shown", "used_with_help"]);
  });

  it("orders sentences by when they ended, not by how they arrived", () => {
    const proposals = meetingProposals([record], [used, hinted], "usr_ana");
    expect(proposals.map((p) => p.kind)).toEqual(["hint_shown", "used_with_help"]);
  });
});

describe("shownExpressions", () => {
  it("lists what was on a screen, candidates included, and nothing dropped", () => {
    const candidates = [{ expression: "delay", meaning: "atrasar" }];
    const shown = shownExpressions([
      { ...record, card: { ...wire, candidates } },
      { ...record, expression: "umbrella", shown: false, card: null },
    ]);
    expect([...shown].sort()).toEqual(["delay", "postpone"]);
  });
});

describe("usedOnYourOwn", () => {
  it("proposes nothing for another person's card", () => {
    const cards = applyLearning([hint({ user_id: "usr_bia", at: iso(-90_000) })], context());
    const said = [sentence("seg_9", "Let's postpone.", 5)];
    const ctx = { user_id: "usr_ana", cards };
    expect(usedOnYourOwn(said, new Set(), new Date(T0), ctx)).toEqual([]);
  });
});
