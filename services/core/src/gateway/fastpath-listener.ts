// Listener help (F4 explanations, F5 misread alerts, and card spacing) for the fast path (AGENTS.md 7.6).
import type { Card } from "@ignis/contracts";
import {
  type Explanation,
  explanationFromGlossary,
  explanationFromModel,
  type HistorySentence,
  listenerIntervention,
  looksForListenerHelp,
  type MisreadCandidate,
  type MisreadResult,
  misreadCandidates,
  misreadExplanation,
  type Participant,
  type TranscriptUpdate,
} from "../intelligence/index.ts";
import { errorCode } from "../log.ts";
import {
  endedAt,
  type FastPathHost,
  type Heard,
  PREVIOUS,
  TIMER_SLACK_MS,
} from "./fastpath-types.ts";
import { newId } from "./ids.ts";

const DEFAULT_LISTENER_GAP_MS = 8000;

const listenerGap = (host: FastPathHost): number =>
  host.context.settings.listener_min_gap_ms ?? DEFAULT_LISTENER_GAP_MS;

/**
 * Shows a listener card when the screen has no word hint and the gap has passed; waits for
 * both up to the deadline, then drops it. It does not count for the hints' cooldown.
 */
function offerListenerCard(
  host: FastPathHost,
  found: Explanation,
  segment_id: string,
  trigger: number,
  deadline: number,
): void {
  if (host.closed || !host.listening()) return;
  if (found.keys.some((key) => host.listened.explained.has(key))) return;
  const now = Date.now();
  const hints = [...host.live.values()].filter((card) => card.hint).map((card) => card.until);
  const free = Math.max(host.listened.lastAt + listenerGap(host), ...hints);
  if (free > now && free <= deadline) {
    const timer = setTimeout(() => {
      host.waiting.delete(timer);
      host.guard(segment_id, "explain", () =>
        offerListenerCard(host, found, segment_id, trigger, deadline),
      );
    }, free - now);
    host.waiting.add(timer);
    return;
  }
  const { sessionId, userId, settings } = host.context;
  const dropped = now > deadline || free > now ? "late_drop" : null;
  const intervention = listenerIntervention(found, {
    intervention_id: newId("int"),
    session_id: sessionId,
    segment_id,
    listener_id: userId,
    now,
    latency_ms: Math.max(0, now - trigger),
    ttl_ms: settings.card_ttl_ms,
    dropped_reason: dropped,
  });
  host.record(intervention);
  const { intervention_id, kind, signal, tier, latency_ms, card } = intervention;
  const fields = { intervention_id, segment_id, kind, signal, tier };
  host.log("intervention", { ...fields, outcome: dropped ?? "shown", ms: latency_ms });
  if (dropped) host.log("late_drop", fields);
  if (!card) return;
  for (const key of found.keys) host.listened.explained.add(key);
  host.listened.lastAt = now;
  host.show(card, false);
  host.log("stage", { stage: "delivery", segment_id, intervention_id, ms: latency_ms });
}

/** F5: the model chooses among the candidates or none; the card is the catalogue's. */
function alertMisread(
  host: FastPathHost,
  update: TranscriptUpdate,
  listener: Participant,
  candidates: readonly MisreadCandidate[],
  earlier: readonly HistorySentence[],
  trigger: number,
  deadline: number,
): void {
  const { settings, model } = host.context;
  const { segment_id, source, speaker_label, text, language } = update;
  const budget = deadline - Date.now();
  if (budget <= 0) {
    host.log("late_drop", { stage: "misread", segment_id, source });
    return;
  }
  const started = performance.now();
  const settle = (answer: MisreadResult | null, failure?: string) => {
    const ms = Math.round(performance.now() - started);
    const given = answer ? (answer.match === null ? "none" : "answer") : "no_answer";
    host.log("stage", { stage: "misread", segment_id, source, outcome: failure ?? given, ms });
    if (host.closed) return;
    if (!answer) {
      if (ms >= budget - TIMER_SLACK_MS)
        host.log("late_drop", { stage: "misread", segment_id, source });
      return;
    }
    const found = answer.match === null ? undefined : candidates[answer.match];
    const threshold = settings.thresholds.misread_risk ?? settings.default_threshold;
    if (!found || answer.confidence < threshold) return;
    offerListenerCard(host, misreadExplanation(found, listener), segment_id, trigger, deadline);
  };
  const request = {
    segment_id,
    sentence: { speaker_label, text, language },
    previous: earlier
      .slice(-PREVIOUS)
      .map((s) => ({ speaker_label: s.speaker_label, text: s.text, language: s.language })),
    candidates: candidates.map(({ entry }) => ({
      expression: entry.expression,
      meaning: entry.intended_meaning.en ?? "",
      example: entry.example,
    })),
  };
  model.matchMisread(request, budget).then(
    (answer) => host.guard(segment_id, "misread", () => settle(answer)),
    (error) => host.guard(segment_id, "misread", () => settle(null, errorCode(error))),
  );
}

/**
 * F4 and F5 (7.6): somebody else's sentence, explained to this session's user. The company's
 * glossary answers at once. Else, when the words fit approved catalogue entries, the model says
 * whether one is meant; else it looks for an expression to explain. One model call and one card
 * at most, within the listener deadline.
 */
export function explainListener(
  host: FastPathHost,
  heard: Heard,
  update: TranscriptUpdate,
  earlier: HistorySentence[],
): void {
  const { userId, settings, model } = host.context;
  const { pack } = host;
  const { segment_id, source, speaker_label, text, language } = update;
  const listener = pack.participants.find((p) => p.user_id === userId);
  if (!listener || heard.helped || !host.listening()) return;
  if (!looksForListenerHelp(update, listener, pack, earlier)) return;
  const trigger = endedAt(heard);
  const deadline = trigger + settings.listener_deadline_ms;
  // The gap cannot be kept in time: nothing is asked of a model.
  if (host.listened.lastAt + listenerGap(host) > deadline) return;
  const known = explanationFromGlossary(update, listener, pack, host.listened.explained);
  if (known) {
    offerListenerCard(host, known, segment_id, trigger, deadline);
    return;
  }
  const budget = deadline - Date.now();
  if (budget <= 0) {
    host.log("late_drop", { stage: "explain", segment_id, source });
    return;
  }
  const { pragmatics = [] } = host.context;
  const { explained } = host.listened;
  const candidates = misreadCandidates(update, listener, pack, pragmatics, explained);
  if (candidates.length) {
    alertMisread(host, update, listener, candidates, earlier, trigger, deadline);
    return;
  }
  const started = performance.now();
  const settle = (card: Card | null, failure?: string) => {
    const ms = Math.round(performance.now() - started);
    const outcome = failure ?? (card ? "answer" : "none");
    host.log("stage", { stage: "explain", segment_id, source, outcome, ms });
    if (host.closed || !card) return;
    const found = explanationFromModel(card, update, listener, pack, host.listened.explained);
    if (found) offerListenerCard(host, found, segment_id, trigger, deadline);
  };
  const request = {
    segment_id,
    expression: null,
    sentence: { speaker_label, text, language },
    listener_native_language: listener.native_language,
    glossary_meaning: null,
  };
  model.explain(request, budget).then(
    (card) => host.guard(segment_id, "explain", () => settle(card)),
    (error) => host.guard(segment_id, "explain", () => settle(null, errorCode(error))),
  );
}
