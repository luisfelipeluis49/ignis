// What each task sends and what counts as a valid answer. The prompts are the versioned files in
// ../intelligence/prompts/. An answer is checked here even when a vendor promised the schema.
import { readFileSync } from "node:fs";
import type {
  CardCandidate,
  Language,
  MistakeKind,
  MistakeTopic,
  ReportBody,
  ReportMistake,
  ReportSentence,
  TermKind,
} from "@ignis/contracts";
import { CANDIDATE_SIGNALS } from "../intelligence/decide.ts";
import type { JudgeSignal } from "../intelligence/types.ts";
import type { Completion, JsonSchema, Message, StreamRequest, Task } from "./provider.ts";
import type {
  ExplainRequest,
  ExtractedTerm,
  JudgeRequest,
  JudgeResult,
  MisreadRequest,
  MisreadResult,
  PracticeRequest,
  ReportRequest,
  SuggestRequest,
  TermExtractionRequest,
  TranslateRequest,
} from "./types.ts";

export const PROMPT_VERSIONS: Record<Task, number> = {
  judge: 2,
  explain: 2,
  suggest: 1,
  translate: 1,
  report: 1,
  terms: 1,
  misread: 1,
};

function prompt(task: Task | "practice", version = PROMPT_VERSIONS[task as Task]): string {
  const file = `../intelligence/prompts/${task}.v${version}.md`;
  return readFileSync(new URL(file, import.meta.url), "utf8").trim();
}

const PROMPTS: Record<Task, string> = {
  judge: prompt("judge"),
  explain: prompt("explain"),
  suggest: prompt("suggest"),
  translate: prompt("translate"),
  report: prompt("report"),
  terms: prompt("terms"),
  misread: prompt("misread"),
};

export const PRACTICE_PROMPT_VERSION = 2;
const PRACTICE_PROMPT = prompt("practice", PRACTICE_PROMPT_VERSION);

// Records, so that a value added to one of these types is a type error here.
const SIGNALS = Object.keys({
  code_switch: 0,
  says_unknown: 0,
  trails_off: 0,
  talks_around: 0,
  restarts: 0,
  false_friend: 0,
  not_understood: 0,
  idiom: 0,
  term: 0,
  misread_risk: 0,
} satisfies Record<JudgeSignal, 0>) as JudgeSignal[];

const LANGUAGES = Object.keys({
  en: 0,
  "pt-BR": 0,
  "es-419": 0,
} satisfies Record<Language, 0>) as Language[];

const OWNERS = ["speaker", "listeners"] as const;

const KINDS = Object.keys({
  grammar: 0,
  word_choice: 0,
  false_friend: 0,
} satisfies Record<MistakeKind, 0>) as MistakeKind[];

const TOPICS = Object.keys({
  verb_tense: 0,
  verb_form: 0,
  agreement: 0,
  articles: 0,
  prepositions: 0,
  pronouns: 0,
  plurals: 0,
  word_order: 0,
  word_choice: 0,
  false_friend: 0,
  other: 0,
} satisfies Record<MistakeTopic, 0>) as MistakeTopic[];

const TERM_KIND_VALUES = Object.keys({
  acronym: 0,
  product: 0,
  client: 0,
  jargon: 0,
  idiom: 0,
  used_as_is: 0,
} satisfies Record<TermKind, 0>) as TermKind[];

const text = { type: "string" };
const nullable = (schema: object) => ({ anyOf: [schema, { type: "null" }] });
const arrayOf = (items: object) => ({ type: "array", items });
const oneOf = (values: readonly string[]) => ({ type: "string", enum: [...values] });

function object(properties: Record<string, unknown>): JsonSchema {
  return {
    type: "object",
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  };
}

// `intervene` stays first (7.2). Every property is required, which also keeps the order.
export const SCHEMAS: Record<Task, JsonSchema> = {
  judge: object({
    intervene: { type: "boolean" },
    signal: nullable(oneOf(SIGNALS)),
    owner: nullable(oneOf(OWNERS)),
    expression: nullable(text),
    meaning: nullable(text),
    language: nullable(oneOf(LANGUAGES)),
    plain: nullable(text),
    candidates: nullable(arrayOf(object({ expression: text, meaning: text }))),
    confidence: { type: "number" },
  }),
  explain: object({
    expression: nullable(text),
    said: nullable(text),
    meaning: nullable(text),
    plain: nullable(text),
  }),
  suggest: object({ sentence: nullable(text) }),
  translate: object({ translation: nullable(text) }),
  report: object({
    corrections: arrayOf(
      object({
        n: { type: "integer" },
        better: text,
        mistakes: arrayOf(object({ kind: oneOf(KINDS), topic: oneOf(TOPICS), why: text })),
      }),
    ),
    went_well: arrayOf(text),
    focus_next: text,
  }),
  misread: object({
    match: nullable({ type: "integer" }),
    confidence: { type: "number" },
  }),
  terms: object({
    terms: arrayOf(
      object({
        surface: text,
        language: oneOf(LANGUAGES),
        kind: oneOf(TERM_KIND_VALUES),
        meaning: text,
        meaning_language: oneOf(LANGUAGES),
        plain: nullable(text),
      }),
    ),
  }),
};

const completion = (task: Task, input: unknown, context = ""): Completion => ({
  task,
  instructions: PROMPTS[task],
  context,
  input: JSON.stringify(input),
  schema: SCHEMAS[task],
});

const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * No ids of ours go to a vendor: speaker labels (which may be user ids) become S1, S2 and the
 * segment id is left out. The context is written in a fixed order so that it can be cached.
 */
export function judgeCompletion(req: JudgeRequest): Completion {
  const labels = new Map<string, string>();
  const said = (sentence: JudgeRequest["sentence"]) => {
    const label = labels.get(sentence.speaker_label) ?? `S${labels.size + 1}`;
    labels.set(sentence.speaker_label, label);
    return { speaker: label, language: sentence.language, text: sentence.text };
  };
  // At most the six sentences before (7.2).
  const previous = req.previous.slice(-6).map(said);
  const sentence = said(req.sentence);
  const terms = req.context.terms
    .map(({ surface, language, kind, meaning }) => ({ surface, language, kind, meaning }))
    .sort((a, b) => order(`${a.language} ${a.surface}`, `${b.language} ${b.surface}`));
  const context = JSON.stringify({
    meeting_languages: [...req.context.languages].sort(),
    company_terms: terms,
  });
  const speaker = req.speaker && {
    native_language: req.speaker.native_language,
    learning_language: req.speaker.learning_language,
  };
  return completion(
    "judge",
    {
      reason: req.reason,
      speaker,
      previous,
      sentence,
      ...(req.suspect_words?.length ? { suspect_words: req.suspect_words } : {}),
    },
    context,
  );
}

export function explainCompletion(req: ExplainRequest): Completion {
  return completion("explain", {
    expression: req.expression,
    listener_native_language: req.listener_native_language,
    glossary_meaning: req.glossary_meaning,
    sentence: { language: req.sentence.language, text: req.sentence.text },
  });
}

/** As for the judge, speaker labels become S1, S2 and no id of ours goes to a vendor. */
export function misreadCompletion(req: MisreadRequest): Completion {
  const labels = new Map<string, string>();
  const said = ({ speaker_label, language, text }: MisreadRequest["sentence"]) => {
    const label = labels.get(speaker_label) ?? `S${labels.size + 1}`;
    labels.set(speaker_label, label);
    return { speaker: label, language, text };
  };
  const previous = req.previous.slice(-6).map(said);
  const candidates = req.candidates.map(({ expression, meaning, example }, n) => ({
    n,
    expression,
    meaning,
    example,
  }));
  return completion("misread", { candidates, previous, sentence: said(req.sentence) });
}

export function suggestCompletion(req: SuggestRequest): Completion {
  return completion("suggest", {
    language: req.language,
    expression: req.expression,
    meaning: req.meaning,
    text: req.text,
  });
}

export function translateCompletion(req: TranslateRequest): Completion {
  const { text: sentence, language: guessed_language, languages } = req;
  return completion("translate", { languages, guessed_language, sentence });
}

/** A report is long (5.3: about 1.5k tokens out), and thinking counts against the cap. */
export const REPORT_MAX_OUTPUT_TOKENS = 8192;

/**
 * Only the sentences in the language being learned are sent (7.7: the others are not mistakes),
 * numbered by their place in the request. No ids of ours go to a vendor.
 */
export function reportCompletion(req: ReportRequest): Completion {
  const sentences = req.sentences.flatMap(({ language, text }, index) =>
    language === req.learning_language ? [{ n: index + 1, text }] : [],
  );
  const words_needed = req.words_needed.map(({ expression, meaning }) => ({ expression, meaning }));
  const { learning_language, native_language } = req;
  const input = { learning_language, native_language, words_needed, sentences };
  return { ...completion("report", input), maxOutputTokens: REPORT_MAX_OUTPUT_TOKENS };
}

export const TERMS_MAX_OUTPUT_TOKENS = 4096;

export function termsCompletion(req: TermExtractionRequest): Completion {
  const request = completion("terms", { messages: req.messages });
  return { ...request, maxOutputTokens: TERMS_MAX_OUTPUT_TOKENS };
}

// A turn of ours that the learner did not say. Their words cannot pass for one.
const APP = "[app]";

/**
 * The practice turn as a conversation: the learner is "user", Ignis "assistant", and the app's
 * own notes are lines of "user" turns that start with [app]. The context is fixed for the whole
 * session, so that it can be cached. No ids of ours go to a vendor.
 */
export function practiceStream(req: PracticeRequest): StreamRequest {
  const { learning_language, native_language, scene, targets, background } = req;
  const { person_name, person_role, premise, kind } = scene;
  const context = JSON.stringify({
    learning_language,
    native_language,
    you: { name: person_name, role: person_role },
    scene: { kind, premise },
    target_words: targets,
    background,
  });
  const messages: Message[] = [];
  const add = (role: Message["role"], text: string) => {
    const last = messages.at(-1);
    if (last?.role === role) last.text += `\n${text}`;
    else messages.push({ role, text });
  };
  const note = (text: string) => add("user", `${APP} ${text}`);
  note("The session starts. Say your first line.");
  for (const line of req.history) {
    if (line.role === "learner") add("user", line.text.replace(/\[\s*app\s*\]/gi, ""));
    else {
      add("assistant", line.text);
      if (line.interrupted) note("The learner talked over your last line and did not hear it all.");
    }
  }
  if (req.phase === "feedback") {
    const used = new Set(req.said_targets);
    const unused = targets.map((t) => t.expression).filter((e) => !used.has(e));
    note(
      `End the scene now and give your spoken feedback, in ${native_language}, quoting words and example sentences in ${learning_language}. Target words they said: ${JSON.stringify(
        [...used],
      )}. Target words they did not say: ${JSON.stringify(unused)}.`,
    );
  } else if (messages.at(-1)?.role === "assistant") note("The learner has not answered. Go on.");
  return { instructions: PRACTICE_PROMPT, context, messages };
}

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

export function parseSuggest(raw: string): Parsed<string | null> {
  const answer = json(raw);
  if (!answer) return null;
  if (answer.sentence === null) return { value: null };
  const sentence = filled(answer.sentence);
  return sentence ? { value: sentence } : null;
}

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
