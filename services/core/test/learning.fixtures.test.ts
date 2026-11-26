// Runs bench/fixtures/learning/*.jsonl against the learning rules (AGENTS.md 7.4). They sit in a
// folder of their own: the format of the files beside it is that of the live-card fixtures.
//
// A line is one session of one person ("me": the learner, usr_ana):
//   rule       the state under test; `positive` lines reach it, `near_miss` lines look alike
//   mode       "practice", or absent for a meeting
//   saved      cards from before: expression, meaning, state, days_ago (0: at the session start)
//   targets    practice only: the words of the scene
//   said       sentences: id, source, speaker ("me", a user id or null), text, language, at
//   hints      meeting only: intervention records on a sentence; kind "word_hint", signal
//              "code_switch", shown and target "me" unless given
//   expect     every card of the person afterwards: expression, state, moments
// `at` is seconds from the session start.
import { describe, expect, it } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type Language, LEARNING_STATES, type LearningState } from "@ignis/contracts";
import type { Intervention } from "../src/intelligence/types.ts";
import {
  applyLearning,
  type LearningProposal,
  meetingProposals,
  recalledInPractice,
  shownExpressions,
  type Utterance,
  usedOnYourOwn,
  type WordCard,
} from "../src/memory/index.ts";

interface Fixture {
  id: string;
  rule: string;
  direction: "en" | "pt";
  polarity: "positive" | "near_miss";
  note: string;
  mode?: "practice";
  saved?: { expression: string; meaning: string; state: LearningState; days_ago: number }[];
  targets?: string[];
  said: {
    id: string;
    source: "mic" | "system";
    speaker: string | null;
    text: string;
    language: Language;
    at: number;
  }[];
  hints?: {
    segment: string;
    expression: string;
    meaning: string;
    at: number;
    kind?: Intervention["kind"];
    signal?: Intervention["signal"];
    shown?: boolean;
    target?: string;
  }[];
  expect: { expression: string; state: LearningState; moments: number }[];
}

const ME = "usr_ana";
const START = Date.parse("2026-11-25T12:00:00.000Z");
const at = (seconds: number) => Math.round(START + seconds * 1000);
const iso = (seconds: number) => new Date(at(seconds)).toISOString();

const folder = join(import.meta.dir, "../../../bench/fixtures/learning");
const fixtures = readdirSync(folder)
  .filter((name) => name.endsWith(".jsonl"))
  .flatMap((name) => readFileSync(join(folder, name), "utf8").trimEnd().split("\n"))
  .map((line) => JSON.parse(line) as Fixture);

function run(f: Fixture) {
  const language: Language = f.direction === "en" ? "en" : "pt-BR";
  const saved: WordCard[] = (f.saved ?? []).map((card, i) => {
    const when = iso(-card.days_ago * 86_400);
    return {
      learning_event_id: `le_saved${i}`,
      user_id: ME,
      language,
      expression: card.expression,
      meaning: card.meaning,
      first_signal: "code_switch",
      learning_state: card.state,
      state_history: [{ learning_state: "DISCOVERED", at: when }],
      moments: 1,
      moment_segments: [`seg_saved${i}`],
      last_moment_at: when,
    };
  });
  const said: Utterance[] = f.said.map((u) => ({
    segment_id: u.id,
    source: u.source,
    user_id: u.speaker === "me" ? ME : u.speaker,
    text: u.text,
    language: u.language,
    ended_at: at(u.at),
  }));
  const interventions: Intervention[] = (f.hints ?? []).map((h, i) => {
    const kind = h.kind ?? "word_hint";
    const signal = h.signal ?? "code_switch";
    const shown = h.shown ?? true;
    const target = h.target === undefined || h.target === "me" ? ME : h.target;
    const isCard = kind !== "suggestion" && kind !== "translation";
    return {
      intervention_id: `int_${i}`,
      session_id: "ses_1",
      segment_id: h.segment,
      kind,
      signal,
      target_user_id: target,
      expression: h.expression,
      meaning: h.meaning,
      plain: null,
      tier: 1,
      latency_ms: 100,
      shown,
      dropped_reason: shown ? null : "late_drop",
      created_at: iso(h.at),
      card:
        shown && isCard
          ? {
              intervention_id: `int_${i}`,
              kind,
              signal,
              targets: [target],
              expression: h.expression,
              meaning: h.meaning,
              language,
              plain: null,
              meaning_source: null,
              example: null,
              said: null,
              candidates: null,
              tier: 1,
              expires_at: iso(h.at + 8),
            }
          : null,
    };
  });

  let ids = 0;
  const cards = new Map(saved.map((c) => [c.learning_event_id, c]));
  const apply = (proposals: LearningProposal[]) => {
    const changed = applyLearning(proposals, {
      cards: [...cards.values()],
      newId: (prefix) => `${prefix}_${++ids}`,
    });
    for (const card of changed) cards.set(card.learning_event_id, card);
    return changed;
  };
  /** The slow path: states during the session, then what is decided at stop. */
  const session = () => {
    if (f.mode === "practice") {
      const targets = [...cards.values()].filter((c) => f.targets?.includes(c.expression));
      return apply(recalledInPractice(said, targets, ME));
    }
    const during = apply(meetingProposals(interventions, said, ME));
    const atStop = usedOnYourOwn(said, shownExpressions(interventions), new Date(START), {
      user_id: ME,
      cards: [...cards.values()],
    });
    return [...during, ...apply(atStop)];
  };
  session();
  const result = [...cards.values()].map((c) => ({
    expression: c.expression,
    state: c.learning_state,
    moments: c.moments,
  }));
  return { result, again: session(), cards: [...cards.values()] };
}

const sorted = (cards: Fixture["expect"]) =>
  [...cards].sort((a, b) => a.expression.localeCompare(b.expression));

describe("learning fixtures", () => {
  it.each(fixtures.map((f) => [f.id, f.note, f] as const))("%s: %s", (_id, _note, f) => {
    const { result, again, cards } = run(f);
    expect(sorted(result)).toEqual(sorted(f.expect));
    // Redelivery changes nothing.
    expect(again).toEqual([]);
    for (const card of cards) {
      const ranks = card.state_history.map((h) => LEARNING_STATES.indexOf(h.learning_state));
      expect(ranks).toEqual([...new Set(ranks)].sort((a, b) => a - b));
    }
  });

  it.each(["discovered", "assisted", "reinforced", "used_independently"])(
    "have five positives and five near misses each way for %s",
    (rule) => {
      for (const direction of ["en", "pt"])
        for (const polarity of ["positive", "near_miss"]) {
          const own = fixtures.filter(
            (f) => f.rule === rule && f.direction === direction && f.polarity === polarity,
          );
          expect(own.length).toBeGreaterThanOrEqual(5);
        }
    },
  );

  it("have unique ids", () => {
    expect(new Set(fixtures.map((f) => f.id)).size).toBe(fixtures.length);
  });
});
