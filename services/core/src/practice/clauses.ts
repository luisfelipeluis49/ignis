// Cuts the model's stream into what is synthesised one piece at a time (7.11: speech starts at
// the first complete clause). The first piece may end at a comma; later ones are sentences, which
// sound better.
const FIRST_END = /[.!?…]+["')\]]*\s+|[,;:]\s+/g;
const SENTENCE_END = /[.!?…]+["')\]]*\s+/g;
/** A shorter first piece is not worth cutting at a comma. */
const MIN_FIRST_CHARS = 12;

export class Clauses {
  private rest = "";
  private cut = false;

  /** The clauses completed by this piece of the stream. */
  push(piece: string): string[] {
    this.rest += piece;
    const out: string[] = [];
    for (;;) {
      const end = this.end();
      if (end === null) return out;
      const clause = this.rest.slice(0, end).trim();
      this.rest = this.rest.slice(end);
      if (!clause) continue;
      out.push(clause);
      this.cut = true;
    }
  }

  flush(): string[] {
    const last = this.rest.trim();
    this.rest = "";
    return last ? [last] : [];
  }

  private end(): number | null {
    for (const match of this.rest.matchAll(this.cut ? SENTENCE_END : FIRST_END)) {
      if (/^[,;:]/.test(match[0]) && match.index < MIN_FIRST_CHARS) continue;
      return match.index + match[0].length;
    }
    return null;
  }
}
