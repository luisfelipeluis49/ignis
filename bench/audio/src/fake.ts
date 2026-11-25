// A scripted recogniser: it "hears" what the labels say, changed by a rendering rule, and answers
// when the audio that holds it has arrived. For testing the harness only; it measures nothing.
import type { AsrAdapter, AsrResult, AsrStream } from "../../../services/core/src/asr/types.ts";
import type { Recording, Utterance, Word } from "./corpus.ts";
import { CHUNK_MS, endFrame, sendPlan } from "./runner.ts";
import { BYTES_PER_MS } from "./wav.ts";

/** What the fake writes for a word; null drops it. `ordinal` counts switch words from 0. */
export type Render = (word: Word, utterance: Utterance, ordinal: number) => string | null;

export const keeps: Render = (word) => word.w;
export const translates: Render = (word, u) =>
  word.lang === u.language ? word.w : (word.translations?.[0] ?? word.w);
export const drops: Render = (word, u) => (word.lang === u.language ? word.w : null);
/** Changes the first letter and loses one near the end: close, but not the word. */
const misspelling = (w: string) => `${w[0] === "o" ? "a" : "o"}${w.slice(1, -2)}${w.slice(-1)}`;
export const misspells: Render = (word, u) =>
  word.lang === u.language ? word.w : misspelling(word.w);
const CYCLE: Render[] = [keeps, keeps, translates, misspells, drops];
/** Keeps, keeps, translates, misspells, drops, over and over. */
export const mixed: Render = (word, u, ordinal) =>
  (CYCLE[ordinal % CYCLE.length] as Render)(word, u, ordinal);

export interface FakeOptions {
  render?: Render;
  /** Chunks between the last chunk of a sentence and its final. */
  finalAfterChunks?: number;
}

export function scriptedFake(recording: Recording, options: FakeOptions = {}): AsrAdapter {
  const { render = mixed, finalAfterChunks = 15 } = options;
  const { labels, pcm } = recording;
  const plan = sendPlan(labels, Math.ceil(pcm.byteLength / (CHUNK_MS * BYTES_PER_MS)));
  const position = new Map(plan.map((chunk, i) => [chunk.frame, i]));
  /** Results due after the chunk at each position of the plan. */
  const script = new Map<number, AsrResult[]>();
  const at = (chunk: number, kind: AsrResult["kind"], heard: string[], u: Utterance) => {
    const due = Math.min(chunk, plan.length - 1);
    const result: AsrResult = { kind, text: heard.join(" "), language: u.language, words: [] };
    script.set(due, [...(script.get(due) ?? []), result]);
  };
  let ordinal = 0;
  for (const utterance of labels.utterances) {
    const heard: string[] = [];
    let last = 0;
    for (const word of utterance.words) {
      const text = render(word, utterance, ordinal);
      if (word.lang !== utterance.language) ordinal++;
      last = position.get(endFrame(word.end)) ?? plan.length - 1;
      if (text === null) continue;
      heard.push(text);
      at(last + 3, "partial", heard, utterance);
    }
    if (heard.length) at(last + finalAfterChunks, "final", heard, utterance);
  }

  return {
    async open(): Promise<AsrStream> {
      let sent = 0;
      let closed = false;
      const queue: AsrResult[] = [];
      let wake: (() => void) | undefined;
      return {
        async send() {
          queue.push(...(script.get(sent++) ?? []));
          wake?.();
        },
        async *results() {
          for (;;) {
            const next = queue.shift();
            if (next) yield next;
            else if (closed) return;
            else
              await new Promise<void>((resolve) => {
                wake = resolve;
              });
          }
        },
        async close() {
          closed = true;
          wake?.();
        },
      };
    },
  };
}
