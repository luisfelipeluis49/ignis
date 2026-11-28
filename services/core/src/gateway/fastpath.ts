// The fast path of one capture (AGENTS.md 7.2, 7.6, 9.3): partials and finals go to the gate, finals
// the gate escalates go to the judge, and a card goes to the session's user when they are its
// target. The gate and its cards never wait for a model: model calls are started and left.
//
// System audio (the far end of a desktop call) is never the user's own word: it gets no gate card
// and no hint, and only "I did not understand" (7.1 case 9) goes to the judge; any other of its
// sentences may be explained to the user as a listener (7.6). "room" audio reaches a fast path
// only as its user's claimed seat (room.ts), and only a card for that user is kept.
//
// Everything said here is held in memory only and forgotten when the capture ends (8.4). Of other
// people's sentences only the judge's window of six is kept (record.ts keeps the session's).
import type {
  AudioSource,
  Card,
  Profile,
  ServerEvent,
  TranscriptLinePayload,
} from "@ignis/contracts";
import type { AsrWord } from "../asr/types.ts";
import { compile } from "../intelligence/compile.ts";
import {
  type ContextPack,
  type DecisionSettings,
  decide,
  type EscalationReason,
  type Explanation,
  explanationFromGlossary,
  explanationFromModel,
  type GateResult,
  gate,
  type HistorySentence,
  type Intervention,
  type JudgeRequest,
  type JudgeResult,
  keepSuggestion,
  listenerIntervention,
  looksForListenerHelp,
  type MisreadCandidate,
  type MisreadResult,
  misreadCandidates,
  misreadExplanation,
  type Participant,
  type PragmaticEntry,
  SETTLED_MS,
  type Sentence,
  type SessionContext,
  spokenLanguage,
  type TranscriptUpdate,
  wantsSuggestion,
} from "../intelligence/index.ts";
import { findPattern } from "../intelligence/matcher.ts";
import { words } from "../intelligence/text.ts";
import { errorCode } from "../log.ts";
import type { ModelPort } from "../models/types.ts";
import type { FastEvent, FastLog, FastLogFields, FastStage } from "./fastlog.ts";
import { newId } from "./ids.ts";
import { type Listened, newListened } from "./listener.ts";

/** The judge's window (7.2), and all that is kept of other people. */
const PREVIOUS = 6;
/** The cooldown looks at the user's own last two sentences (7.2), however long ago. */
const OWN_KEPT = 2;
/** A judge slower than the talk must not make the text grow for ever. */
const MAX_FOLDED = 2;
const MAX_INTERVENTIONS = 200;
/** The judge reads the glossary's first terms (the pack ranks them); the gate has them all. */
const MAX_JUDGE_TERMS = 200;
/** Ids remembered for card.feedback. */
const MAX_SHOWN_IDS = 500;
/** A timer may fire a little before its time. */
const TIMER_SLACK_MS = 5;

export interface FastPathContext {
  sessionId: string;
  userId: string;
  profile: Profile;
  pack: ContextPack;
  model: ModelPort;
  settings: DecisionSettings;
  log: FastLog;
  /** To the session's own socket. */
  emit(event: Pick<ServerEvent, "type" | "payload">): void;
  /** Ids of the cards shown in this session, for card.feedback. It outlives the capture. */
  shown: Set<string>;
  /** Every record, shown or dropped, for the slow path. */
  recorded?(intervention: Intervention): void;
  /** Approved catalogue entries, for misreading alerts (F5). Without them there are none. */
  pragmatics?: readonly PragmaticEntry[];
  /** What this listener has had in this session. It outlives the capture, like `shown`. */
  listened?: Listened;
  /** Whether the room is interpreting: no hints then (7.9). */
  interpreting?(): boolean;
  /** Quiet time after a partial before re-checking end-of-sentence switches (defaults to SETTLED_MS). */
  settleMs?: number;
}

/** One transcript of one source, as the recogniser gave it. */
export interface Heard {
  line: TranscriptLinePayload;
  source: AudioSource;
  words: AsrWord[];
  /** A colleague's sentence that got a hint, or may get one: no listener help (7.6). */
  helped?: boolean;
  /** Said to Ignis about itself: no hint (7.9). */
  command?: boolean;
  /** Names Ignis and was not understood: kept with its owner's own sentence (7.9). */
  unrecognised?: boolean;
  /** Attributed by recognising the person's voice (D-056): taken back with their consent. */
  recognised?: boolean;
  /** How long ago the audio at this offset arrived; undefined when it cannot be traced. */
  ago(endMs: number): number | undefined;
  /**
   * The sentence's audio, while it is still held and only for voice recognition (D-056); call it
   * at once. Absent unless the source keeps audio.
   */
  audio?: () => Uint8Array | null;
}

interface LiveCard {
  timer: ReturnType<typeof setTimeout>;
  /** A word hint or an asked answer, which a listener card never covers. */
  hint: boolean;
  until: number;
}

/** A judge call in flight, or text carried to the next one. */
interface Pending {
  speaker: string;
  language: TranscriptLinePayload["language"];
  reason: EscalationReason;
  parts: { segment_id: string; text: string }[];
  stale: boolean;
}

const bare = (word: string) => word.toLowerCase().replace(/[^\p{L}\p{N}-]+/gu, "");

/**
 * When the audio of a word (the last one said, by default) ended, on the wall clock; now when
 * that cannot be known. The deadlines count from here.
 */
export function endedAt(heard: Heard, said?: string | null): number {
  const wanted = said && bare(said.split(" ").at(-1) ?? "");
  const word = wanted ? heard.words.findLast((w) => bare(w.text) === wanted) : undefined;
  const end = (word ?? heard.words.at(-1))?.endMs;
  return Date.now() - ((end === undefined ? undefined : heard.ago(end)) ?? 0);
}

export class FastPath {
  private readonly context: FastPathContext;
  /** Replaced when somebody of the meeting joins or leaves; never changed in place. */
  private pack: ContextPack;
  private history: HistorySentence[] = [];
  private interventions: Intervention[] = [];
  /** A gate card found on a partial, kept until the segment's final. */
  private readonly fired = new Map<string, { gate: GateResult; at: number }>();
  /** Per-segment timers that re-check an unsettled partial once speech pauses (issue #22). */
  private readonly settling = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly finished = new Set<string>();
  private readonly pending = new Map<AudioSource, Pending>();
  /** Cards on screen, with the timer that clears each and when it will. */
  private readonly live = new Map<string, LiveCard>();
  /** Listener cards waiting for the screen or the gap. */
  private readonly waiting = new Set<ReturnType<typeof setTimeout>>();
  private readonly listened: Listened;
  /** Off until the plan says the company has listener help and time is left (D-042). */
  private listening: () => boolean = () => false;
  private closed = false;

  constructor(context: FastPathContext) {
    this.context = context;
    this.pack = context.pack;
    this.listened = context.listened ?? newListened();
  }

  /** Whether listener help may be looked for and shown, asked each time. */
  listen(allowed: () => boolean): void {
    this.listening = allowed;
  }

  repack(pack: ContextPack): void {
    this.pack = pack;
  }

  /** True when the sentence got a hint or an answer, or the judge may still give it one. */
  hear(heard: Heard): boolean {
    const { line, source } = heard;
    const { segment_id, final } = line;
    // Each segment is finished once.
    if (this.closed || this.finished.has(segment_id)) return false;
    const update: TranscriptUpdate = {
      segment_id,
      session_id: this.context.sessionId,
      source,
      user_id: line.speaker.user_id,
      speaker_label: line.speaker.label,
      final,
      text: line.text,
      language: line.language,
      words: heard.words,
      // The recogniser port says nothing of the silence after the last word.
      silence_ms: 0,
    };
    if (source === "system") {
      if (final) this.hearSystem(heard, update);
      return false;
    }
    this.clearSettle(segment_id);
    const started = performance.now();
    const result = gate(update, this.pack);
    if (final || result.action === "FIRE")
      this.log("stage", {
        stage: "gate",
        segment_id,
        source,
        outcome: result.action,
        ms: Math.round(performance.now() - started),
      });
    if (result.action === "FIRE" && !this.fired.has(segment_id))
      this.fired.set(segment_id, { gate: result, at: endedAt(heard, result.card.said) });
    const fired = this.fired.get(segment_id);
    // `decide()` answers once per segment, so a later update cannot show a second card.
    if (fired)
      this.decide(
        { ...update, meeting_id: null, gate: fired.gate, trigger_at: fired.at },
        null,
        this.history,
      );
    if (!final) {
      if (!fired) this.scheduleSettle(heard, update);
      return false;
    }
    const judged = this.finish(heard, update, result, fired !== undefined);
    return judged || this.interventions.some((i) => i.segment_id === segment_id);
  }

  private clearSettle(segment_id: string): void {
    const timer = this.settling.get(segment_id);
    if (!timer) return;
    clearTimeout(timer);
    this.settling.delete(segment_id);
  }

  /** Re-runs the gate after a quiet pause so a switched word at the end of a partial fires sooner. */
  private scheduleSettle(heard: Heard, update: TranscriptUpdate): void {
    const { segment_id, source } = update;
    const wait = this.context.settleMs ?? SETTLED_MS;
    const timer = setTimeout(() => {
      this.settling.delete(segment_id);
      if (this.closed || this.finished.has(segment_id) || this.fired.has(segment_id)) return;
      const settledUpdate: TranscriptUpdate = { ...update, silence_ms: SETTLED_MS };
      const started = performance.now();
      const result = gate(settledUpdate, this.pack);
      if (result.action !== "FIRE") return;
      this.log("stage", {
        stage: "gate",
        segment_id,
        source,
        outcome: result.action,
        ms: Math.round(performance.now() - started),
      });
      const at = endedAt(heard, result.card.said);
      this.fired.set(segment_id, { gate: result, at });
      this.decide(
        { ...settledUpdate, meeting_id: null, gate: result, trigger_at: at },
        null,
        this.history,
      );
    }, wait);
    this.settling.set(segment_id, timer);
  }

  /** Ends the path: cards are cleared and everything said is forgotten. */
  close(): void {
    if (this.closed) return;
    for (const id of [...this.live.keys()]) this.clear(id);
    for (const timer of this.waiting) clearTimeout(timer);
    this.waiting.clear();
    for (const timer of this.settling.values()) clearTimeout(timer);
    this.settling.clear();
    this.closed = true;
    this.history = [];
    this.interventions = [];
    this.fired.clear();
    this.finished.clear();
    this.pending.clear();
  }

  /** True when a judge call was started. */
  private finish(
    heard: Heard,
    update: TranscriptUpdate,
    result: GateResult,
    fired: boolean,
  ): boolean {
    const { segment_id, source } = update;
    this.finished.add(segment_id);
    this.fired.delete(segment_id);
    const earlier = [...this.history];
    this.remember(update);
    const decided = this.interventions.find((i) => i.segment_id === segment_id);
    // A hint from a partial waited for the whole sentence.
    if (decided?.shown) this.suggest(decided, update);

    const waiting = this.pending.get(source);
    const old = this.sameTalk(waiting, update);
    // Carried text goes into the very next sentence or not at all.
    if (waiting?.stale) this.pending.delete(source);
    if (old) {
      old.stale = true;
      this.pending.delete(source);
    }
    // This sentence has its card: the older text waits for the next call.
    if (fired || decided) {
      if (old) this.pending.set(source, { ...old });
      return false;
    }
    const own =
      result.action === "ESCALATE" && this.hasOwner(update, result.reason, earlier)
        ? result.reason
        : undefined;
    const reason = own ?? old?.reason;
    if (!reason) return false;
    this.call(heard, update, reason, old, earlier);
    return true;
  }

  /**
   * A finished sentence of system audio. Unless it says that something was not understood it is
   * only context: it is not judged, not folded into a call, and leaves the call in flight alone.
   */
  private hearSystem(heard: Heard, update: TranscriptUpdate): void {
    this.finished.add(update.segment_id);
    const earlier = [...this.history];
    this.remember(update);
    const said = words(update.text);
    const patterns = compile(this.pack).not_understood.get(update.language) ?? [];
    const lost =
      patterns.some((pattern) => findPattern(pattern, said)) &&
      this.hasOwner(update, "context", earlier);
    // 7.6: listener help only for a sentence that gets no hint.
    if (!lost) {
      this.explain(heard, update, earlier);
      return;
    }
    const old = this.sameTalk(this.pending.get(update.source), update);
    if (old) old.stale = true;
    this.call(heard, update, "context", old, earlier);
  }

  /**
   * F4 and F5 (7.6): somebody else's sentence, explained to this session's user. The company's
   * glossary answers at once. Else, when the words fit approved catalogue entries, the model says
   * whether one is meant; else it looks for an expression to explain. One model call and one card
   * at most, within the listener deadline.
   */
  private explain(heard: Heard, update: TranscriptUpdate, earlier: HistorySentence[]): void {
    const { userId, settings, model } = this.context;
    const { pack } = this;
    const { segment_id, source, speaker_label, text, language } = update;
    const listener = pack.participants.find((p) => p.user_id === userId);
    if (!listener || heard.helped || !this.listening()) return;
    if (!looksForListenerHelp(update, listener, pack, earlier)) return;
    const trigger = endedAt(heard);
    const deadline = trigger + settings.listener_deadline_ms;
    // The gap cannot be kept in time: nothing is asked of a model.
    if (this.listened.lastAt + this.gap() > deadline) return;
    const known = explanationFromGlossary(update, listener, pack, this.listened.explained);
    if (known) {
      this.offer(known, segment_id, trigger, deadline);
      return;
    }
    const budget = deadline - Date.now();
    if (budget <= 0) {
      this.log("late_drop", { stage: "explain", segment_id, source });
      return;
    }
    const { pragmatics = [] } = this.context;
    const { explained } = this.listened;
    const candidates = misreadCandidates(update, listener, pack, pragmatics, explained);
    if (candidates.length) {
      this.alert(update, listener, candidates, earlier, trigger, deadline);
      return;
    }
    const started = performance.now();
    const settle = (card: Card | null, failure?: string) => {
      const ms = Math.round(performance.now() - started);
      const outcome = failure ?? (card ? "answer" : "none");
      this.log("stage", { stage: "explain", segment_id, source, outcome, ms });
      if (this.closed || !card) return;
      const found = explanationFromModel(card, update, listener, pack, this.listened.explained);
      if (found) this.offer(found, segment_id, trigger, deadline);
    };
    const request = {
      segment_id,
      expression: null,
      sentence: { speaker_label, text, language },
      listener_native_language: listener.native_language,
      glossary_meaning: null,
    };
    model.explain(request, budget).then(
      (card) => this.guard(segment_id, "explain", () => settle(card)),
      (error) => this.guard(segment_id, "explain", () => settle(null, errorCode(error))),
    );
  }

  /** F5: the model chooses among the candidates or none; the card is the catalogue's. */
  private alert(
    update: TranscriptUpdate,
    listener: Participant,
    candidates: readonly MisreadCandidate[],
    earlier: readonly HistorySentence[],
    trigger: number,
    deadline: number,
  ): void {
    const { settings, model } = this.context;
    const { segment_id, source, speaker_label, text, language } = update;
    const budget = deadline - Date.now();
    if (budget <= 0) {
      this.log("late_drop", { stage: "misread", segment_id, source });
      return;
    }
    const started = performance.now();
    const settle = (answer: MisreadResult | null, failure?: string) => {
      const ms = Math.round(performance.now() - started);
      const given = answer ? (answer.match === null ? "none" : "answer") : "no_answer";
      this.log("stage", { stage: "misread", segment_id, source, outcome: failure ?? given, ms });
      if (this.closed) return;
      if (!answer) {
        if (ms >= budget - TIMER_SLACK_MS)
          this.log("late_drop", { stage: "misread", segment_id, source });
        return;
      }
      const found = answer.match === null ? undefined : candidates[answer.match];
      const threshold = settings.thresholds.misread_risk ?? settings.default_threshold;
      if (!found || answer.confidence < threshold) return;
      this.offer(misreadExplanation(found, listener), segment_id, trigger, deadline);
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
      (answer) => this.guard(segment_id, "misread", () => settle(answer)),
      (error) => this.guard(segment_id, "misread", () => settle(null, errorCode(error))),
    );
  }

  /**
   * Shows a listener card when the screen has no word hint and the gap has passed; waits for
   * both up to the deadline, then drops it. It does not count for the hints' cooldown.
   */
  private offer(found: Explanation, segment_id: string, trigger: number, deadline: number): void {
    if (this.closed || !this.listening()) return;
    if (found.keys.some((key) => this.listened.explained.has(key))) return;
    const now = Date.now();
    const hints = [...this.live.values()].filter((card) => card.hint).map((card) => card.until);
    const free = Math.max(this.listened.lastAt + this.gap(), ...hints);
    if (free > now && free <= deadline) {
      const timer = setTimeout(() => {
        this.waiting.delete(timer);
        this.guard(segment_id, "explain", () => this.offer(found, segment_id, trigger, deadline));
      }, free - now);
      this.waiting.add(timer);
      return;
    }
    const { sessionId, userId, settings } = this.context;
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
    this.record(intervention);
    const { intervention_id, kind, signal, tier, latency_ms, card } = intervention;
    const fields = { intervention_id, segment_id, kind, signal, tier };
    this.log("intervention", { ...fields, outcome: dropped ?? "shown", ms: latency_ms });
    if (dropped) this.log("late_drop", fields);
    if (!card) return;
    for (const key of found.keys) this.listened.explained.add(key);
    this.listened.lastAt = now;
    this.show(card, false);
    this.log("stage", { stage: "delivery", segment_id, intervention_id, ms: latency_ms });
  }

  private gap(): number {
    return this.context.settings.listener_min_gap_ms ?? 8000;
  }

  private show(card: Card, hint: boolean): void {
    const ttl = this.context.settings.card_ttl_ms;
    const id = card.intervention_id;
    this.context.emit({ type: "card.shown", payload: card });
    this.rememberShown(id);
    const timer = setTimeout(() => this.clear(id), ttl);
    this.live.set(id, { timer, hint, until: Date.now() + ttl });
  }

  /** 9.3: a newer sentence of the same person makes the call in flight stale and takes its text. */
  private sameTalk(waiting: Pending | undefined, update: TranscriptUpdate): Pending | undefined {
    return waiting?.speaker === update.speaker_label && waiting.language === update.language
      ? waiting
      : undefined;
  }

  private call(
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
    this.judge(call, { ...update, trigger_at: endedAt(heard) }, earlier);
  }

  /**
   * 7.3: the judge sees only sentences a card could belong to. A person's own microphone, when
   * they are learning the language or ask how to say something; of unidentified speech only what
   * needs context, whose card goes to the learner who spoke before.
   */
  private hasOwner(
    update: TranscriptUpdate,
    reason: EscalationReason,
    earlier: readonly HistorySentence[],
  ): boolean {
    const spoken = spokenLanguage(update.text, update.language, this.pack);
    const learner = (user_id: string | null, language: string) =>
      this.pack.participants.some(
        (p) => p.user_id === user_id && p.on_ignis && p.learning_language === language,
      );
    if (update.user_id !== null)
      return reason === "asking_phrase" || learner(update.user_id, spoken);
    // The learner must have spoken within the judge's window, not long before.
    const recent = earlier.slice(-PREVIOUS);
    return reason === "context" && recent.some((s) => learner(s.user_id, s.language));
  }

  private judge(
    call: Pending,
    update: TranscriptUpdate & { trigger_at: number },
    earlier: readonly HistorySentence[],
  ): void {
    const { settings, model } = this.context;
    const { pack } = this;
    const { segment_id, source } = update;
    // What is left of the hint's deadline (7.2).
    const budget = settings.hint_deadline_ms - (Date.now() - update.trigger_at);
    if (budget <= 0) {
      this.log("late_drop", { stage: "judge", segment_id, source });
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
    this.pending.set(source, call);
    const started = performance.now();
    const settle = (answer: JudgeResult | null, failure?: string) => {
      if (this.pending.get(source) === call) this.pending.delete(source);
      const ms = Math.round(performance.now() - started);
      let outcome = failure ?? (answer ? "answer" : "no_answer");
      if (call.stale) outcome = "stale";
      this.log("stage", { stage: "judge", segment_id, source, outcome, ms });
      if (this.closed || call.stale) return;
      if (!answer) {
        // A model gives up at its deadline: a card it might have had is late.
        if (ms >= budget - TIMER_SLACK_MS)
          this.log("late_drop", { stage: "judge", segment_id, source });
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
      const hint = this.decide(sentence, allowed ? answer : null, earlier);
      if (hint?.shown) this.suggest(hint, sentence);
    };
    model.judge(request, budget).then(
      (answer) => this.guard(segment_id, "judge", () => settle(answer)),
      (error) => this.guard(segment_id, "judge", () => settle(null, errorCode(error))),
    );
  }

  /** Records what `decide()` says and shows the card; returns the new intervention. */
  private decide(
    sentence: Sentence,
    judged: JudgeResult | null,
    history: readonly HistorySentence[],
  ): Intervention | undefined {
    const { sessionId, userId, profile, settings } = this.context;
    const { pack } = this;
    const ctx: SessionContext = {
      now: Date.now,
      newId,
      session_id: sessionId,
      mode: "meeting",
      profile,
      pack,
      settings,
      history,
      interventions: this.interventions,
      interpreter_on: this.context.interpreting?.() === true,
    };
    const [intervention] = decide(sentence, judged, ctx);
    if (!intervention) return undefined;
    // In a room, what is not this person's is nobody's: not shown, not recorded (7.3, 8.5).
    if (sentence.source === "room" && intervention.target_user_id !== userId) return undefined;
    this.record(intervention);
    const { intervention_id, segment_id, kind, signal, tier, latency_ms, card } = intervention;
    const fields = { intervention_id, segment_id, kind, signal, tier, source: sentence.source };
    const outcome = intervention.dropped_reason ?? "shown";
    this.log("intervention", { ...fields, outcome, ms: latency_ms });
    if (intervention.dropped_reason === "late_drop") this.log("late_drop", fields);
    // 13.2: to the card's targets only. This socket is the session user's.
    if (card?.targets.includes(userId)) {
      // A listener card never covers a word hint (7.6).
      for (const [id, other] of this.live) if (!other.hint) this.clear(id);
      this.show(card, true);
      this.log("stage", {
        stage: "delivery",
        segment_id,
        intervention_id,
        ms: Date.now() - sentence.trigger_at,
      });
    }
    return intervention;
  }

  /** F7: asked for after the hint; nothing waits for it. */
  private suggest(hint: Intervention, sentence: TranscriptUpdate): void {
    const { model, userId, settings } = this.context;
    const { pack } = this;
    const { segment_id, text, language } = sentence;
    // Only the person's own words are put right, and not their "what do you mean?".
    if (sentence.user_id !== userId || hint.target_user_id !== userId) return;
    if (hint.signal === "not_understood" || !hint.expression) return;
    if (!wantsSuggestion(hint, text)) return;
    const started = performance.now();
    const settle = (answer: string | null, failure?: string) => {
      const ms = Math.round(performance.now() - started);
      // Too late once the hint has left the screen.
      const gone = this.closed || !this.live.has(hint.intervention_id);
      const kept = gone ? null : keepSuggestion(answer, text, language, pack);
      const outcome = failure ?? (gone ? "late" : kept ? "shown" : "none");
      this.log("stage", { stage: "suggest", segment_id, outcome, ms });
      if (!kept) return;
      const intervention_id = newId("int");
      const now = Date.now();
      this.record({
        ...hint,
        intervention_id,
        kind: "suggestion",
        latency_ms: ms,
        created_at: new Date(now).toISOString(),
        card: null,
      });
      this.context.emit({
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
      (answer) => this.guard(segment_id, "suggest", () => settle(answer)),
      (error) => this.guard(segment_id, "suggest", () => settle(null, errorCode(error))),
    );
  }

  /** Nothing thrown after a model call may go unhandled, where it would be printed. */
  private guard(segment_id: string, stage: FastStage, run: () => void): void {
    try {
      run();
    } catch (error) {
      this.log("stage", { stage, segment_id, outcome: errorCode(error) });
    }
  }

  private clear(intervention_id: string): void {
    const card = this.live.get(intervention_id);
    if (!card) return;
    clearTimeout(card.timer);
    this.live.delete(intervention_id);
    this.context.emit({ type: "card.cleared", payload: { intervention_id } });
  }

  private remember(update: TranscriptUpdate): void {
    const { segment_id, source, user_id, speaker_label, text, language } = update;
    const sentence = { segment_id, source, user_id, speaker_label, text, language };
    const all = [...this.history, { ...sentence, ended_at: Date.now() }];
    const kept = new Set([
      ...all.slice(-PREVIOUS),
      ...all.filter((s) => s.user_id === this.context.userId).slice(-OWN_KEPT),
    ]);
    this.history = all.filter((s) => kept.has(s));
  }

  private record(intervention: Intervention): void {
    this.context.recorded?.(intervention);
    this.interventions.push(intervention);
    if (this.interventions.length > MAX_INTERVENTIONS) this.interventions.shift();
  }

  private rememberShown(intervention_id: string): void {
    const { shown } = this.context;
    shown.add(intervention_id);
    if (shown.size > MAX_SHOWN_IDS) shown.delete(shown.values().next().value as string);
  }

  private log(event: FastEvent, fields: FastLogFields): void {
    this.context.log(event, { session_id: this.context.sessionId, ...fields });
  }
}
