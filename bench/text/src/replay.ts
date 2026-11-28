// Puts the items through the gate, a judge and `decide()`, as the fixtures test of services/core
// does. The recogniser is faked: each item is a final transcript. Partials are not replayed.
import type { Card, Language } from "@ignis/contracts";
import {
  buildPack,
  type ContextPack,
  DEFAULT_SETTINGS,
  DEV_USED_AS_IS,
  decide,
  type GateResult,
  gate,
  type HistorySentence,
  type Intervention,
  type JudgeRequest,
  type JudgeResult,
  keepSuggestion,
  type Participant,
  type SessionContext,
  type TranscriptUpdate,
  type TranscriptWord,
  wantsSuggestion,
} from "../../../services/core/src/intelligence/index.ts";
import type { Case, TalkLine } from "./cases.ts";

/** When the word or pause that triggers a case ends, on the simulated clock. */
const TRIGGER = 1_000_000;
const GATE_CARD_MS = 20;

export interface Judged {
  result: JudgeResult | null;
  /** From the trigger to the answer: scripted, or measured on a live call. */
  ms: number;
}

export type Judge = (request: JudgeRequest, item: Case | TalkLine) => Promise<Judged>;

export interface Replayed {
  id: string;
  gate: GateResult["action"];
  /** The card that would be on screen. */
  card: Card | null;
  dropped: string | null;
}

function recogniserWords(row: Case): TranscriptWord[] {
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

export interface Input {
  pack: ContextPack;
  update: TranscriptUpdate;
  history: HistorySentence[];
  /** Cards the case says were already shown (cooldown). */
  earlier: Intervention[];
}

export function caseInput(row: Case): Input {
  const pack = buildPack({
    company_id: "cmp_bench",
    session_id: "ses_bench",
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
    session_id: "ses_bench",
    source: row.source,
    user_id: row.speaker,
    speaker_label: row.speaker ?? "Other speaker 1",
    final: true,
    text: row.text,
    language: row.language,
    words: recogniserWords(row),
    silence_ms: 600,
  };
  const history = row.history.map((h, i) => ({
    segment_id: `seg_${i}`,
    source: h.source,
    user_id: h.speaker,
    speaker_label: h.speaker ?? "Other speaker 1",
    text: h.text,
    language: h.language,
    ended_at: TRIGGER - (row.history.length - i) * 5000,
  }));
  const earlier = row.history.flatMap((h, i) =>
    h.card_shown
      ? [{ segment_id: `seg_${i}`, target_user_id: h.speaker, shown: true, kind: "word_hint" }]
      : [],
  ) as Intervention[];
  return { pack, update, history, earlier };
}

const TALK_PARTICIPANTS: Participant[] = [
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

const talkPack = (): ContextPack =>
  buildPack({
    company_id: "cmp_bench",
    session_id: "ses_bench",
    participants: TALK_PARTICIPANTS,
    terms: [...DEV_USED_AS_IS],
  });

const talkUpdate = (row: TalkLine): TranscriptUpdate => ({
  segment_id: `seg_${row.n}`,
  session_id: "ses_bench",
  source: row.source,
  user_id: row.source === "mic" ? row.speaker : null,
  speaker_label: row.speaker,
  final: true,
  text: row.text,
  language: row.language,
  words: [],
  silence_ms: 600,
});

const said = (s: { speaker_label: string; text: string; language: Language }) => ({
  speaker_label: s.speaker_label,
  text: s.text,
  language: s.language,
});

function judgeRequest(input: Input, reason: JudgeRequest["reason"]): JudgeRequest {
  const { pack, update, history } = input;
  const speaker = pack.participants.find((p) => p.user_id === update.user_id);
  return {
    segment_id: update.segment_id,
    sentence: said(update),
    previous: history.slice(-6).map(said),
    speaker: speaker
      ? {
          native_language: speaker.native_language,
          learning_language: speaker.learning_language,
        }
      : null,
    reason,
    context: {
      languages: pack.languages,
      terms: pack.terms.map(({ surface, language, kind, meaning }) => ({
        surface,
        language,
        kind,
        meaning,
      })),
    },
  };
}

async function step(
  input: Input,
  item: Case | TalkLine,
  trigger: number,
  interventions: readonly Intervention[],
  judge: Judge,
  newId: () => string,
): Promise<{ replayed: Replayed; made: Intervention[] }> {
  const { pack, update, history } = input;
  const result = gate(update, pack);
  const judged =
    result.action === "ESCALATE" ? await judge(judgeRequest(input, result.reason), item) : null;
  const now = trigger + (judged ? judged.ms : GATE_CARD_MS);
  const context: SessionContext = {
    now: () => now,
    newId,
    session_id: update.session_id,
    mode: "meeting",
    profile: "team",
    pack,
    settings: DEFAULT_SETTINGS,
    history,
    interventions,
    interpreter_on: false,
  };
  const made = decide(
    { ...update, meeting_id: null, gate: result, trigger_at: trigger },
    judged?.result ?? null,
    context,
  );
  const replayed = {
    id: "id" in item ? item.id : `ordinary-talk-${item.n}`,
    gate: result.action,
    card: made.find((i) => i.shown)?.card ?? null,
    dropped: made[0]?.dropped_reason ?? null,
  };
  return { replayed, made };
}

function ids(): () => string {
  let n = 0;
  return () => `int_${++n}`;
}

export async function replayCase(row: Case, judge: Judge): Promise<Replayed> {
  const input = caseInput(row);
  return (await step(input, row, TRIGGER, input.earlier, judge, ids())).replayed;
}

/** The F7 suggestion that would follow the card, given the case's scripted model text. */
export function suggestionFor(row: Case, { card }: Replayed): string | null {
  if (!card?.expression || !row.scripted_suggestion) return null;
  const hint = { shown: true, kind: card.kind } as Intervention;
  return wantsSuggestion(hint, row.text)
    ? keepSuggestion(row.scripted_suggestion, row.text, row.language, caseInput(row).pack)
    : null;
}

/** The talk is one session: history, cooldown and cards carry from line to line. */
export async function replayTalk(talk: TalkLine[], judge: Judge): Promise<Replayed[]> {
  const pack = talkPack();
  const history: HistorySentence[] = [];
  const interventions: Intervention[] = [];
  const out: Replayed[] = [];
  const newId = ids();
  for (const row of talk) {
    const update = talkUpdate(row);
    const input = { pack, update, history, earlier: [] };
    const { replayed, made } = await step(input, row, row.at_ms, interventions, judge, newId);
    out.push(replayed);
    interventions.push(...made);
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
  return out;
}

/** The scripted judge of the fixtures; on the ordinary talk it always says no. */
export const scriptedJudge: Judge = async (_request, item) =>
  "judge" in item
    ? { result: item.judge, ms: item.judge_latency_ms ?? 400 }
    : { result: null, ms: 400 };

/**
 * Wall-clock times of `gate()`: the first call on a new context pack (which compiles it, once per
 * session in the product) and later calls on a pack already compiled.
 */
export function timeGate(cases: Case[], talk: TalkLine[]): { cold: number[]; warm: number[] } {
  const cold: number[] = [];
  const warm: number[] = [];
  const time = (into: number[], update: TranscriptUpdate, pack: ContextPack) => {
    const from = performance.now();
    gate(update, pack);
    into.push(performance.now() - from);
  };
  for (const row of cases) {
    const { update, pack } = caseInput(row);
    time(cold, update, pack);
    time(warm, update, pack);
  }
  const pack = talkPack();
  talk.forEach((row, i) => {
    time(i === 0 ? cold : warm, talkUpdate(row), pack);
  });
  return { cold, warm };
}
