// What is said to Ignis about interpreter mode (AGENTS.md 7.9). Pure. A command needs Ignis's
// name at the start or the end of a sentence, or follows a sentence that had it. "On" is the
// whole of what is said: anything left over ("translate fila") asks for a word (7.8). "Off" is
// safe to get wrong, so any variant of the name does it.
import type { Language } from "@ignis/contracts";
import { compile } from "./compile.ts";
import { INTERPRETER_DATA, type InterpreterData } from "./data/interpreter.ts";
import { tokenise, words } from "./text.ts";
import type { ContextPack } from "./types.ts";

export interface InterpreterCommand {
  command: "on" | "off" | null;
  /** An off said with a stop word ("Ignis, stop"), not by declining translation: only such a
   * one ends a room's meeting (F1). */
  explicitStop: boolean;
  /** Of the command's words. */
  language: Language | null;
  /** Ignis's name is somewhere in the text: the sentence is for Ignis. */
  named: boolean;
  /** It ends in a sentence with the name that is no command: a short request may follow. */
  followUp: boolean;
}

export interface Addressing {
  nameVariants: readonly string[];
  /** Display names of people present: such a name is theirs, except to say stop. */
  participantNames: readonly string[];
  /** The sentence before had Ignis's name and was no command, just now. */
  followUp?: boolean;
}

/** Recognisers write accents and apostrophes as they like. */
const fold = (word: string) =>
  word
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replaceAll("'", "");
const folded = (phrase: string) => words(phrase).map(fold);
const joined = (phrases: readonly string[]) => phrases.map((p) => folded(p).join(" "));
/** A follow-up is short. */
const MAX_FOLLOW_UP_WORDS = 6;

type Said = readonly string[];

const startsWith = (said: Said, phrase: Said, at = 0) => phrase.every((w, i) => said[at + i] === w);

const contains = (said: Said, phrases: readonly string[]) => {
  const text = ` ${said.join(" ")} `;
  return joined(phrases).some((phrase) => text.includes(` ${phrase} `));
};

/** Removes any of the phrases from both ends, as often as they are there. */
function trim(said: Said, phrases: readonly Said[]): string[] {
  const rest = [...said];
  for (let again = true; again; ) {
    again = false;
    for (const phrase of phrases) {
      if (!phrase.length || phrase.length > rest.length) continue;
      if (startsWith(rest, phrase)) rest.splice(0, phrase.length);
      else if (startsWith(rest, phrase, rest.length - phrase.length))
        rest.splice(rest.length - phrase.length);
      else continue;
      again = true;
    }
  }
  return rest;
}

/** Without the fillers, wherever they are: "traduz aí pra gente". */
function without(said: Said, fillers: readonly Said[]): string {
  let text = ` ${said.join(" ")} `;
  for (const filler of fillers) text = text.replaceAll(` ${filler.join(" ")} `, " ");
  return text.trim();
}

function asksForTheMode(said: Said, data: InterpreterData): boolean {
  const text = without(said, data.fillers.map(folded));
  const forms = (verbs: readonly string[], whom: readonly string[]) =>
    joined(verbs).flatMap((verb) => whom.map((w) => (w ? `${verb} ${w}` : verb)));
  const requests = [
    ...forms(data.translate, ["", ...joined(data.beneficiaries)]),
    ...forms(data.speak, joined(data.speak_beneficiaries)),
  ];
  return ["", ...joined(data.prefixes), ...joined(data.invitations)].some((prefix) =>
    requests.some((request) => text === (prefix ? `${prefix} ${request}` : request)),
  );
}

/** "don't translate", "não precisa mais traduzir": clause by clause, so "no, translate" is not. */
function negated(clause: Said, data: InterpreterData): boolean {
  if (contains(clause, data.invitations)) return false;
  const gap = new Set(data.negation_gap.flatMap(folded));
  const verbs = [...data.translate, ...data.speak].map(folded);
  return data.negators.map(folded).some((negator) =>
    clause.some((_, at) => {
      if (!startsWith(clause, negator, at)) return false;
      for (let i = at + negator.length; i < clause.length; i++) {
        if (verbs.some((verb) => startsWith(clause, verb, i))) return true;
        if (!gap.has(clause[i] as string)) return false;
      }
      return false;
    }),
  );
}

/** "stop": a stop word. "decline": translation is refused ("don't translate"). */
function asksToStop(clauses: readonly Said[], data: InterpreterData): "stop" | "decline" | null {
  // A short stop word counts only at the end, in a clause of words that add nothing.
  const fillers = new Set([...data.stop_fillers, ...data.fillers].flatMap(folded));
  const stops = new Set(data.stop_words.flatMap(folded));
  const said = clauses.map((clause) => trim(clause, data.fillers.map(folded)));
  const last = said.findLast((clause) => clause.length) ?? [];
  if (stops.has(last.at(-1) ?? "") && last.slice(0, -1).every((w) => fillers.has(w))) return "stop";
  const declines =
    contains(clauses.flat(), data.stop_phrases) || clauses.some((clause) => negated(clause, data));
  return declines ? "decline" : null;
}

/** The text's sentences, each as its clauses of folded words. */
function sentences(text: string): string[][][] {
  const found: string[][][] = [[[]]];
  for (const { norm, after } of tokenise(text)) {
    found.at(-1)?.at(-1)?.push(fold(norm));
    // Dots that trail off do not end a sentence.
    if (/[.?!]/.test(after) && !after.includes("...")) found.push([[]]);
    else if (after) found.at(-1)?.push([]);
  }
  return found.map((s) => s.filter((c) => c.length)).filter((s) => s.length);
}

/** The clauses without their first `from` words and what follows the first `to`. */
function slice(clauses: readonly Said[], from: number, to: number): string[][] {
  let at = 0;
  return clauses
    .map((clause) => {
      const offset = at;
      at += clause.length;
      return clause.filter((_, i) => offset + i >= from && offset + i < to);
    })
    .filter((clause) => clause.length);
}

export function interpreterCommand(text: string, addressing: Addressing): InterpreterCommand {
  const names = new Set(addressing.nameVariants.flatMap(folded));
  const people = new Set(addressing.participantNames.map((name) => folded(name)[0] ?? ""));
  const languages = Object.entries(INTERPRETER_DATA) as [Language, InterpreterData][];
  const openers = new Set(languages.flatMap(([, d]) => d.openers.flatMap(folded)));
  const result: InterpreterCommand = {
    command: null,
    explicitStop: false,
    language: null,
    named: false,
    followUp: false,
  };
  let follows = addressing.followUp === true;

  for (const clauses of sentences(text)) {
    const said = clauses.flat();
    const named = said.some((w) => names.has(w));
    result.named ||= named;
    let start = 0;
    while (openers.has(said[start] ?? "")) start++;
    const first = names.has(said[start] ?? "") ? said[start] : undefined;
    const last = names.has(said.at(-1) ?? "") ? said.at(-1) : undefined;
    const name = first ?? last;
    // What is said besides the name and what leads to it.
    let from = first ? start + 1 : 0;
    while (first && names.has(said[from] ?? "")) from++;
    const rest = slice(clauses, from, said.length - (!first && last ? 1 : 0));
    const body = rest.flat();

    // A participant's name wins over a variant spelled the same (7.2).
    const mayAsk = name
      ? !people.has(name)
      : !named && follows && body.length <= MAX_FOLLOW_UP_WORDS;
    const stops = name
      ? languages.map((entry) => ({ entry, kind: asksToStop(rest, entry[1]) }))
      : [];
    const explicit = stops.find(({ kind }) => kind === "stop");
    const stop = (explicit ?? stops.find(({ kind }) => kind))?.entry;
    result.explicitStop ||= explicit !== undefined;
    const on =
      !stop && mayAsk ? languages.find(([, data]) => asksForTheMode(body, data)) : undefined;
    if (stop || on) {
      result.command = stop ? "off" : "on";
      result.language = (stop ?? on)?.[0] ?? null;
    }
    follows = named && !stop && !on && !(name !== undefined && people.has(name));
  }
  result.followUp = follows;
  return result;
}

/** A quick guess from function words (7.9); the translation model has the last word. */
export function guessLanguage(text: string, fallback: Language): Language {
  const said = words(text);
  const ranked = (Object.entries(INTERPRETER_DATA) as [Language, InterpreterData][])
    .map(([language, data]) => {
      const own = new Set(data.function_words.split("|"));
      return { language, n: said.filter((w) => own.has(w)).length };
    })
    .sort((a, b) => b.n - a.n);
  const [best, next] = ranked;
  return best && best.n > (next?.n ?? 0) ? best.language : fallback;
}

/** Whether the sentence asks how to say something, by the gate's own phrases (7.8). */
export function asksForAWord(text: string, pack: ContextPack): boolean {
  return compile(pack)
    .automaton.search(words(text))
    .some(({ value }) => value.type === "asking");
}
