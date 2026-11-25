// Model port (AGENTS.md 13.6, 10.3). One adapter per vendor and a fake.
import type { Card, ReportBody, Signal } from "@ignis/contracts";

// The spec does not define the request fields; M3 to M5 define them with their prompts.
export type JudgeRequest = Readonly<Record<string, unknown>>;
export type ExplainRequest = Readonly<Record<string, unknown>>;
export type SuggestRequest = Readonly<Record<string, unknown>>;
export type TranslateRequest = Readonly<Record<string, unknown>>;
export type ReportRequest = Readonly<Record<string, unknown>>;
export type PracticeRequest = Readonly<Record<string, unknown>>;

/** The judge's structured output (7.2). */
export interface JudgeResult {
  intervene: boolean;
  signal: Signal | null;
  owner: "speaker" | "listeners" | null;
  expression: string | null;
  meaning: string | null;
  language: string | null;
  plain: string | null;
  confidence: number;
}

export interface ModelPort {
  judge(req: JudgeRequest, deadlineMs: number): Promise<JudgeResult | null>;
  explain(req: ExplainRequest, deadlineMs: number): Promise<Card | null>;
  suggest(req: SuggestRequest): Promise<string | null>;
  translate(req: TranslateRequest, deadlineMs: number): Promise<string | null>;
  report(req: ReportRequest): Promise<ReportBody | null>;
  practiceTurn(req: PracticeRequest, signal: AbortSignal): AsyncIterable<string>;
}
