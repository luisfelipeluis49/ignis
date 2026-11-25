// Matching over words: an Aho-Corasick automaton for the fixed phrases, and a small pattern
// syntax for collocations ("(a|b)" alternatives, "x?" optional, "..." up to six words).
import { normalise } from "./text.ts";

export interface Match<T> {
  /** Index of the first word. */
  start: number;
  /** Index after the last word. */
  end: number;
  value: T;
}

interface Node<T> {
  next: Map<string, Node<T>>;
  fail: Node<T> | null;
  out: { length: number; value: T }[];
}

const node = <T>(): Node<T> => ({ next: new Map(), fail: null, out: [] });

/** Aho-Corasick with words as the alphabet, so a match is always on word boundaries. */
export class AhoCorasick<T> {
  private readonly root = node<T>();
  private built = false;

  add(phrase: readonly string[], value: T): void {
    if (phrase.length === 0) return;
    if (this.built) throw new Error("add after build");
    let at = this.root;
    for (const word of phrase) {
      let to = at.next.get(word);
      if (!to) {
        to = node<T>();
        at.next.set(word, to);
      }
      at = to;
    }
    at.out.push({ length: phrase.length, value });
  }

  build(): void {
    const queue: Node<T>[] = [];
    for (const child of this.root.next.values()) {
      child.fail = this.root;
      queue.push(child);
    }
    for (let i = 0; i < queue.length; i++) {
      const parent = queue[i] as Node<T>;
      for (const [word, child] of parent.next) {
        let fail = parent.fail;
        while (fail && !fail.next.has(word)) fail = fail.fail;
        child.fail = fail?.next.get(word) ?? this.root;
        child.out.push(...child.fail.out);
        queue.push(child);
      }
    }
    this.built = true;
  }

  /** Every match, ordered by where it ends. */
  search(input: readonly string[]): Match<T>[] {
    const found: Match<T>[] = [];
    let at = this.root;
    for (const [i, word] of input.entries()) {
      while (at !== this.root && !at.next.has(word)) at = at.fail ?? this.root;
      at = at.next.get(word) ?? this.root;
      for (const { length, value } of at.out)
        found.push({ start: i + 1 - length, end: i + 1, value });
    }
    return found;
  }
}

type Element = { gap: true } | { gap: false; any: ReadonlySet<string>; optional: boolean };

export type Pattern = readonly Element[];

const MAX_GAP = 6;

export function compilePattern(source: string): Pattern {
  return normalise(source)
    .split(" ")
    .filter((part) => part !== "")
    .map((part): Element => {
      if (part === "...") return { gap: true };
      const optional = part.endsWith("?");
      const body = (optional ? part.slice(0, -1) : part).replace(/^\(|\)$/g, "");
      return { gap: false, any: new Set(body.split("|")), optional };
    });
}

function matchAt(pattern: Pattern, p: number, input: readonly string[], i: number): number {
  const element = pattern[p];
  if (!element) return i;
  if (element.gap) {
    for (let skip = 0; skip <= MAX_GAP && i + skip <= input.length; skip++) {
      const end = matchAt(pattern, p + 1, input, i + skip);
      if (end >= 0) return end;
    }
    return -1;
  }
  const word = input[i];
  if (word !== undefined && element.any.has(word)) {
    const end = matchAt(pattern, p + 1, input, i + 1);
    if (end >= 0) return end;
  }
  return element.optional ? matchAt(pattern, p + 1, input, i) : -1;
}

/** The first place the pattern matches, as [start, end), or null. */
export function findPattern(pattern: Pattern, input: readonly string[]): [number, number] | null {
  for (let start = 0; start < input.length; start++) {
    const end = matchAt(pattern, 0, input, start);
    if (end > start) return [start, end];
  }
  return null;
}
