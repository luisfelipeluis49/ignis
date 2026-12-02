// Response validation for model tasks: answers are checked here even when a vendor promised the schema.
import type { CardCandidate, ReportBody, ReportMistake, ReportSentence } from "@ignis/contracts";
import { CANDIDATE_SIGNALS } from "../intelligence/decide.ts";
import { KINDS, LANGUAGES, OWNERS, SIGNALS, TERM_KIND_VALUES, TOPICS } from "./task-schemas.ts";
import type { ExtractedTerm, JudgeResult, MisreadResult, ReportRequest } from "./types.ts";

/** A valid answer; the wrapper tells "the answer is nothing" apart from "no valid answer". */
export type Parsed<T> = { value: T } | null;

function json(raw: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(raw);
    return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const filled = (value: unknown): string | null =>
  typeof value === "string" && value.trim() ? value.trim() : null;

const member = <T extends string>(allowed: readonly T[], value: unknown): T | null =>
  allowed.find((entry) => entry === value) ?? null;

const entry = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};

const MAX_JUDGE_CANDIDATES = 3;

function parseCandidates(raw: unknown): CardCandidate[] | null {
  if (!Array.isArray(raw)) return null;
  const seen = new Set<string>();
  const result: CardCandidate[] = [];
  for (const item of raw) {
    const fields = entry(item);
    const expression = filled(fields.expression);
    const meaning = filled(fields.meaning);
    if (!expression || !meaning) continue;
    const key = expression.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({ expression, meaning });
    if (result.length === MAX_JUDGE_CANDIDATES) break;
  }
  return result.length ? result : null;
}

export const NO_INTERVENTION: Readonly<JudgeResult> = {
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

/** Validates and normalises a Tier 2 `judge` JSON response. */
export function parseJudge(raw: string): Parsed<JudgeResult> {
  const answer = json(raw);
  if (!answer || typeof answer.intervene !== "boolean") return null;
  const { confidence } = answer;
  if (typeof confidence !== "number" || !(confidence >= 0 && confidence <= 1)) return null;
  if (!answer.intervene) return { value: { ...NO_INTERVENTION, confidence } };
  const signal = member(SIGNALS, answer.signal);
  const owner = member(OWNERS, answer.owner);
  const language = member(LANGUAGES, answer.language);
  if (!signal || !owner || !language) return null;
  if (
    answer.candidates !== undefined &&
    answer.candidates !== null &&
    !Array.isArray(answer.candidates)
  )
    return null;
  const expression = filled(answer.expression);
  const meaning = filled(answer.meaning);
  const plain = filled(answer.plain);
  if (expression) {
    return {
      value: {
        intervene: true,
        signal,
        owner,
        expression,
        meaning,
        language,
        plain,
        candidates: null,
        confidence,
      },
    };
  }
  if (!CANDIDATE_SIGNALS.has(signal)) return null;
  const candidates = parseCandidates(answer.candidates);
  if (!candidates) return null;
  if (candidates.length === 1) {
    const [only] = candidates as [CardCandidate];
    return {
      value: {
        intervene: true,
        signal,
        owner,
        expression: only.expression,
        meaning: only.meaning,
        language,
        plain,
        candidates: null,
        confidence,
      },
    };
  }
  return {
    value: {
      intervene: true,
      signal,
      owner,
      expression: null,
      meaning: null,
      language,
      plain,
      candidates,
      confidence,
    },
  };
}

export interface ExplainAnswer {
  expression: string;
  /** The words of the sentence that say it. */
  said: string | null;
  meaning: string;
  plain: string;
}

/** `asked` is the request's expression. Without one, "nothing to explain" is a valid answer. */
export function parseExplain(raw: string, asked: string | null): Parsed<ExplainAnswer | null> {
  const answer = json(raw);
  if (!answer) return null;
  if (asked === null && answer.expression === null) return { value: null };
  const expression = asked ?? filled(answer.expression);
  const said = filled(answer.said);
  const meaning = filled(answer.meaning);
  const plain = filled(answer.plain);
  // A found expression must come with the words that say it, to be checked against the sentence.
  if (!expression || !meaning || !plain || (asked === null && !said)) return null;
  return { value: { expression, said, meaning, plain } };
}

/** A number that names no candidate is no answer: nothing of the model's own is ever shown. */
export function parseMisread(raw: string, candidates: number): Parsed<MisreadResult> {
  const answer = json(raw);
  if (!answer) return null;
  const { match, confidence } = answer;
  if (typeof confidence !== "number" || !(confidence >= 0 && confidence <= 1)) return null;
  if (match === null) return { value: { match: null, confidence } };
  if (typeof match !== "number" || !Number.isInteger(match)) return null;
  return match >= 0 && match < candidates ? { value: { match, confidence } } : null;
}

/** Validates a `suggest` JSON response; `null` sentence means no suggestion. */
export function parseSuggest(raw: string): Parsed<string | null> {
  const answer = json(raw);
  if (!answer) return null;
  if (answer.sentence === null) return { value: null };
  const sentence = filled(answer.sentence);
  return sentence ? { value: sentence } : null;
}

/** Validates a `translate` JSON response; `null` translation means nothing to translate. */
export function parseTranslate(raw: string): Parsed<string | null> {
  const answer = json(raw);
  if (!answer) return null;
  if (answer.translation === null) return { value: null };
  const translation = filled(answer.translation);
  return translation ? { value: translation } : null;
}

/**
 * The model's answer as a ReportBody: one mistake per sentence and mistake, not yet grouped. A
 * correction of a sentence that was not sent is left out. Anything else that is malformed makes
 * the whole answer invalid: leaving it out could read as "nothing wrong".
 */
export function parseReport(raw: string, req: ReportRequest): Parsed<ReportBody> {
  const answer = json(raw);
  const focus = answer?.focus_next;
  const well = answer?.went_well;
  const corrections = answer?.corrections;
  if (!Array.isArray(corrections) || !Array.isArray(well) || typeof focus !== "string") return null;
  if (!well.every((line) => typeof line === "string")) return null;
  const my_sentences: ReportSentence[] = [];
  const mistakes: ReportMistake[] = [];
  for (const item of corrections) {
    const { n, better: corrected, mistakes: found } = entry(item);
    const better = filled(corrected);
    if (typeof n !== "number" || !better || !Array.isArray(found)) return null;
    const sentence = req.sentences[n - 1];
    const own: ReportMistake[] = [];
    for (const mistake of found) {
      const fields = entry(mistake);
      const kind = member(KINDS, fields.kind);
      const topic = member(TOPICS, fields.topic);
      const why = filled(fields.why);
      if (!kind || !topic || !why) return null;
      own.push({ kind, topic, said: sentence?.text ?? "", better, why, count: 1 });
    }
    const first = own[0];
    if (!sentence || sentence.language !== req.learning_language || !first) continue;
    const { segment_id, text: said } = sentence;
    my_sentences.push({ segment_id, text: said, better, topic: first.topic });
    mistakes.push(...own);
  }
  const { words_needed } = req;
  return { value: { my_sentences, mistakes, words_needed, went_well: well, focus_next: focus } };
}

/** A malformed entry is left out: a missing proposal says nothing false. */
export function parseTerms(raw: string): Parsed<ExtractedTerm[]> {
  const found = json(raw)?.terms;
  if (!Array.isArray(found)) return null;
  const value = found.flatMap((item) => {
    const fields = entry(item);
    const surface = filled(fields.surface);
    const language = member(LANGUAGES, fields.language);
    const kind = member(TERM_KIND_VALUES, fields.kind);
    const meaning = filled(fields.meaning);
    const meaning_language = member(LANGUAGES, fields.meaning_language);
    if (!surface || !language || !kind || !meaning || !meaning_language) return [];
    const plain = filled(fields.plain);
    return [{ surface, language, kind, meaning, meaning_language, plain }];
  });
  return { value };
}
