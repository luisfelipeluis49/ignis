// What one session leaves for the slow path (AGENTS.md 7.4, 8.4, 9.1). It lives as long as the
// session, across sockets, in memory only. Each turn hands on the user's own sentence, the records
// of cards and the hints; at stop the rules that need the whole meeting (used with help, used on
// your own) run here, so that other people's sentences never leave this process, and the buffer is
// forgotten. Nothing here makes the fast path wait.
import type { ClientInfo, SessionMode } from "@ignis/contracts";
import { words as wordsOf } from "../intelligence/text.ts";
import type { Intervention } from "../intelligence/types.ts";
import { errorCode, type Log } from "../log.ts";
import { meetingProposals, shownExpressions, usedOnYourOwn } from "../memory/index.ts";
import type { LearningProposal, Utterance, WordCard } from "../memory/types.ts";
import type { ReportOwnSentence } from "../models/types.ts";
import type { Scope } from "../storage/db.ts";
import type { Storage } from "../storage/index.ts";
import type { Job, Publisher } from "../workers/queue.ts";
import { keepsText } from "./client.ts";
import { endedAt, type Heard } from "./fastpath.ts";
import type { Person } from "./participants.ts";

export interface SlowPathDeps {
  queue: Publisher;
  storage: Storage;
}

export class SessionRecord {
  private readonly deps: SlowPathDeps;
  private readonly log: Log;
  private readonly scope: Scope;
  private readonly sessionId: string;
  /** The session's user as they are now: their languages go with the report. */
  private readonly person: () => Person;
  private mode: SessionMode = "meeting";
  /** Null until a client has said what it is: nothing is kept without that (D-085). */
  private text: boolean | null = null;
  /** Wall clock, as the sentences' and cards' times are. */
  private startedAt: number | null = null;
  private said: Utterance[] = [];
  private own = new Map<string, ReportOwnSentence>();
  private interventions: Intervention[] = [];
  private finished: Promise<void> | null = null;
  private meetingId: string | null = null;
  /** The write of the session's row, once asked for. */
  private row: Promise<void> | null = null;
  private terms: { term_id: string; normalized: string }[] = [];
  private readonly termsSaid = new Set<string>();
  private readonly pending = new Set<Promise<void>>();

  constructor(deps: SlowPathDeps, log: Log, scope: Scope, sessionId: string, person: () => Person) {
    this.person = person;
    this.deps = deps;
    this.log = log;
    this.scope = scope;
    this.sessionId = sessionId;
  }

  /**
   * The client of a start. One that may not keep text settles it for the whole session, also
   * after a reconnect from another.
   */
  client(client: ClientInfo): void {
    this.text = this.text !== false && keepsText(client);
  }

  /** The first start decides the mode. */
  begin(mode: SessionMode): void {
    if (this.startedAt !== null) return;
    this.mode = mode;
    this.startedAt = Date.now();
  }

  /** Writes the session's row (11.1), once; `terms` are what to count in the user's sentences. */
  joined(meeting_id: string | null, terms: { term_id: string; normalized: string }[]): void {
    if (this.finished || this.mode !== "meeting") return;
    this.terms = terms;
    this.meetingId = meeting_id;
    this.row ??= this.deps.storage
      .forCompany(this.scope)
      .startSession({ session_id: this.sessionId, meeting_id, mode: this.mode })
      .catch((error) => this.failed(error));
  }

  /**
   * A final sentence of the session's own call audio: when and in what language only, for a marker
   * of the shared transcript (D-069). Not a colleague's relayed sentence: their own session
   * says that one.
   */
  otherSpoke(heard: Heard): void {
    const { final, segment_id, language } = heard.line;
    const meeting_id = this.meetingId;
    if (this.finished || !final || this.mode !== "meeting" || !meeting_id || !this.text) return;
    const spoken = { meeting_id, segment_id, language, at: endedAt(heard) };
    this.publishInMeeting({ ...this.base(), type: "other_spoke", spoken });
  }

  heard(heard: Heard): void {
    const { line, source, words } = heard;
    if (this.finished || !line.final) return;
    const ended_at = endedAt(heard);
    const said: Utterance = {
      segment_id: line.segment_id,
      source,
      user_id: line.speaker.user_id,
      text: line.text,
      language: line.language,
      ended_at,
    };
    this.said.push(said);
    // Only the user's own voice, on their microphone or their seat, is stored or reported (8.4).
    if (!this.isOwn(said)) return;
    const sentence = ` ${wordsOf(said.text).join(" ")} `;
    for (const term of this.terms)
      if (sentence.includes(` ${term.normalized} `)) this.termsSaid.add(term.term_id);
    this.own.set(said.segment_id, {
      segment_id: said.segment_id,
      text: said.text,
      language: said.language,
      words: words.map(({ text, confidence }) => ({ text, confidence })),
    });
    const first = words[0];
    const last = words.at(-1);
    const length = first && last ? Math.max(0, last.endMs - first.startMs) : 0;
    // Without text: no stored sentence and no shared line (D-085). The report still reads it.
    if (this.text)
      this.publishInMeeting({
        ...this.base(),
        type: "sentence",
        sentence: {
          ...said,
          ...(heard.unrecognised ? { unrecognised_command: true } : {}),
          ...(heard.recognised ? { recognised: true } : {}),
          meeting_id: this.meetingId,
          started_at: ended_at - length,
          asr_confidence: words.length
            ? words.reduce((sum, word) => sum + word.confidence, 0) / words.length
            : null,
          mode: this.mode,
        },
      });
    this.hinted(said.segment_id);
  }

  intervention(intervention: Intervention): void {
    if (this.finished) return;
    // The learning rules need every card here, in memory.
    this.interventions.push(intervention);
    // A card with no target may hold other people's words: it never leaves this process (8.4).
    if (intervention.target_user_id === null) return;
    // Without the card's quoted words, which may be a colleague's: nothing stores them (8.4).
    const { card } = intervention;
    this.publish({
      ...this.base(),
      type: "intervention",
      intervention: { ...intervention, card: card && { ...card, said: null, example: null } },
    });
    // A suggestion repeats its hint's fields and teaches nothing by itself.
    if (intervention.card) this.hinted(intervention.segment_id);
  }

  /** At stop, once: learning and the report are handed on and everything said is forgotten. */
  finish(reason = "user"): Promise<void> {
    if (this.finished) return this.finished;
    const { said, own, interventions, startedAt, mode } = this;
    this.said = [];
    this.own = new Map();
    this.interventions = [];
    let stopPublished = true;
    const handedOn =
      startedAt === null || mode !== "meeting"
        ? Promise.resolve()
        : this.stopped(said, own, interventions, startedAt).catch((error) => {
            stopPublished = false;
            this.failed(error);
          });
    // Wait for the stop job before closing the session row so a failed publish leaves ended_at
    // NULL for orphan recovery instead of permanently hiding the lost report.
    this.finished = Promise.all([
      handedOn.then(() => this.ended(reason, stopPublished)),
      ...this.pending,
    ]).then(() => {});
    return this.finished;
  }

  private async ended(reason: string, markEnded: boolean): Promise<void> {
    if (!this.row) return;
    const repo = this.deps.storage.forCompany(this.scope);
    const said = [...this.termsSaid];
    try {
      await this.row;
      if (markEnded) await repo.endSession(this.sessionId, reason);
      await repo.countTerms(said);
    } catch (error) {
      this.failed(error);
    }
  }

  private async stopped(
    said: Utterance[],
    own: Map<string, ReportOwnSentence>,
    interventions: Intervention[],
    startedAt: number,
  ): Promise<void> {
    const { user_id } = this.scope;
    let cards: WordCard[] = [];
    try {
      // Cards saved in earlier sessions; without them only "used on your own" is lost.
      cards = await this.deps.storage.forUser(this.scope).cards();
    } catch (error) {
      this.failed(error);
    }
    const proposals: LearningProposal[] = [
      ...meetingProposals(interventions, said, user_id),
      ...usedOnYourOwn(said, shownExpressions(interventions), new Date(startedAt), {
        user_id,
        cards,
      }),
    ];
    const needed = new Map<string, { expression: string; meaning: string; times: number }>();
    for (const { kind, shown, target_user_id, expression, meaning } of interventions) {
      if (kind !== "word_hint" && kind !== "asked_answer") continue;
      if (!shown || target_user_id !== user_id || !expression) continue;
      const key = expression.toLowerCase();
      const entry = needed.get(key) ?? { expression, meaning: meaning ?? "", times: 0 };
      entry.times++;
      needed.set(key, entry);
    }
    await this.deps.queue.publish({
      ...this.base(),
      type: "stopped",
      mode: "meeting",
      native_language: this.person().native_language,
      learning_language: this.person().learning_language,
      proposals,
      quotes: this.text === true,
      // The user's own sentences only.
      heard: this.text ? heardBy(interventions).filter(([segment]) => own.has(segment)) : [],
      sentences: [...own.values()],
      words_needed: [...needed.values()],
    });
  }

  /** DISCOVERED as soon as both the hint and its sentence are there. */
  private hinted(segment_id: string): void {
    const sentence = this.said.find((u) => u.segment_id === segment_id);
    if (!sentence || this.mode !== "meeting") return;
    const records = this.interventions.filter((i) => i.segment_id === segment_id);
    const proposals = meetingProposals(records, [sentence], this.scope.user_id);
    if (!proposals.length) return;
    const heard = this.text ? heardBy(records) : [];
    this.publish({ ...this.base(), type: "learning", proposals, heard });
  }

  private isOwn(said: Utterance): boolean {
    return said.source !== "system" && said.user_id === this.scope.user_id;
  }

  private base() {
    return { scope: this.scope, session_id: this.sessionId };
  }

  /** After the session's row, which says whose it is and in which meeting. */
  private publishInMeeting(job: Job): void {
    if (this.row) this.track(this.row.then(() => this.deps.queue.publish(job)));
    else this.publish(job);
  }

  private publish(job: Job): void {
    this.track(this.deps.queue.publish(job));
  }

  private track(work: Promise<void>): void {
    const tracked = work
      .catch((error) => this.failed(error))
      .finally(() => {
        this.pending.delete(tracked);
      });
    this.pending.add(tracked);
  }

  private failed(error: unknown): void {
    this.log("queue_failed", { session_id: this.sessionId, code: errorCode(error) });
  }
}

/** The words each hint answered (13.3 `said`), by segment. */
function heardBy(interventions: readonly Intervention[]): [string, string][] {
  return interventions.flatMap(({ segment_id, target_user_id, card }) =>
    target_user_id !== null && card?.said ? [[segment_id, card.said] as [string, string]] : [],
  );
}
