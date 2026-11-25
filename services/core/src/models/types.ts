// Model port (AGENTS.md 13.6, 10.3). One adapter per vendor and a fake.
import type { Card, ReportBody } from "@ignis/contracts";
import type {
  ExplainRequest,
  JudgeRequest,
  JudgeResult,
  SuggestRequest,
} from "../intelligence/types.ts";

// Defined with the intelligence layer, which imports nothing from here (13.6).
export type { ExplainRequest, JudgeRequest, JudgeResult, SuggestRequest };

// The spec does not define these request fields; M4, M5 and M7 define them with their prompts.
export type TranslateRequest = Readonly<Record<string, unknown>>;
export type ReportRequest = Readonly<Record<string, unknown>>;
export type PracticeRequest = Readonly<Record<string, unknown>>;

export interface ModelPort {
  judge(req: JudgeRequest, deadlineMs: number): Promise<JudgeResult | null>;
  explain(req: ExplainRequest, deadlineMs: number): Promise<Card | null>;
  suggest(req: SuggestRequest): Promise<string | null>;
  translate(req: TranslateRequest, deadlineMs: number): Promise<string | null>;
  report(req: ReportRequest): Promise<ReportBody | null>;
  practiceTurn(req: PracticeRequest, signal: AbortSignal): AsyncIterable<string>;
}
