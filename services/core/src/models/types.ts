// Model port (AGENTS.md 13.6, 10.3). One adapter per vendor and a fake.
import type {
  Card,
  Language,
  ReportBody,
  ReportMistake,
  ReportWordNeeded,
  TermKind,
} from "@ignis/contracts";
import type {
  ExplainRequest,
  JudgeRequest,
  JudgeResult,
  MisreadRequest,
  MisreadResult,
  SuggestRequest,
} from "../intelligence/types.ts";

export { ModelStreamError, type StreamFailure } from "./provider.ts";
// Defined with the intelligence layer, which imports nothing from here (13.6).
export type {
  ExplainRequest,
  JudgeRequest,
  JudgeResult,
  MisreadRequest,
  MisreadResult,
  SuggestRequest,
};

export interface ReportWord {
  text: string;
  /** The recogniser's, from 0 to 1. */
  confidence: number;
}

/** A final sentence from the person's own microphone (never system audio, 8.4). */
export interface ReportOwnSentence {
  segment_id: string;
  text: string;
  language: Language;
  /** A word of the text that has no entry here counts as low-confidence (7.7). */
  words: ReportWord[];
}

/**
 * One person's session, for their private report (F9, 7.7). It carries all it needs, so building a
 * report requires no stored utterance.
 */
export interface ReportRequest {
  /** For logs only: no id of ours goes to a vendor. */
  session_id: string;
  learning_language: Language;
  native_language: Language;
  sentences: ReportOwnSentence[];
  words_needed: ReportWordNeeded[];
}

/** Recent chat messages of a company, to find its terms in (F13). */
export interface TermExtractionRequest {
  /** What people wrote, without names of authors or channels. Never log them. */
  messages: string[];
}

export interface ExtractedTerm {
  surface: string;
  language: Language;
  kind: TermKind;
  meaning: string;
  meaning_language: Language;
  plain: string | null;
}

/** One sentence of interpreter mode (7.9). It is what somebody said: never log it. */
export interface TranslateRequest {
  /** For logs only: no id of ours goes to a vendor. */
  segment_id: string;
  text: string;
  /** A quick guess; the model has the last word. */
  language: Language;
  /** The meeting's pair: the answer is in whichever the sentence is not. */
  languages: readonly [Language, Language];
}

/** Who Ignis plays and what about (7.5). Built by practice/scene.ts. */
export interface PracticeScene {
  /** "work_day": there are no words to practise, so Ignis chats about the person's day. */
  kind: "role_play" | "work_day";
  person_name: string;
  person_role: string;
  topic_id: string;
  premise: string;
}

export interface PracticeTarget {
  expression: string;
  meaning: string;
}

/** From the person's history, to make the scene feel like their work. Never to be quoted. */
export interface PracticeBackground {
  /** What they said at moments when they needed a word. */
  said: string[];
  mistakes: Pick<ReportMistake, "topic" | "said" | "better">[];
}

/** One spoken line of the session, kept in memory only except the learner's own (8.4). */
export interface PracticeLine {
  role: "learner" | "ignis";
  text: string;
  /** Ignis's line was cut off: the learner talked over it. */
  interrupted?: boolean;
}

/**
 * One turn of Ignis in a practice (F11). It carries what the person said: never log it. The
 * loop changes `history`, `phase` and `said_targets` between turns; the rest is fixed at start.
 */
export interface PracticeRequest {
  /** For logs only: no id of ours goes to a vendor. */
  session_id: string;
  learning_language: Language;
  native_language: Language;
  scene: PracticeScene;
  /** At most four, fixed at start. */
  targets: PracticeTarget[];
  background: PracticeBackground;
  /** Oldest first; empty for the opening line. */
  history: PracticeLine[];
  /** "feedback": end the scene and give the spoken feedback (the loop decides when, 7.5). */
  phase: "scene" | "feedback";
  /** Expressions of `targets` the learner has said by themselves. */
  said_targets: string[];
}

export interface ModelPort {
  judge(req: JudgeRequest, deadlineMs: number): Promise<JudgeResult | null>;
  explain(req: ExplainRequest, deadlineMs: number): Promise<Card | null>;
  /**
   * F5: whether a sentence uses one of the catalogue entries offered. It writes no meaning: what
   * a person reads comes from the entry. Null when the model did not answer.
   */
  matchMisread(req: MisreadRequest, deadlineMs: number): Promise<MisreadResult | null>;
  suggest(req: SuggestRequest): Promise<string | null>;
  translate(req: TranslateRequest, deadlineMs: number): Promise<string | null>;
  /**
   * What the model answered, as a ReportBody, or null when it did not answer. The rules of 7.7
   * are not applied yet: callers go through workers/report/.
   */
  report(req: ReportRequest): Promise<ReportBody | null>;
  /**
   * The terms found, or null when the model did not answer. Callers go through
   * integrations/slack-terms.ts, which checks them against the messages.
   */
  extractTerms(req: TermExtractionRequest): Promise<ExtractedTerm[] | null>;
  /**
   * Ignis's next spoken line, as it is written. Aborting ends it quietly and stops the vendor.
   * A failure throws ModelStreamError, possibly after part of the line.
   */
  practiceTurn(req: PracticeRequest, signal: AbortSignal): AsyncIterable<string>;
}
