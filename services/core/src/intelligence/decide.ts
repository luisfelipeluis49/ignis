// What is shown, to whom, and what is held back (AGENTS.md 7.2, 7.3, 7.8). Pure: reads the
// context, changes nothing, and returns the record of the card whether it is shown or dropped.
import type { Card, CardCandidate, Language, Signal } from "@ignis/contracts";
import { compile } from "./compile.ts";
import { askingIn, spokenLanguage } from "./gate.ts";
import { findPattern } from "./matcher.ts";
import { words } from "./text.ts";
import type {
  CardDraft,
  DroppedReason,
  HistorySentence,
  Intervention,
  JudgeResult,
  JudgeSignal,
  Participant,
  Sentence,
  SessionContext,
} from "./types.ts";

/** Cards someone asked for: no cooldown, and shown whatever the conversation is about. */
const ASKED: ReadonlySet<Signal> = new Set(["says_unknown", "asks_partner", "asks_ignis"]);
/** Listener help and misreading alerts are decided in listener.ts. */
const LISTENER_SIGNALS: ReadonlySet<Signal> = new Set(["idiom", "term", "misread_risk"]);
/** Judge signals allowed to emit a `candidates` list when no single word is known (#21). */
export const CANDIDATE_SIGNALS: ReadonlySet<JudgeSignal> = new Set([
  "trails_off",
  "talks_around",
  "restarts",
  "says_unknown",
]);
const COOLDOWN_SENTENCES = 2;
const SERIOUS_LOOKBACK = 3;

interface Proposal {
  card: CardDraft;
  confidence: number | null;
}

interface Owner {
  participant: Participant;
  /** For "not understood": the earlier sentence the card is about. */
  about: HistorySentence | null;
}

const find = (ctx: SessionContext, user_id: string | null): Participant | undefined =>
  ctx.pack.participants.find((p) => p.user_id === user_id);

function fromJudge(sentence: Sentence, judged: JudgeResult, ctx: SessionContext): Proposal | null {
  const { signal, expression } = judged;
  const candidates =
    !expression && signal && CANDIDATE_SIGNALS.has(signal) && judged.candidates?.length
      ? judged.candidates
      : null;
  if (!judged.intervene || !signal || (!expression && !candidates)) return null;
  if (judged.owner === "listeners" || LISTENER_SIGNALS.has(signal)) return null;
  const question =
    signal === "not_understood" ? null : askingIn(sentence.text, ctx.pack, sentence.user_id);
  // The judge cannot name who was asked (7.2): the question itself does.
  const named: Signal = question?.partner
    ? "asks_partner"
    : question?.ignis
      ? "asks_ignis"
      : signal;
  const learning = find(ctx, sentence.user_id)?.learning_language;
  return {
    confidence: judged.confidence,
    card: {
      kind: question && !question.partner ? "asked_answer" : "word_hint",
      signal: named,
      expression,
      meaning: expression ? judged.meaning : null,
      language: judged.language ?? question?.wanted ?? learning ?? sentence.language,
      plain: judged.plain,
      meaning_source: null,
      example: null,
      said: null,
      candidates,
      tier: 2,
    },
  };
}

/** The learner whose earlier sentence was not understood: never the one saying so. */
function notUnderstood(sentence: Sentence, ctx: SessionContext): Owner | null {
  for (let i = ctx.history.length - 1; i >= 0; i--) {
    const earlier = ctx.history[i] as HistorySentence;
    if (earlier.segment_id === sentence.segment_id) continue;
    const speaker = find(ctx, earlier.user_id);
    if (
      speaker &&
      speaker.user_id !== sentence.user_id &&
      speaker.learning_language === earlier.language
    )
      return { participant: speaker, about: earlier };
  }
  return null;
}

/** 7.3: whose word is it. */
function ownerOf(sentence: Sentence, card: CardDraft, ctx: SessionContext): Owner | null {
  if (card.signal === "not_understood") return notUnderstood(sentence, ctx);
  const asked = ASKED.has(card.signal);
  const speaker = find(ctx, sentence.user_id);
  const spoken = spokenLanguage(sentence.text, sentence.language, ctx.pack);
  const learns = (p: Participant) => p.learning_language === spoken;
  // 1. A person's own microphone is theirs, for certain. A hint is for a learner of the language.
  if (sentence.source === "mic" && sentence.user_id !== null)
    return speaker && (asked || learns(speaker)) ? { participant: speaker, about: null } : null;
  // 2. An identified speaker who is learning the language spoken.
  if (speaker && (asked || learns(speaker))) return { participant: speaker, about: null };
  // 3. A word from their own language, when exactly one participant learns the one spoken.
  if (card.signal !== "code_switch") return null;
  const learners = ctx.pack.participants.filter(learns);
  const only = learners.length === 1 ? learners[0] : undefined;
  return only ? { participant: only, about: null } : null;
}

/**
 * Suppresses `used_as_is` terms; for `candidates`-only cards, filters out any `used_as_is`
 * candidate individually (0 remaining -> drop; 1 remaining -> promote to `expression`).
 */
function applyUsedAsIs(
  card: CardDraft,
  ctx: SessionContext,
): { card: CardDraft; dropped: boolean } {
  const asIs = new Set(
    ctx.pack.terms
      .filter((term) => term.kind === "used_as_is")
      .map((term) => words(term.surface).join(" ")),
  );
  if ([card.expression, card.said].some((text) => text !== null && asIs.has(words(text).join(" "))))
    return { card, dropped: true };
  if (!card.expression && card.candidates?.length) {
    const remaining = card.candidates.filter((c) => !asIs.has(words(c.expression).join(" ")));
    if (remaining.length === 0) return { card, dropped: true };
    if (remaining.length === 1) {
      const [only] = remaining as [CardCandidate];
      return {
        card: { ...card, expression: only.expression, meaning: only.meaning, candidates: null },
        dropped: false,
      };
    }
    if (remaining.length < card.candidates.length)
      return { card: { ...card, candidates: remaining }, dropped: false };
  }
  return { card, dropped: false };
}

function onCooldown(owner: string, sentence: Sentence, ctx: SessionContext): boolean {
  const recent = new Set(
    ctx.history
      .filter((h) => h.user_id === owner && h.segment_id !== sentence.segment_id)
      .slice(-COOLDOWN_SENTENCES)
      .map((h) => h.segment_id),
  );
  return ctx.interventions.some(
    (i) =>
      i.shown &&
      i.target_user_id === owner &&
      (i.kind === "word_hint" || i.kind === "asked_answer") &&
      recent.has(i.segment_id),
  );
}

/** 7.2: personal or serious talk. The judge sees most of it; the plain cases are held here. */
export function serious(
  sentence: { text: string },
  ctx: Pick<SessionContext, "pack" | "history">,
): boolean {
  const { serious: patterns } = compile(ctx.pack);
  return [...ctx.history.slice(-SERIOUS_LOOKBACK), sentence].some(({ text }) => {
    const said = words(text);
    return patterns.some((pattern) => findPattern(pattern, said));
  });
}

const contains = (text: string, expression: string): boolean =>
  ` ${words(text).join(" ")} `.includes(` ${words(expression).join(" ")} `);

/**
 * At most one card per segment: call it on a partial whose gate FIREs, and again on the final
 * with `judged` for an escalated sentence. An empty list means there was nothing to say.
 */
export function decide(
  sentence: Sentence,
  judged: JudgeResult | null,
  ctx: SessionContext,
): Intervention[] {
  // Practice has no hints (7.5).
  if (ctx.mode === "practice") return [];
  if (ctx.interventions.some((i) => i.segment_id === sentence.segment_id)) return [];
  const proposal: Proposal | null =
    sentence.gate.action === "FIRE"
      ? { card: sentence.gate.card, confidence: null }
      : judged
        ? fromJudge(sentence, judged, ctx)
        : null;
  if (!proposal || (!proposal.card.expression && !proposal.card.candidates?.length)) return [];
  const { card, confidence } = proposal;
  const asked = ASKED.has(card.signal);
  // The speaker was thinking and found the word within the sentence (7.2).
  if (card.tier === 2 && !asked && card.signal !== "not_understood") {
    const selfRecovered = card.expression
      ? contains(sentence.text, card.expression)
      : (card.candidates?.some((c) => contains(sentence.text, c.expression)) ?? false);
    if (selfRecovered) return [];
  }
  if (!asked && serious(sentence, ctx)) return [];

  const owner = ownerOf(sentence, card, ctx);
  const target = owner?.participant.on_ignis ? owner.participant : null;
  const language: Language = owner?.about?.language ?? card.language;
  const now = ctx.now();
  const latency = Math.max(0, now - sentence.trigger_at);
  const { settings } = ctx;

  const { card: resolved, dropped: asIsDropped } = applyUsedAsIs(card, ctx);

  const dropped = ((): DroppedReason | null => {
    if (!target) return "no_owner";
    if (ctx.interpreter_on) return "interpreter";
    if (asIsDropped) return "used_as_is";
    const threshold = settings.thresholds[resolved.signal] ?? settings.default_threshold;
    if (confidence !== null && confidence < threshold) return "below_threshold";
    if (!asked && onCooldown(target.user_id, sentence, ctx)) return "cooldown";
    if (latency > settings.hint_deadline_ms) return "late_drop";
    return null;
  })();

  const intervention_id = ctx.newId("int");
  const shown = dropped === null;
  const wire: Card | null =
    shown && target
      ? {
          ...resolved,
          language,
          intervention_id,
          targets: [target.user_id],
          expires_at: new Date(now + settings.card_ttl_ms).toISOString(),
        }
      : null;
  return [
    {
      intervention_id,
      session_id: sentence.session_id,
      segment_id: sentence.segment_id,
      kind: resolved.kind,
      signal: resolved.signal,
      target_user_id: target?.user_id ?? null,
      expression: resolved.expression,
      meaning: resolved.meaning,
      plain: resolved.plain,
      tier: resolved.tier,
      latency_ms: latency,
      shown,
      dropped_reason: dropped,
      created_at: new Date(now).toISOString(),
      card: wire,
    },
  ];
}
