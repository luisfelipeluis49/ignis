// The frozen, synthetic fixtures of bench/fixtures (its README says how to run a case). Only the
// files directly in that folder are read: the held-out split is for the benchmark.
import { describe, expect, it } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { AudioSource, Language } from "@ignis/contracts";
import {
  buildPack,
  DEFAULT_SETTINGS,
  DEV_USED_AS_IS,
  decide,
  type GlossaryTerm,
  gate,
  type HistorySentence,
  type Intervention,
  type JudgeResult,
  keepSuggestion,
  type Participant,
  type SessionContext,
  type TranscriptUpdate,
  type TranscriptWord,
  wantsSuggestion,
} from "../src/intelligence/index.ts";

const FIXTURES = join(import.meta.dir, "../../../bench/fixtures");
const lines = (file: string) =>
  readFileSync(join(FIXTURES, file), "utf8")
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line));

interface Fixture {
  id: string;
  participants: Participant[];
  terms: Pick<GlossaryTerm, "surface" | "language" | "kind">[];
  history: {
    speaker: string | null;
    source: AudioSource;
    text: string;
    language: Language;
    card_shown: boolean;
  }[];
  source: AudioSource;
  speaker: string | null;
  language: Language;
  text: string;
  tagged_words?: Record<string, Language>;
  pauses?: { after: string; ms: number }[];
  judge: JudgeResult | null;
  judge_latency_ms?: number;
  scripted_suggestion?: string;
  expect: {
    gate: string[];
    card: {
      kind: string[];
      signal: string[];
      tier: number[];
      targets: string[];
      language: string;
      expression_any: string[];
      candidates?: { expression: string; meaning: string }[] | null;
      said?: string;
    } | null;
    suggestion: string | null;
    dropped_reason?: string;
  };
}

/** Cases the rules do not pass, with why. Each must still fail: remove it once it passes. */
const KNOWN_FAILURES: Record<string, string> = {};

const TRIGGER = 1_000_000;

function recogniserWords(row: Fixture): TranscriptWord[] {
  if (!row.pauses && !row.tagged_words) return [];
  let at = 0;
  const waits = [...(row.pauses ?? [])];
  return row.text.split(" ").map((text) => {
    const startMs = at;
    const endMs = startMs + 250;
    at = endMs + 50;
    const wait = waits.findIndex((p) => p.after === text);
    if (wait >= 0) at += waits.splice(wait, 1)[0]?.ms ?? 0;
    const bare = text.replace(/[.,?!]+$/, "");
    const language = row.tagged_words?.[bare] ?? row.language;
    return { text, confidence: 0.99, startMs, endMs, ...(row.tagged_words ? { language } : {}) };
  });
}

function run(row: Fixture) {
  const pack = buildPack({
    company_id: "cmp_dev",
    session_id: "ses_1",
    participants: row.participants,
    terms: row.terms.map((t) => ({
      ...t,
      normalized: t.surface.toLowerCase(),
      meaning: null,
      meaning_language: null,
      plain: null,
    })),
  });
  const update: TranscriptUpdate = {
    segment_id: "seg_now",
    session_id: "ses_1",
    source: row.source,
    user_id: row.speaker,
    speaker_label: row.speaker ?? "Other speaker 1",
    final: true,
    text: row.text,
    language: row.language,
    words: recogniserWords(row),
    silence_ms: 600,
  };
  const history: HistorySentence[] = row.history.map((h, i) => ({
    segment_id: `seg_${i}`,
    source: h.source,
    user_id: h.speaker,
    speaker_label: h.speaker ?? "Other speaker 1",
    text: h.text,
    language: h.language,
    ended_at: TRIGGER - (row.history.length - i) * 5000,
  }));
  const interventions = row.history.flatMap((h, i) =>
    h.card_shown
      ? [{ segment_id: `seg_${i}`, target_user_id: h.speaker, shown: true, kind: "word_hint" }]
      : [],
  ) as Intervention[];
  const result = gate(update, pack);
  let id = 0;
  const ctx: SessionContext = {
    now: () => TRIGGER + (result.action === "ESCALATE" ? (row.judge_latency_ms ?? 400) : 20),
    newId: (prefix) => `${prefix}_${++id}`,
    session_id: "ses_1",
    mode: "meeting",
    profile: "team",
    pack,
    settings: DEFAULT_SETTINGS,
    history,
    interventions,
    interpreter_on: false,
  };
  const decided = decide(
    { ...update, meeting_id: null, gate: result, trigger_at: TRIGGER },
    result.action === "ESCALATE" ? row.judge : null,
    ctx,
  );
  const hint = decided.find((i) => i.shown);
  const suggestion =
    hint && row.scripted_suggestion && wantsSuggestion(hint, row.text)
      ? keepSuggestion(row.scripted_suggestion, row.text, row.language, pack)
      : null;
  return { result, decided, suggestion };
}

function problems(row: Fixture): string[] {
  const { result, decided, suggestion } = run(row);
  const bad: string[] = [];
  const reason = result.action === "ESCALATE" ? `(${result.reason})` : "";
  if (!row.expect.gate.includes(result.action)) bad.push(`gate ${result.action}${reason}`);
  const shown = decided.filter((i) => i.shown);
  const want = row.expect.card;
  const card = shown[0]?.card;
  if (!want) {
    if (card) bad.push(`unwanted card ${card.signal} ${card.expression}`);
  } else if (!card) {
    bad.push(`no card (${decided[0]?.dropped_reason ?? "nothing proposed"})`);
  } else {
    if (!want.kind.includes(card.kind)) bad.push(`kind ${card.kind}`);
    if (!want.signal.includes(card.signal)) bad.push(`signal ${card.signal}`);
    if (!want.tier.includes(card.tier)) bad.push(`tier ${card.tier}`);
    if (card.targets.join() !== want.targets.join()) bad.push(`targets ${card.targets}`);
    if (card.language !== want.language) bad.push(`language ${card.language}`);
    const any = want.expression_any.map((e) => e.toLowerCase());
    const got = card.expression
      ? [card.expression.toLowerCase()]
      : (card.candidates?.map((c) => c.expression.toLowerCase()) ?? []);
    if (!got.some((e) => any.includes(e))) bad.push(`expression ${card.expression}`);
    if (
      want.candidates !== undefined &&
      JSON.stringify(card.candidates) !== JSON.stringify(want.candidates)
    )
      bad.push(`candidates ${JSON.stringify(card.candidates)}`);
    if (want.said && card.said !== want.said) bad.push(`said ${card.said}`);
  }
  // A gate that DROPs proposes nothing, so there is no reason to record.
  const held = row.expect.dropped_reason;
  if (held && result.action !== "DROP" && decided[0]?.dropped_reason !== held)
    bad.push(`dropped_reason ${decided[0]?.dropped_reason}`);
  if (row.id.startsWith("suggestion-") && suggestion !== row.expect.suggestion)
    bad.push(`suggestion ${suggestion}`);
  return bad;
}

const files = readdirSync(FIXTURES).filter(
  (name) => name.endsWith(".jsonl") && !name.startsWith("ordinary-talk"),
);

describe.each(files)("fixtures %s", (file) => {
  for (const row of lines(file) as Fixture[]) {
    it(row.id, () => {
      const found = problems(row);
      if (row.id in KNOWN_FAILURES) expect(found).not.toEqual([]);
      else expect(found).toEqual([]);
    });
  }
});

const NO: JudgeResult = {
  intervene: false,
  signal: null,
  owner: null,
  expression: null,
  meaning: null,
  language: null,
  plain: null,
  confidence: 0,
};

describe("ordinary talk", () => {
  it("shows at most one card in ten minutes when the judge says no", () => {
    const people: Participant[] = [
      {
        user_id: "learner",
        display_name: "Rafael",
        native_language: "pt-BR",
        learning_language: "en",
        on_ignis: true,
      },
      {
        user_id: "colleague",
        display_name: "Megan",
        native_language: "en",
        learning_language: null,
        on_ignis: true,
      },
    ];
    const pack = buildPack({
      company_id: "cmp_dev",
      session_id: "ses_1",
      participants: people,
      terms: [...DEV_USED_AS_IS],
    });
    const history: HistorySentence[] = [];
    const interventions: Intervention[] = [];
    const counts = { FIRE: 0, ESCALATE: 0, DROP: 0 };
    let id = 0;
    for (const row of lines("ordinary-talk.jsonl")) {
      const update: TranscriptUpdate = {
        segment_id: `seg_${row.n}`,
        session_id: "ses_1",
        source: row.source,
        user_id: row.source === "mic" ? row.speaker : null,
        speaker_label: row.speaker,
        final: true,
        text: row.text,
        language: row.language,
        words: [],
        silence_ms: 600,
      };
      const result = gate(update, pack);
      counts[result.action]++;
      const ctx: SessionContext = {
        now: () => row.at_ms + 20,
        newId: (prefix) => `${prefix}_${++id}`,
        session_id: "ses_1",
        mode: "meeting",
        profile: "team",
        pack,
        settings: DEFAULT_SETTINGS,
        history,
        interventions,
        interpreter_on: false,
      };
      interventions.push(
        ...decide(
          { ...update, meeting_id: null, gate: result, trigger_at: row.at_ms },
          result.action === "ESCALATE" ? NO : null,
          ctx,
        ),
      );
      history.push({
        segment_id: update.segment_id,
        source: update.source,
        user_id: update.user_id,
        speaker_label: update.speaker_label,
        text: update.text,
        language: update.language,
        ended_at: row.at_ms,
      });
    }
    const shown = interventions.filter((i) => i.shown);
    console.log(`ordinary talk: ${JSON.stringify(counts)}, ${shown.length} cards`);
    expect(shown.length).toBeLessThanOrEqual(1);
  });
});
