// Context packs (AGENTS.md 9.1): what the fast path knows, compiled at session start so that it
// never waits for the database. A pack holds the session user's own word cards, nobody else's.
import type { Language, Term } from "@ignis/contracts";
import { buildPack } from "../intelligence/pack.ts";
import { words } from "../intelligence/text.ts";
import type { ContextPack, GlossaryTerm, Participant } from "../intelligence/types.ts";
import type { WordCard } from "./types.ts";

export const MAX_KEYTERMS = 100;
export const MAX_RECENT_CARDS = 20;
const NAME = "Ignis";

export interface RecentCard {
  expression: string;
  meaning: string | null;
  language: Language;
}

export interface SessionPack {
  pack: ContextPack;
  /** For the recogniser, at most MAX_KEYTERMS. */
  keyterms: string[];
  /** The session user's own, newest first. Nothing in the fast path reads them yet. */
  cards: RecentCard[];
}

export interface PackSource {
  company_id: string;
  session_id: string;
  /** The session's user first; the others are invited colleagues. */
  participants: Participant[];
  /** The company's approved terms, oldest first. */
  terms: Term[];
  /** How often each was said, by term id. */
  uses: ReadonlyMap<string, number>;
  /** Used to order terms only: never sent anywhere. */
  title: string | null;
  cards: readonly WordCard[];
  /** Added to the gate's entries (the development glossary). */
  extra?: readonly GlossaryTerm[];
}

export const normalized = (surface: string): string =>
  words(surface).join(" ") || surface.toLowerCase();

export function compilePack(source: PackSource): SessionPack {
  const title = ` ${words(source.title ?? "").join(" ")} `;
  const inTitle = (term: Term) => Number(title.includes(` ${normalized(term.surface)} `));
  const uses = (term: Term) => source.uses.get(term.term_id) ?? 0;
  // The terms the title says first, then the most used, then the oldest.
  const terms = [...source.terms].sort((a, b) => inTitle(b) - inTitle(a) || uses(b) - uses(a));
  const keyterms = [
    ...new Set([
      NAME,
      ...terms.filter(inTitle).map((t) => t.surface),
      ...source.participants.map((p) => p.display_name),
      ...terms.map((t) => t.surface),
    ]),
  ].slice(0, MAX_KEYTERMS);
  const entries: GlossaryTerm[] = terms.map((term) => ({
    surface: term.surface,
    normalized: normalized(term.surface),
    language: term.language,
    kind: term.kind,
    meaning: term.meaning,
    meaning_language: term.meaning_language,
    plain: term.plain ?? null,
  }));
  const cards = [...source.cards]
    .sort((a, b) => b.last_moment_at.localeCompare(a.last_moment_at))
    .slice(0, MAX_RECENT_CARDS)
    .map(({ expression, meaning, language }) => ({ expression, meaning, language }));
  return {
    pack: buildPack({
      company_id: source.company_id,
      session_id: source.session_id,
      participants: source.participants,
      terms: [...entries, ...(source.extra ?? [])],
    }),
    keyterms,
    cards,
  };
}

/** A new pack in which exactly these people are on Ignis. Packs are never changed in place. */
export function withOnIgnis(pack: ContextPack, user_ids: ReadonlySet<string>): ContextPack {
  return {
    ...pack,
    participants: pack.participants.map((p) => ({ ...p, on_ignis: user_ids.has(p.user_id) })),
  };
}
