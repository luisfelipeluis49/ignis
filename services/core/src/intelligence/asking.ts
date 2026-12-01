// "How do you say …?" (AGENTS.md 7.1 cases 2 to 4, 7.8). The words are a question only at the
// start of a clause: after a subject and a verb they are part of a statement.
import type { Language } from "@ignis/contracts";
import type { Compiled, Phrase } from "./compile.ts";
import type { Match } from "./matcher.ts";
import type { Token } from "./text.ts";

export interface Asking {
  /** A colleague named in the question: they answer, so the card is a silent hint. */
  partner: string | null;
  ignis: boolean;
  /** "in Portuguese". */
  wanted: Language | null;
  /** The words asked about, as [start, end) in the tokens. Empty when there are none yet. */
  target: [number, number];
}

export interface AskingScan {
  /** The sentence's question, or null. */
  asked: Asking | null;
  /** Words after any asking phrase, asked or quoted: never a switch of their own. */
  masked: [number, number][];
}

/** Where the clause that starts at or after `from` ends. */
function clauseEnd(tokens: readonly Token[], from: number): number {
  for (let i = from; i < tokens.length; i++) if (tokens[i]?.after) return i + 1;
  return tokens.length;
}

function startsClause(
  tokens: readonly Token[],
  matches: readonly Match<Phrase>[],
  start: number,
): boolean {
  let at = start;
  while (at > 0) {
    if (tokens[at - 1]?.after) return true;
    const skipped = matches.find(
      ({ end, value }) =>
        end === at &&
        (value.type === "opener" || value.type === "participant" || value.type === "ignis"),
    );
    if (!skipped) return false;
    at = skipped.start;
  }
  return true;
}

export function scanAsking(
  tokens: readonly Token[],
  matches: readonly Match<Phrase>[],
  compiled: Compiled,
  speaker: string | null,
): AskingScan {
  const claimedByParticipant = (start: number) =>
    matches.some((other) => other.value.type === "participant" && other.start === start);
  const phrases = matches
    .filter(
      ({ start, value }) =>
        value.type === "asking" &&
        !(
          claimedByParticipant(start) &&
          matches.some((m) => m.value.type === "ignis" && m.start === start)
        ),
    )
    .sort((a, b) => a.start - b.start || b.end - a.end);
  const masked = phrases.map(({ end }): [number, number] => [end, clauseEnd(tokens, end)]);
  const question = phrases.find(({ start }) => startsClause(tokens, matches, start));
  if (!question) return { asked: null, masked };

  let from = question.end;
  let to = clauseEnd(tokens, from);
  let wanted: Language | null = null;
  // Trailing "in Portuguese", names and openers are not what is asked about.
  for (;;) {
    const trailing = matches.find(
      ({ start, end, value }) =>
        end === to &&
        start >= from &&
        (value.type === "in_language" || value.type === "participant" || value.type === "ignis"),
    );
    if (!trailing) break;
    if (trailing.value.type === "in_language") wanted = trailing.value.language;
    to = trailing.start;
  }
  // "…, in Portuguese?"
  for (const { start, value } of matches)
    if (value.type === "in_language" && start >= question.end) wanted = value.language;
  while (from < to - 1 && compiled.articles.has(tokens[from]?.norm ?? "")) from++;

  // A name counts when it addresses someone: before the question, or outside the asked words.
  const named = matches.filter(
    ({ start, end, value }) =>
      (value.type === "participant" || value.type === "ignis") &&
      (end <= question.start || start >= to),
  );
  const participant = named.find(
    ({ value }) => value.type === "participant" && value.user_id !== speaker,
  );
  const partner = participant?.value.type === "participant" ? participant.value.user_id : null;
  // A participant's name wins over a variant of Ignis spelled the same.
  const unclaimed = (start: number) =>
    !matches.some((other) => other.value.type === "participant" && other.start === start);
  const ignis =
    named.some(({ start, value }) => value.type === "ignis" && unclaimed(start)) ||
    // An asking phrase may begin with the name itself.
    (unclaimed(question.start) &&
      matches.some((m) => m.value.type === "ignis" && m.start === question.start));
  return { asked: { partner, ignis, wanted, target: [from, to] }, masked };
}
