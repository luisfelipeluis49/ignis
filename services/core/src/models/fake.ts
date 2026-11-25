// Fake model: never intervenes and never produces text.
import type { Card, ReportBody } from "@ignis/contracts";
import type {
  ExplainRequest,
  JudgeRequest,
  JudgeResult,
  ModelPort,
  PracticeRequest,
  ReportRequest,
  SuggestRequest,
  TranslateRequest,
} from "./types.ts";

export class FakeModel implements ModelPort {
  async judge(_req: JudgeRequest, _deadlineMs: number): Promise<JudgeResult> {
    return {
      intervene: false,
      signal: null,
      owner: null,
      expression: null,
      meaning: null,
      language: null,
      plain: null,
      confidence: 0,
    };
  }
  async explain(_req: ExplainRequest, _deadlineMs: number): Promise<Card | null> {
    return null;
  }
  async suggest(_req: SuggestRequest): Promise<string | null> {
    return null;
  }
  async translate(_req: TranslateRequest, _deadlineMs: number): Promise<string | null> {
    return null;
  }
  async report(_req: ReportRequest): Promise<ReportBody | null> {
    return null;
  }
  async *practiceTurn(_req: PracticeRequest, _signal: AbortSignal): AsyncGenerator<string> {}
}
