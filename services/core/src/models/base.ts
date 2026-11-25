// What the models of M3 share: the shape of an explanation card, and the tasks of later
// milestones, which are not implemented (translate: M7, report: M4, practice: M5).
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

export interface CardOptions {
  now?: () => number;
  newId?: (prefix: string) => string;
  cardTtlMs?: number;
}

export abstract class BaseModel implements ModelPort {
  readonly #card: Required<CardOptions>;

  constructor({
    now = Date.now,
    newId = (prefix) => `${prefix}_${crypto.randomUUID()}`,
    cardTtlMs = 8000,
  }: CardOptions = {}) {
    this.#card = { now, newId, cardTtlMs };
  }

  abstract judge(req: JudgeRequest, deadlineMs: number): Promise<JudgeResult | null>;
  abstract explain(req: ExplainRequest, deadlineMs: number): Promise<Card | null>;
  abstract suggest(req: SuggestRequest): Promise<string | null>;

  /**
   * The port returns a whole Card but is not told who it is for: `targets` is empty and the
   * caller sets it (and may replace the id and the expiry).
   */
  protected card(req: ExplainRequest, answer: { meaning: string; plain: string }): Card {
    const { now, newId, cardTtlMs } = this.#card;
    return {
      intervention_id: newId("int"),
      kind: "listener_explain",
      signal: req.glossary_meaning === null ? "idiom" : "term",
      targets: [],
      expression: req.expression,
      // The company's meaning wins over the model's (7.6). The contract has no field that says
      // which of the two this is.
      meaning: req.glossary_meaning ?? answer.meaning,
      language: req.sentence.language,
      plain: answer.plain,
      example: null,
      said: null,
      candidates: null,
      tier: 2,
      expires_at: new Date(now() + cardTtlMs).toISOString(),
    };
  }

  async translate(_req: TranslateRequest, _deadlineMs: number): Promise<string | null> {
    throw new Error("translate is not implemented (M7)");
  }
  async report(_req: ReportRequest): Promise<ReportBody | null> {
    throw new Error("report is not implemented (M4)");
  }
  // biome-ignore lint/correctness/useYield: there is nothing to yield until M5
  async *practiceTurn(_req: PracticeRequest, _signal: AbortSignal): AsyncGenerator<string> {
    throw new Error("practiceTurn is not implemented (M5)");
  }
}
