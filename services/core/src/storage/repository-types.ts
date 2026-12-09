// Types, interface, and shared scoped helpers for one person's data repository (AGENTS.md 8.4, 11.3).
import type {
  FeedbackVerdict,
  GuestLine,
  Language,
  LearningState,
  ReportBody,
  ReportMistake,
  SessionMode,
  Signal,
} from "@ignis/contracts";
import type { Intervention } from "../intelligence/types.ts";
import type { LearningProposal, Utterance, WordCard } from "../memory/types.ts";
import type { Tx } from "./db.ts";

/** A finished sentence to keep. `started_at` and `ended_at` are epoch milliseconds. */
export interface SentenceToStore extends Utterance {
  started_at: number;
  asr_confidence: number | null;
  speaker_label?: string | null;
  meeting_id?: string | null;
  /** "meeting" when absent. Both are kept for the same days (D-031). */
  mode?: SessionMode;
  /** Names Ignis and was not understood (7.9): its owner's own data, kept like any sentence. */
  unrecognised_command?: boolean;
  /**
   * This person's voice, recognised in call audio or a room with their consent (D-056): kept for
   * them only while the consent stands.
   */
  recognised?: boolean;
}

export interface StoredSentence extends Utterance {
  user_id: string;
  started_at: number;
  asr_confidence: number | null;
  mode: SessionMode;
}

export interface WordMoment {
  session_id: string;
  segment_id: string;
  expression: string;
  meaning: string | null;
  language: Language;
  signal: Signal;
  heard: string | null;
  at: string;
}

export interface ReportSummary {
  report_id: string;
  session_id: string;
  created_at: string;
}

export interface StoredReport extends ReportSummary {
  body: ReportBody;
}

/** What is kept of a practice scene (7.5): no line anybody said. */
export interface SceneSummary {
  session_id: string;
  language: Language;
  person_name: string;
  person_role: string;
  topic_id: string;
  /** The target expressions. */
  targets: string[];
}

export interface Repository {
  /**
   * Keeps one sentence of the user's own microphone, and refuses any other (`not_own`). With a
   * retention of 0 days nothing is written ("not_stored").
   */
  saveSentence(session_id: string, sentence: SentenceToStore): Promise<"stored" | "not_stored">;
  /** Those of these sentences that withdrawing voice consent has taken back (D-065). */
  forgotten(segment_ids: readonly string[]): Promise<Set<string>>;
  /** The user's unexpired sentences of one session, oldest first. */
  sentences(session_id: string): Promise<StoredSentence[]>;
  /**
   * A guest's own unexpired sentences, newest first (D-091). Empty for anybody who is not a
   * guest: the database is asked, not the token.
   */
  guestLines(): Promise<GuestLine[]>;
  /**
   * Records a card of the user's, shown or dropped, once per `intervention_id`, for as long as
   * their sentences are kept. A card with no target (it may hold other people's words) is never
   * written, nor is any with a retention of 0 days ("not_stored").
   */
  saveIntervention(intervention: Intervention): Promise<"stored" | "not_stored">;
  /**
   * The records aimed at the user. `card` is rebuilt from the stored columns for the learning
   * rules (language and candidates): never send it to a client.
   */
  interventions(session_id: string): Promise<Intervention[]>;
  /**
   * `applyLearning` against the stored cards, with their rows locked: the same segment again
   * changes nothing and no state goes down. Returns the cards created or changed. A use of a
   * word that has no card yet is ignored, so apply hints no later than uses. `heard` maps a
   * segment id to what was said there.
   */
  applyLearning(
    session_id: string,
    proposals: readonly LearningProposal[],
    heard?: ReadonlyMap<string, string>,
  ): Promise<WordCard[]>;
  /** The user's word cards, newest first. Send `toLearningEvent(card)` on the wire. */
  cards(state?: LearningState): Promise<WordCard[]>;
  /** The user's word moments, oldest first. */
  moments(filter?: { session_id?: string; since?: Date }): Promise<WordMoment[]>;
  /**
   * One report per session: a second one is not written (`created` false). With a sentence
   * retention of 0 days it is kept without quotes (D-088).
   */
  saveReport(
    session_id: string,
    body: ReportBody,
    created_at?: Date,
  ): Promise<{ report_id: string | null; created: boolean }>;
  /** The user's reports within the company's report retention, newest first. */
  reports(): Promise<ReportSummary[]>;
  report(report_id: string): Promise<StoredReport | null>;
  /** The mistakes of the user's newest `reports` reports, newest report first. */
  recentMistakes(reports: number): Promise<ReportMistake[]>;
  /** Kept for 30 days. One scene per session: a second one is not written. */
  saveScene(scene: SceneSummary, created_at?: Date): Promise<void>;
  /** The user's scenes of the last 30 days, newest first. */
  recentScenes(): Promise<SceneSummary[]>;
  /** False when the user has no such intervention. */
  saveFeedback(intervention_id: string, verdict: FeedbackVerdict): Promise<boolean>;
}

export interface RepoScope {
  readonly company: string;
  readonly user: string;
  run<T>(work: (tx: Tx) => Promise<T>): Promise<T>;
  own(id: string, what: string): void;
  keptDays(tx: Tx): Promise<number>;
}

export const iso = (at: Date): string => at.toISOString();
export const DAY_MS = 86_400_000;
export const SCENE_DAYS = 30;
/** A guest's sentences, and any card for them, are kept no longer than this (D-015). */
export const MAX_GUEST_DAYS = 30;
