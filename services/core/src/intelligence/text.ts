// Splitting a transcript into words that can be matched.

export interface Token {
  /** As said, without the punctuation around it. */
  surface: string;
  /** Lower case, NFC, straight apostrophes: what is matched. */
  norm: string;
  /** Punctuation right after the word: "", ",", ".", "?", "...". */
  after: string;
}

const EDGE = /^[^\p{L}\p{N}]*|[^\p{L}\p{N}]*$/gu;

export const normalise = (text: string): string =>
  text.normalize("NFC").toLowerCase().replaceAll("’", "'");

export function tokenise(text: string): Token[] {
  const tokens: Token[] = [];
  for (const part of text.normalize("NFC").replaceAll("…", "...").split(/\s+/)) {
    // "my...um" is two words.
    for (const piece of part.split(/(?<=\.\.\.|[,;:?!])(?=\p{L})/u)) {
      const surface = piece.replace(EDGE, "");
      const after = piece.slice(piece.indexOf(surface) + surface.length).replace(/["')\]]/g, "");
      if (surface !== "") tokens.push({ surface, norm: normalise(surface), after });
      else {
        const last = tokens.at(-1);
        // A dash or dots standing alone belong to the word before.
        if (last && last.after === "") last.after = after || piece;
      }
    }
  }
  return tokens;
}

/** The words of a phrase, as the automaton and the patterns see them. */
export const words = (phrase: string): string[] => tokenise(phrase).map((token) => token.norm);

export const endsSentence = (token: Token): boolean =>
  /[.?!]/.test(token.after) && !token.after.includes("...");

export const trailsOff = (token: Token): boolean => token.after.includes("...");
