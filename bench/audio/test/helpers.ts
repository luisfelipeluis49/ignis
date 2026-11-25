// Hand-built corpora for the tests. Nothing here is real speech.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Labels, Language, Recording, Utterance } from "../src/corpus.ts";
import { lexicon, scoreFile } from "../src/metrics.ts";
import type { FileRun } from "../src/runner.ts";
import { tonePcm } from "../src/sample.ts";
import { writeWav } from "../src/wav.ts";

/** A sentence and its switch words with their translations. */
export type Sentence = [Language, string, Record<string, string[]>?];

export function labels(sentences: Sentence[], id = "rec-1", keyterms: string[] = []): Labels {
  let t = 0.5;
  const utterances: Utterance[] = sentences.map(([language, text, switches = {}]) => {
    const words = text.split(" ").map((w) => {
      const translations = switches[w];
      const other: Language = language === "en" ? "pt-BR" : "en";
      const word = {
        w,
        start: +t.toFixed(2),
        end: +(t + 0.3).toFixed(2),
        lang: translations ? other : language,
        ...(translations ? { translations } : {}),
      };
      t += 0.4;
      return word;
    });
    t += 2;
    return { speaker: "spk-1", language, words };
  });
  return {
    format: "ignis-audio-labels/1",
    id,
    synthetic: true,
    languagePair: "en__pt-BR",
    keyterms,
    speakers: [{ id: "spk-1" }],
    utterances,
  };
}

export const recording = (l: Labels): Recording => ({ labels: l, pcm: tonePcm(l) });

/** Scores a transcript given as one final per string. */
export function score(l: Labels, ...finals: string[]) {
  const run: FileRun = {
    connectMs: 0,
    sentAt: new Map(),
    results: finals.map((text) => ({ atMs: 0, kind: "final" as const, text })),
  };
  return scoreFile(l, run, lexicon([l]));
}

export const temporary = () => mkdtempSync(join(tmpdir(), "ignis-bench-test-"));

export function writeCorpus(all: Labels[], folder = temporary()): string {
  for (const l of all) {
    writeFileSync(join(folder, `${l.id}.labels.json`), JSON.stringify(l));
    writeFileSync(join(folder, `${l.id}.wav`), writeWav(tonePcm(l)));
  }
  return folder;
}
