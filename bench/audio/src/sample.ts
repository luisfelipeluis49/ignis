// The synthetic sample: the committed labels in ../sample are made up, and the audio for them is
// generated here (a tone where a word is said, silence elsewhere). No real speech.
import { copyFileSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Labels } from "./corpus.ts";
import { SAMPLE_RATE, writeWav } from "./wav.ts";

export const SAMPLE = fileURLToPath(new URL("../sample", import.meta.url));

export function tonePcm(labels: Labels): Uint8Array {
  const words = labels.utterances.flatMap((u) => u.words);
  const seconds = Math.max(...words.map((w) => w.end)) + 1;
  const samples = new Int16Array(Math.ceil(seconds * SAMPLE_RATE));
  for (const word of words) {
    const last = Math.floor(word.end * SAMPLE_RATE);
    for (let i = Math.floor(word.start * SAMPLE_RATE); i < last; i++)
      samples[i] = Math.round(3000 * Math.sin((2 * Math.PI * 220 * i) / SAMPLE_RATE));
  }
  return new Uint8Array(samples.buffer);
}

export function writeSample(folder: string): void {
  for (const name of readdirSync(SAMPLE)) {
    if (!name.endsWith(".labels.json")) continue;
    const labels = JSON.parse(readFileSync(join(SAMPLE, name), "utf8")) as Labels;
    copyFileSync(join(SAMPLE, name), join(folder, name));
    writeFileSync(join(folder, `${labels.id}.wav`), writeWav(tonePcm(labels)));
  }
}
