// The echo guard (AGENTS.md 7.11): a sentence that matches what Ignis just said is Ignis coming
// back through the microphone. It is dropped, never answered.
import { words } from "../intelligence/text.ts";

/** How long after a line ended its echo may still arrive as a transcript. */
export const ECHO_TAIL_MS = 2000;
/** After the line, a shorter part of it may well be the person repeating it. */
const MIN_WORDS_AFTER = 3;

export interface Spoken {
  text: string;
  /** Null while the line is being spoken. */
  endedAt: number | null;
}

const joined = (list: readonly string[]) => ` ${list.join(" ")} `;

export function isEcho(sentence: string, spoken: readonly Spoken[], now: number): boolean {
  const said = words(sentence);
  if (!said.length) return false;
  const recent = spoken.filter(
    (line) => line.endedAt === null || now - line.endedAt <= ECHO_TAIL_MS,
  );
  const wanted = joined(said);
  // A whole line of Ignis's, however short.
  if (recent.some((line) => joined(words(line.text)) === wanted)) return true;
  const speaking = recent.some((line) => line.endedAt === null);
  if (!speaking && said.length < MIN_WORDS_AFTER) return false;
  // An echo may run from one line into the next.
  return joined(recent.flatMap((line) => words(line.text))).includes(wanted);
}
