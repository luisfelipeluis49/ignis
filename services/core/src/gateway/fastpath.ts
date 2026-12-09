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
import type { AudioSource, Card } from "@ignis/contracts";
import { compile } from "../intelligence/compile.ts";
import {
  type ContextPack,
  decide,
  type GateResult,
  gate,
  type HistorySentence,
  type Intervention,
  type JudgeResult,
  SETTLED_MS,
  type Sentence,
  type SessionContext,
  type TranscriptUpdate,
} from "../intelligence/index.ts";
import { findPattern } from "../intelligence/matcher.ts";
import { words } from "../intelligence/text.ts";
import { errorCode } from "../log.ts";
import type { FastEvent, FastLogFields, FastStage } from "./fastlog.ts";
import { callJudge, hasOwner, sameTalk, suggestAfterHint } from "./fastpath-judge.ts";
import { explainListener } from "./fastpath-listener.ts";
import {
  endedAt,
  type FastPathContext,
  type FastPathHost,
  type Heard,
  type LiveCard,
  MAX_INTERVENTIONS,
  MAX_SHOWN_IDS,
  OWN_KEPT,
  type Pending,
  PREVIOUS,
} from "./fastpath-types.ts";
import { newId } from "./ids.ts";
import { type Listened, newListened } from "./listener.ts";

export { endedAt, type FastPathContext, type Heard };

/** Runs Tier 1 gating, Tier 2 judge escalation, and listener help for one capture stream. */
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
  private readonly host: FastPathHost;

  constructor(context: FastPathContext) {
    this.context = context;
    this.pack = context.pack;
    this.listened = context.listened ?? newListened();
    const self = this;
    this.host = {
      context: this.context,
      get pack() {
        return self.pack;
      },
      get closed() {
        return self.closed;
      },
      listened: this.listened,
      live: this.live,
      waiting: this.waiting,
      pending: this.pending,
      listening: () => this.listening(),
      show: (card, hint) => this.show(card, hint),
      record: (intervention) => this.record(intervention),
      decide: (sentence, judged, history) => this.decide(sentence, judged, history),
      guard: (segment_id, stage, run) => this.guard(segment_id, stage, run),
      log: (event, fields) => this.log(event, fields),
    };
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
    if (decided?.shown) suggestAfterHint(this.host, decided, update);

    const waiting = this.pending.get(source);
    const old = sameTalk(waiting, update);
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
      result.action === "ESCALATE" && hasOwner(this.host, update, result.reason, earlier)
        ? result.reason
        : undefined;
    const reason = own ?? old?.reason;
    if (!reason) return false;
    callJudge(this.host, heard, update, reason, old, earlier);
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
      hasOwner(this.host, update, "context", earlier);
    // 7.6: listener help only for a sentence that gets no hint.
    if (!lost) {
      explainListener(this.host, heard, update, earlier);
      return;
    }
    const old = sameTalk(this.pending.get(update.source), update);
    if (old) old.stale = true;
    callJudge(this.host, heard, update, "context", old, earlier);
  }

  private show(card: Card, hint: boolean): void {
    const ttl = this.context.settings.card_ttl_ms;
    const id = card.intervention_id;
    this.context.emit({ type: "card.shown", payload: card });
    this.rememberShown(id);
    const timer = setTimeout(() => this.clear(id), ttl);
    this.live.set(id, { timer, hint, until: Date.now() + ttl });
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
