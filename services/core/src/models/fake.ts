// Fake model: never intervenes and never produces text.
import type { Card, ReportBody } from "@ignis/contracts";
import type {
  ExplainRequest,
  ExtractedTerm,
  JudgeResult,
  MisreadResult,
  ModelPort,
  PracticeRequest,
  ReportRequest,
  SuggestRequest,
  TermExtractionRequest,
  TranslateRequest,
} from "./types.ts";

export class FakeModel implements ModelPort {
  async judge(_req: unknown, _deadlineMs: number): Promise<JudgeResult> {
    return {
      intervene: false,
      signal: null,
      owner: null,
      expression: null,
      meaning: null,
      language: null,
      plain: null,
      candidates: null,
      confidence: 0,
    };
  }
  async explain(_req: ExplainRequest, _deadlineMs: number): Promise<Card | null> {
    return null;
  }
  async matchMisread(_req: unknown, _deadlineMs: number): Promise<MisreadResult | null> {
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
  async extractTerms(_req: TermExtractionRequest): Promise<ExtractedTerm[] | null> {
    return [];
  }
  async *practiceTurn(_req: PracticeRequest, _signal: AbortSignal): AsyncGenerator<string> {}
}
