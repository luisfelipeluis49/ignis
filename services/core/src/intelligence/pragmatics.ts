// The pragmatics catalogue and misreading alerts (F5, AGENTS.md 7.6, D-030, D-076). Pure: the
// file is read elsewhere (../pragmatics.ts). Every word a person is shown about a culture comes
// from an approved entry; a model only says whether a sentence uses one of them in that sense.
import type { Language } from "@ignis/contracts";
import { compile } from "./compile.ts";
import { compilePattern, findPattern, type Pattern } from "./matcher.ts";
import { words } from "./text.ts";
import type { ContextPack, Participant, TranscriptUpdate } from "./types.ts";

/** Who may approve an entry (D-076). */
export const APPROVERS: readonly string[] = ["Tasnim", "Matheus"];
/** A model is offered at most this many entries for a sentence. */
export const MAX_CANDIDATES = 3;

export type Meanings = Partial<Record<Language, string>>;

export interface PragmaticEntry {
  id: string;
  /** The language the pattern is said in. */
  language: Language;
  /** The syntax of matcher.ts. */
  pattern: string;
  /** The usual form, as a card names it. */
  expression: string;
  /** By the language each text is written in. */
  intended_meaning: Meanings;
  misread_meaning: Meanings;
  example: string;
  status: "draft" | "approved";
  reviewed_by: string;
  version: number;
}

const LANGUAGES: readonly string[] = ["en", "pt-BR", "es-419"];

const filled = (value: unknown): value is string =>
  typeof value === "string" && value.trim() !== "";

const meanings = (value: unknown): value is Meanings =>
  typeof value === "object" &&
  value !== null &&
  Object.keys(value).length > 0 &&
  Object.entries(value).every(([language, text]) => LANGUAGES.includes(language) && filled(text));

/** A catalogue file's content, checked. Throws, naming the entry by id or place only. */
export function parseCatalogue(content: unknown): PragmaticEntry[] {
  if (!Array.isArray(content)) throw new Error("a pragmatics catalogue is a list of entries");
  const ids = new Set<string>();
  return content.map((value, index) => {
    const e = (value ?? {}) as Record<string, unknown>;
    const name = filled(e.id) ? e.id : `number ${index + 1}`;
    const good =
      filled(e.id) &&
      !ids.has(e.id) &&
      LANGUAGES.includes(e.language as string) &&
      filled(e.pattern) &&
      // An alternative is one word: matcher.ts splits a pattern at its spaces.
      !/\([^)]*\s/.test(e.pattern) &&
      filled(e.expression) &&
      meanings(e.intended_meaning) &&
      meanings(e.misread_meaning) &&
      filled(e.example) &&
      (e.status === "draft" || e.status === "approved") &&
      typeof e.reviewed_by === "string" &&
      Number.isInteger(e.version);
    if (!good) throw new Error(`pragmatics catalogue: bad entry ${name}`);
    ids.add(name);
    return e as unknown as PragmaticEntry;
  });
}

const reviewed = (entry: PragmaticEntry): boolean =>
  entry.status === "approved" && entry.reviewed_by.trim() !== "";

/** The only entries anybody may be shown: approved, and by an approver. */
export function approvedEntries(
  entries: readonly PragmaticEntry[],
  approvers: readonly string[] = APPROVERS,
): PragmaticEntry[] {
  return entries.filter((entry) => reviewed(entry) && approvers.includes(entry.reviewed_by));
}

/** What names an entry as it was when a hover span was kept. */
export const entryKey = ({ id, version }: Pick<PragmaticEntry, "id" | "version">): string =>
  `${id}@${version}`;

const patterns = new WeakMap<PragmaticEntry, Pattern>();

/** Where an approved entry's words are among `said`, or null. A draft never matches. */
export function findEntry(entry: PragmaticEntry, said: readonly string[]): [number, number] | null {
  if (!reviewed(entry)) return null;
  let pattern = patterns.get(entry);
  if (!pattern) {
    pattern = compilePattern(entry.pattern);
    patterns.set(entry, pattern);
  }
  return findPattern(pattern, said);
}

export interface MisreadCandidate {
  entry: PragmaticEntry;
  /** What marks it as shown, so that it is shown once. */
  keys: string[];
}

/**
 * The entries a sentence's words fit, for one listener: only when their own language is not the
 * sentence's and the entry has a text in theirs, never one already shown to them, and not words
 * the company uses as they are. The caller has applied the listener rules (looksForListenerHelp).
 */
export function misreadCandidates(
  sentence: Pick<TranscriptUpdate, "text" | "language">,
  listener: Participant,
  pack: ContextPack,
  entries: readonly PragmaticEntry[],
  explained: ReadonlySet<string>,
): MisreadCandidate[] {
  if (sentence.language === listener.native_language) return [];
  const said = words(sentence.text);
  const found: MisreadCandidate[] = [];
  for (const entry of entries) {
    if (found.length === MAX_CANDIDATES) break;
    if (entry.language !== sentence.language) continue;
    if (!entry.intended_meaning[listener.native_language]) continue;
    const at = findEntry(entry, said);
    if (!at) continue;
    const quoted = said.slice(...at).join(" ");
    const keys = [`catalogue:${entry.id}`, words(entry.expression).join(" "), quoted];
    if (keys.some((key) => explained.has(key))) continue;
    if (
      compile(pack)
        .terms.get(quoted)
        ?.some((term) => term.kind === "used_as_is")
    )
      continue;
    found.push({ entry, keys });
  }
  return found;
}
