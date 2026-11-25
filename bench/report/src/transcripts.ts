// Transcripts for the report bake-off, as the ReportRequest the backend would build. The committed
// file is synthetic. Real transcripts are consented personal data: they stay outside the checkout.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { LANGUAGES, type Language, type ReportWordNeeded } from "@ignis/contracts";
import type { ReportRequest } from "../../../services/core/src/models/types.ts";
import { BenchError } from "../../audio/src/errors.ts";

export const SYNTHETIC = fileURLToPath(new URL("../transcripts/synthetic.json", import.meta.url));

/** A synthetic word's confidence, unless the sentence says otherwise. */
const SURE = 0.98;

interface Line {
  text: string;
  language?: Language;
  /** Synthetic files: the words the "recogniser" was unsure of. */
  unsure?: Record<string, number>;
  /** Real files: every word with the recogniser's confidence. */
  words?: { text: string; confidence: number }[];
}

interface Transcript {
  id: string;
  learning_language: Language;
  native_language: Language;
  sentences: Line[];
  words_needed?: ReportWordNeeded[];
}

export interface Loaded {
  synthetic: boolean;
  requests: ReportRequest[];
}

const bare = (word: string) => word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");

export function loadTranscripts(path = SYNTHETIC): Loaded {
  let file: { synthetic?: unknown; transcripts?: Transcript[] };
  try {
    file = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    // The parser's message would quote the file.
    throw new BenchError("the transcripts file cannot be read as JSON");
  }
  const { synthetic, transcripts } = file;
  if (typeof synthetic !== "boolean" || !Array.isArray(transcripts) || !transcripts.length)
    throw new BenchError('a transcripts file is {"synthetic": true|false, "transcripts": [...]}');
  const requests = transcripts.map((transcript, index): ReportRequest => {
    const { id, learning_language, native_language, sentences, words_needed = [] } = transcript;
    const bad = new BenchError(`transcript ${index + 1} is malformed`);
    if (typeof id !== "string" || !/^[\w.-]+$/.test(id) || !Array.isArray(sentences)) throw bad;
    if (!LANGUAGES.includes(learning_language) || !LANGUAGES.includes(native_language)) throw bad;
    return {
      session_id: id,
      learning_language,
      native_language,
      words_needed,
      sentences: sentences.map(({ text, language, unsure = {}, words }, n) => {
        if (typeof text !== "string") throw bad;
        // A real transcript without confidences would pass or fail the guard for the wrong reason.
        if (!synthetic && !words) throw bad;
        const made = () =>
          text.split(/\s+/).map((word) => {
            const own = bare(word);
            return { text: own, confidence: unsure[own] ?? SURE };
          });
        return {
          segment_id: `${id}-${n + 1}`,
          text,
          language: language ?? learning_language,
          words: words ?? made(),
        };
      }),
    };
  });
  return { synthetic, requests };
}
