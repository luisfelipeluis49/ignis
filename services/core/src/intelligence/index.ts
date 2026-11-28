// The behaviour rules (AGENTS.md 7). Pure: nothing here does I/O.
export { DEV_USED_AS_IS } from "./data/dev_glossary.ts";
export { INTERPRETER_DATA } from "./data/interpreter.ts";
export { CANDIDATE_SIGNALS, decide } from "./decide.ts";
export { gate, SETTLED_MS, spokenLanguage } from "./gate.ts";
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
  misreadExplanation,
} from "./listener.ts";
export { buildPack, DEFAULT_SETTINGS, type PackInput } from "./pack.ts";
export {
  APPROVERS,
  approvedEntries,
  entryKey,
  findEntry,
  type MisreadCandidate,
  misreadCandidates,
  type PragmaticEntry,
  parseCatalogue,
} from "./pragmatics.ts";
export { lineSpans, type StoredSpan, shownSpans } from "./spans.ts";
export { keepSuggestion, wantsSuggestion } from "./suggestion.ts";
export type * from "./types.ts";
