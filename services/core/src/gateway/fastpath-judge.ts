// Tier 2 judge escalation, speaker-ownership check, and F7 suggestion requests for FastPath.
import {
  type EscalationReason,
  type HistorySentence,
  type Intervention,
  type JudgeRequest,
  type JudgeResult,
  keepSuggestion,
  type Sentence,
  spokenLanguage,
  type TranscriptUpdate,
  wantsSuggestion,
} from "../intelligence/index.ts";
import { errorCode } from "../log.ts";
import {
  bare,
  endedAt,
  type FastPathHost,
  type Heard,
  MAX_FOLDED,
  MAX_JUDGE_TERMS,
  type Pending,
  PREVIOUS,
  TIMER_SLACK_MS,
} from "./fastpath-types.ts";
import { newId } from "./ids.ts";

/** 9.3: a newer sentence of the same person makes the call in flight stale and takes its text. */
export function sameTalk(
  waiting: Pending | undefined,
  update: TranscriptUpdate,
): Pending | undefined {
  return waiting?.speaker === update.speaker_label && waiting.language === update.language
    ? waiting
    : undefined;
}

/**
 * 7.3: the judge sees only sentences a card could belong to. A person's own microphone, when
 * they are learning the language or ask how to say something; of unidentified speech only what
 * needs context, whose card goes to the learner who spoke before.
 */
export function hasOwner(
  host: FastPathHost,
  update: TranscriptUpdate,
  reason: EscalationReason,
  earlier: readonly HistorySentence[],
): boolean {
  const { pack } = host;
  const spoken = spokenLanguage(update.text, update.language, pack);
  const learner = (user_id: string | null, language: string) =>
    pack.participants.some(
      (p) => p.user_id === user_id && p.on_ignis && p.learning_language === language,
    );
  if (update.user_id !== null) return reason === "asking_phrase" || learner(update.user_id, spoken);
  // The learner must have spoken within the judge's window, not long before.
  const recent = earlier.slice(-PREVIOUS);
  return reason === "context" && recent.some((s) => learner(s.user_id, s.language));
}

/** F7: asked for after the hint; nothing waits for it. */
export function suggestAfterHint(
  host: FastPathHost,
  hint: Intervention,
  sentence: TranscriptUpdate,
): void {
  const { model, userId, settings } = host.context;
  const { pack } = host;
  const { segment_id, text, language } = sentence;
  // Only the person's own words are put right, and not their "what do you mean?".
  if (sentence.user_id !== userId || hint.target_user_id !== userId) return;
  if (hint.signal === "not_understood" || !hint.expression) return;
  if (!wantsSuggestion(hint, text)) return;
  const started = performance.now();
  const settle = (answer: string | null, failure?: string) => {
    const ms = Math.round(performance.now() - started);
    // Too late once the hint has left the screen.
    const gone = host.closed || !host.live.has(hint.intervention_id);
    const kept = gone ? null : keepSuggestion(answer, text, language, pack);
    const outcome = failure ?? (gone ? "late" : kept ? "shown" : "none");
    host.log("stage", { stage: "suggest", segment_id, outcome, ms });
    if (!kept) return;
    const intervention_id = newId("int");
    const now = Date.now();
    host.record({
      ...hint,
      intervention_id,
      kind: "suggestion",
      latency_ms: ms,
      created_at: new Date(now).toISOString(),
      card: null,
    });
    host.context.emit({
      type: "suggestion.shown",
      payload: {
        intervention_id,
        for_intervention_id: hint.intervention_id,
        text: kept,
        language,
        expires_at: new Date(now + settings.card_ttl_ms).toISOString(),
      },
    });
  };
  const request = {
    segment_id,
    text,
    language,
    expression: hint.expression,
    meaning: hint.meaning,
  };
  model.suggest(request).then(
    (answer) => host.guard(segment_id, "suggest", () => settle(answer)),
    (error) => host.guard(segment_id, "suggest", () => settle(null, errorCode(error))),
  );
}

function judge(
  host: FastPathHost,
  call: Pending,
  update: TranscriptUpdate & { trigger_at: number },
  earlier: readonly HistorySentence[],
): void {
  const { settings, model } = host.context;
  const { pack } = host;
  const { segment_id, source } = update;
  // What is left of the hint's deadline (7.2).
  const budget = settings.hint_deadline_ms - (Date.now() - update.trigger_at);
  if (budget <= 0) {
    host.log("late_drop", { stage: "judge", segment_id, source });
    return;
  }
  const text = call.parts.map((part) => part.text).join(" ");
  const spoken = spokenLanguage(text, update.language, pack);
  const folded = new Set(call.parts.map((part) => part.segment_id));
  const speaker = pack.participants.find((p) => p.user_id === update.user_id);
  const suspect_words = update.words
    .filter(
      (w) =>
        bare(w.text).length >= 4 &&
        (w.confidence < 0.78 || (w.language !== undefined && w.language !== spoken)),
    )
    .map((w) => ({
      text: w.text,
      ...(w.language ? { language: w.language } : {}),
      confidence: Number(w.confidence.toFixed(3)),
    }));
  const request: JudgeRequest = {
    segment_id,
    sentence: { speaker_label: update.speaker_label, text, language: spoken },
    previous: earlier
      .filter((s) => !folded.has(s.segment_id))
      .slice(-PREVIOUS)
      .map((s) => ({ speaker_label: s.speaker_label, text: s.text, language: s.language })),
    speaker: speaker
      ? {
          native_language: speaker.native_language,
          learning_language: speaker.learning_language,
        }
      : null,
    reason: call.reason,
    ...(suspect_words.length ? { suspect_words } : {}),
    context: {
      languages: pack.languages,
      terms: pack.terms.slice(0, MAX_JUDGE_TERMS).map(({ surface, language, kind, meaning }) => ({
        surface,
        language,
        kind,
        meaning,
      })),
    },
  };
  host.pending.set(source, call);
  const started = performance.now();
  const settle = (answer: JudgeResult | null, failure?: string) => {
    if (host.pending.get(source) === call) host.pending.delete(source);
    const ms = Math.round(performance.now() - started);
    let outcome = failure ?? (answer ? "answer" : "no_answer");
    if (call.stale) outcome = "stale";
    host.log("stage", { stage: "judge", segment_id, source, outcome, ms });
    if (host.closed || call.stale) return;
    if (!answer) {
      // A model gives up at its deadline: a card it might have had is late.
      if (ms >= budget - TIMER_SLACK_MS)
        host.log("late_drop", { stage: "judge", segment_id, source });
      return;
    }
    const sentence: Sentence = {
      ...update,
      text,
      meeting_id: null,
      gate: { action: "ESCALATE", reason: call.reason },
    };
    // Whatever else the model finds in system audio is not the user's word.
    const allowed = source !== "system" || answer.signal === "not_understood";
    const hint = host.decide(sentence, allowed ? answer : null, earlier);
    if (hint?.shown) suggestAfterHint(host, hint, sentence);
  };
  model.judge(request, budget).then(
    (answer) => host.guard(segment_id, "judge", () => settle(answer)),
    (error) => host.guard(segment_id, "judge", () => settle(null, errorCode(error))),
  );
}

/** Folds any carried-over parts from a stale call and dispatches the Tier 2 judge request. */
export function callJudge(
  host: FastPathHost,
  heard: Heard,
  update: TranscriptUpdate,
  reason: EscalationReason,
  old: Pending | undefined,
  earlier: readonly HistorySentence[],
): void {
  const parts = [...(old?.parts ?? []), { segment_id: update.segment_id, text: update.text }];
  const call: Pending = {
    speaker: update.speaker_label,
    language: update.language,
    reason,
    parts: parts.slice(-(MAX_FOLDED + 1)),
    stale: false,
  };
  judge(host, call, { ...update, trigger_at: endedAt(heard) }, earlier);
}
