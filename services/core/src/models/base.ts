// What the models share: the shape of an explanation card, and the task of a later milestone,
// which is not implemented (translate: M7).

import type { Card, ReportBody } from "@ignis/contracts";
import { newUuid } from "../ids.ts";
import type {
  ExplainRequest,
  ExtractedTerm,
  JudgeRequest,
  JudgeResult,
  ModelPort,
  PracticeRequest,
  ReportRequest,
  SuggestRequest,
  TermExtractionRequest,
  TranslateRequest,
} from "./types.ts";

export interface CardOptions {
  now?: () => number;
  newId?: (prefix: string) => string;
  cardTtlMs?: number;
}

export abstract class BaseModel implements ModelPort {
  readonly #card: Required<CardOptions>;

  constructor({ now = Date.now, newId = () => newUuid(), cardTtlMs = 8000 }: CardOptions = {}) {
    this.#card = { now, newId, cardTtlMs };
  }

  abstract judge(req: JudgeRequest, deadlineMs: number): Promise<JudgeResult | null>;
  abstract explain(req: ExplainRequest, deadlineMs: number): Promise<Card | null>;
  abstract suggest(req: SuggestRequest): Promise<string | null>;
  abstract report(req: ReportRequest): Promise<ReportBody | null>;
  abstract extractTerms(req: TermExtractionRequest): Promise<ExtractedTerm[] | null>;

  /**
   * The port returns a whole Card but is not told who it is for: `targets` is empty and the
   * caller sets it (and may replace the id and the expiry).
   */
  protected card(
    req: ExplainRequest,
    answer: { expression?: string; said?: string | null; meaning: string; plain: string },
  ): Card {
    const { now, newId, cardTtlMs } = this.#card;
    return {
      intervention_id: newId("int"),
      kind: "listener_explain",
      signal: req.glossary_meaning === null ? "idiom" : "term",
      targets: [],
      expression: req.expression ?? answer.expression ?? null,
      // The company's meaning wins over the model's (7.6).
      meaning: req.glossary_meaning ?? answer.meaning,
      language: req.sentence.language,
      plain: answer.plain,
      meaning_source: req.glossary_meaning === null ? "model" : "glossary",
      example: null,
      // The sentence's own words, for the caller to check; listener help does not send them on.
      said: answer.said ?? null,
      candidates: null,
      tier: 2,
      expires_at: new Date(now() + cardTtlMs).toISOString(),
    };
  }

  async translate(_req: TranslateRequest, _deadlineMs: number): Promise<string | null> {
    throw new Error("translate is not implemented (M7)");
  }

  abstract practiceTurn(req: PracticeRequest, signal: AbortSignal): AsyncIterable<string>;
}
