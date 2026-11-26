// The behaviour rules (AGENTS.md 7). Pure: nothing here does I/O.
export { DEV_USED_AS_IS } from "./data/dev_glossary.ts";
export { INTERPRETER_DATA } from "./data/interpreter.ts";
export { decide } from "./decide.ts";
export { gate } from "./gate.ts";
export {
  asksForAWord,
  guessLanguage,
  type InterpreterCommand,
  interpreterCommand,
} from "./interpreter.ts";
export {
  type Explanation,
  explanationFromGlossary,
  explanationFromModel,
  listenerIntervention,
  looksForListenerHelp,
} from "./listener.ts";
export { buildPack, DEFAULT_SETTINGS, type PackInput } from "./pack.ts";
export { type CultureEntry, lineSpans, type StoredSpan, shownSpans } from "./spans.ts";
export { keepSuggestion, wantsSuggestion } from "./suggestion.ts";
export type * from "./types.ts";
