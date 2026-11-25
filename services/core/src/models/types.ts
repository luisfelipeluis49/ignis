// Model port (AGENTS.md 13.6, 10.3). One adapter per vendor and a fake.
import type { Card, Language, ReportBody, ReportWordNeeded } from "@ignis/contracts";
import type {
  ExplainRequest,
  JudgeRequest,
  JudgeResult,
  SuggestRequest,
} from "../intelligence/types.ts";

// Defined with the intelligence layer, which imports nothing from here (13.6).
export type { ExplainRequest, JudgeRequest, JudgeResult, SuggestRequest };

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

// The spec does not define these request fields; M5 and M7 define them with their prompts.
export type TranslateRequest = Readonly<Record<string, unknown>>;
export type PracticeRequest = Readonly<Record<string, unknown>>;

export interface ModelPort {
  judge(req: JudgeRequest, deadlineMs: number): Promise<JudgeResult | null>;
  explain(req: ExplainRequest, deadlineMs: number): Promise<Card | null>;
  suggest(req: SuggestRequest): Promise<string | null>;
  translate(req: TranslateRequest, deadlineMs: number): Promise<string | null>;
  /**
   * What the model answered, as a ReportBody, or null when it did not answer. The rules of 7.7
   * are not applied yet: callers go through workers/report/.
   */
  report(req: ReportRequest): Promise<ReportBody | null>;
  practiceTurn(req: PracticeRequest, signal: AbortSignal): AsyncIterable<string>;
}
