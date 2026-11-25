// Edit-distance alignment of reference tokens and recognised tokens, over a whole file, because
// engines cut sentences differently. Among alignments of equal cost, the one that pairs similar
// tokens wins, so a misspelt word is paired with the word it stands for.
import { fold, similarity } from "./text.ts";

export interface Alignment {
  /** For each reference token, the index of the hypothesis token paired with it, or null. */
  pairs: (number | null)[];
  /** Substitutions, deletions and insertions: the numerator of the word error rate. */
  errors: number;
}

const DIAGONAL = 0;
const DELETE = 1;
const INSERT = 2;
/** Small enough that it only breaks ties, whatever the length of the file. */
const TIE = 1e-7;

function intern(list: string[]): { ids: Int32Array; vocabulary: string[] } {
  const index = new Map<string, number>();
  const ids = new Int32Array(list.length);
  list.forEach((token, i) => {
    let id = index.get(token);
    if (id === undefined) {
      id = index.size;
      index.set(token, id);
    }
    ids[i] = id;
  });
  return { ids, vocabulary: [...index.keys()] };
}

export function align(reference: string[], hypothesis: string[]): Alignment {
  const n = reference.length;
  const m = hypothesis.length;
  const ref = intern(reference);
  const hyp = intern(hypothesis);
  const cache = new Map<number, number>();
  const substitution = (i: number, j: number): number => {
    const a = ref.ids[i] ?? 0;
    const b = hyp.ids[j] ?? 0;
    const key = a * hyp.vocabulary.length + b;
    let cost = cache.get(key);
    if (cost === undefined) {
      const x = ref.vocabulary[a] ?? "";
      const y = hyp.vocabulary[b] ?? "";
      cost = x === y ? 0 : 1 - TIE * similarity(fold(x), fold(y));
      cache.set(key, cost);
    }
    return cost;
  };

  const moves = new Uint8Array((n + 1) * (m + 1));
  let previous = Float64Array.from({ length: m + 1 }, (_, j) => j);
  let row = new Float64Array(m + 1);
  moves.fill(INSERT, 1, m + 1);
  for (let i = 1; i <= n; i++) {
    row[0] = i;
    moves[i * (m + 1)] = DELETE;
    for (let j = 1; j <= m; j++) {
      let best = (previous[j - 1] as number) + substitution(i - 1, j - 1);
      let move = DIAGONAL;
      const deletion = (previous[j] as number) + 1;
      const insertion = (row[j - 1] as number) + 1;
      if (deletion < best) {
        best = deletion;
        move = DELETE;
      }
      if (insertion < best) {
        best = insertion;
        move = INSERT;
      }
      row[j] = best;
      moves[i * (m + 1) + j] = move;
    }
    [previous, row] = [row, previous];
  }

  const pairs: (number | null)[] = new Array(n).fill(null);
  let errors = 0;
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    const move = moves[i * (m + 1) + j];
    if (move === DIAGONAL) {
      i--;
      j--;
      pairs[i] = j;
      if (reference[i] !== hypothesis[j]) errors++;
    } else {
      if (move === DELETE) i--;
      else j--;
      errors++;
    }
  }
  return { pairs, errors };
}
