// What each task sends and what counts as a valid answer. The prompts are the versioned files in
// ../intelligence/prompts/. An answer is checked here even when a vendor promised the schema.
import type { Language } from "@ignis/contracts";
import type { Completion, Message, StreamRequest, Task } from "./provider.ts";
import {
  PRACTICE_PROMPT,
  PRACTICE_PROMPT_VERSION,
  PROMPT_VERSIONS,
  PROMPTS,
  SCHEMAS,
} from "./task-schemas.ts";
import type {
  ExplainRequest,
  JudgeRequest,
  MisreadRequest,
  PracticeRequest,
  ReportRequest,
  SuggestRequest,
  TermExtractionRequest,
  TranslateRequest,
} from "./types.ts";

export {
  type ExplainAnswer,
  NO_INTERVENTION,
  type Parsed,
  parseExplain,
  parseJudge,
  parseMisread,
  parseReport,
  parseSuggest,
  parseTerms,
  parseTranslate,
} from "./task-parsers.ts";
export { PRACTICE_PROMPT_VERSION, PROMPT_VERSIONS, SCHEMAS };

const completion = (task: Task, input: unknown, context = ""): Completion => ({
  task,
  instructions: PROMPTS[task],
  context,
  input: JSON.stringify(input),
  schema: SCHEMAS[task],
});

const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function speakerAnonymiser<
  T extends { speaker_label: string; language: Language; text: string },
>() {
  const labels = new Map<string, string>();
  return ({ speaker_label, language, text }: T) => {
    const label = labels.get(speaker_label) ?? `S${labels.size + 1}`;
    labels.set(speaker_label, label);
    return { speaker: label, language, text };
  };
}

/**
 * No ids of ours go to a vendor: speaker labels (which may be user ids) become S1, S2 and the
 * segment id is left out. The context is written in a fixed order so that it can be cached.
 */
export function judgeCompletion(req: JudgeRequest): Completion {
  const said = speakerAnonymiser<JudgeRequest["sentence"]>();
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

/** Builds a completion request to explain an expression or find one to explain in a sentence. */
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
  const said = speakerAnonymiser<MisreadRequest["sentence"]>();
  const previous = req.previous.slice(-6).map(said);
  const candidates = req.candidates.map(({ expression, meaning, example }, n) => ({
    n,
    expression,
    meaning,
    example,
  }));
  return completion("misread", { candidates, previous, sentence: said(req.sentence) });
}

/** Builds a completion request for a short natural phrasing suggestion. */
export function suggestCompletion(req: SuggestRequest): Completion {
  return completion("suggest", {
    language: req.language,
    expression: req.expression,
    meaning: req.meaning,
    text: req.text,
  });
}

/** Builds a completion request to translate a short utterance for an asked phrase. */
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

/** Builds a completion request for company glossary term extraction. */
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
