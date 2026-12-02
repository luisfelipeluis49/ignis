// Shared types, constants, timing helpers, and host interface for the fast path (AGENTS.md 7.2, 7.6, 9.3).
import type {
  AudioSource,
  Card,
  Profile,
  ServerEvent,
  TranscriptLinePayload,
} from "@ignis/contracts";
import type { AsrWord } from "../asr/types.ts";
import type {
  ContextPack,
  DecisionSettings,
  EscalationReason,
  HistorySentence,
  Intervention,
  JudgeResult,
  PragmaticEntry,
  Sentence,
} from "../intelligence/index.ts";
import type { ModelPort } from "../models/types.ts";
import type { FastEvent, FastLog, FastLogFields, FastStage } from "./fastlog.ts";
import type { Listened } from "./listener.ts";

/** The judge's window (7.2), and all that is kept of other people. */
export const PREVIOUS = 6;
/** The cooldown looks at the user's own last two sentences (7.2), however long ago. */
export const OWN_KEPT = 2;
/** A judge slower than the talk must not make the text grow for ever. */
export const MAX_FOLDED = 2;
export const MAX_INTERVENTIONS = 200;
/** The judge reads the glossary's first terms (the pack ranks them); the gate has them all. */
export const MAX_JUDGE_TERMS = 200;
/** Ids remembered for card.feedback. */
export const MAX_SHOWN_IDS = 500;
/** A timer may fire a little before its time. */
export const TIMER_SLACK_MS = 5;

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

export interface LiveCard {
  timer: ReturnType<typeof setTimeout>;
  /** A word hint or an asked answer, which a listener card never covers. */
  hint: boolean;
  until: number;
}

/** A judge call in flight, or text carried to the next one. */
export interface Pending {
  speaker: string;
  language: TranscriptLinePayload["language"];
  reason: EscalationReason;
  parts: { segment_id: string; text: string }[];
  stale: boolean;
}

export interface FastPathHost {
  readonly context: FastPathContext;
  readonly pack: ContextPack;
  readonly closed: boolean;
  readonly listened: Listened;
  readonly live: Map<string, LiveCard>;
  readonly waiting: Set<ReturnType<typeof setTimeout>>;
  readonly pending: Map<AudioSource, Pending>;
  listening(): boolean;
  show(card: Card, hint: boolean): void;
  record(intervention: Intervention): void;
  decide(
    sentence: Sentence,
    judged: JudgeResult | null,
    history: readonly HistorySentence[],
  ): Intervention | undefined;
  guard(segment_id: string, stage: FastStage, run: () => void): void;
  log(event: FastEvent, fields: FastLogFields): void;
}

export const bare = (word: string): string => word.toLowerCase().replace(/[^\p{L}\p{N}-]+/gu, "");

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
