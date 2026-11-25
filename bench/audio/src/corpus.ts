// The corpus: a folder of <id>.wav and <id>.labels.json (see CORPUS.md). Validation messages name
// files, fields and positions, never what was said.
import { readdirSync, readFileSync, realpathSync } from "node:fs";
import { join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { BenchError } from "./errors.ts";
import { fold, tokens } from "./text.ts";
import { BYTES_PER_MS, readWav } from "./wav.ts";

export const FORMAT = "ignis-audio-labels/1";
export const LANGUAGES = ["en", "pt-BR", "es-419"] as const;
export type Language = (typeof LANGUAGES)[number];
/** Everyone recorded consents to their speech being sent to each of these (docs/plans/M2.md). */
export const VENDORS = ["deepgram", "soniox", "gladia", "elevenlabs", "assemblyai"] as const;
export const WITHDRAWAL = "delete-by-speaker-id";

export interface Word {
  w: string;
  /** Seconds from the start of the file. */
  start: number;
  end: number;
  lang: Language;
  /** Switch words only: what a recogniser that translates might write instead. */
  translations?: string[];
}

export interface Utterance {
  speaker: string;
  /** The language of the sentence. A word in another language is a switch point. */
  language: Language;
  words: Word[];
}

export interface Consent {
  date: string;
  vendors: string[];
  retention: string;
  withdrawal: typeof WITHDRAWAL;
}

export interface Labels {
  format: typeof FORMAT;
  id: string;
  synthetic: boolean;
  languagePair: string;
  keyterms: string[];
  /** Real recordings: true only if every voice that can be heard is listed under speakers. */
  allVoicesListed?: boolean;
  speakers: { id: string; consent?: Consent }[];
  utterances: Utterance[];
}

export interface Recording {
  labels: Labels;
  pcm: Uint8Array;
}

/**
 * Alignment is quadratic: an hour of speech (about 12,000 words) takes about 1 GB. Longer
 * recordings are refused here, before anything is paid for.
 */
export const MAX_RECORDING_SEC = 3600;

const ID = /^[a-z0-9][a-z0-9_-]{0,40}$/i;
const PAIR = /^[a-zA-Z0-9-]+__[a-zA-Z0-9-]+$/;

type Json = Record<string, unknown>;
type Bad = (problem: string) => void;
const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0;
const isTexts = (value: unknown): value is string[] => Array.isArray(value) && value.every(isText);
const isLanguage = (value: unknown): value is Language =>
  (LANGUAGES as readonly unknown[]).includes(value);

/** Every problem found in one label file; an empty list means it is valid. */
export function validateLabels(labels: unknown, durationSec: number): string[] {
  const problems: string[] = [];
  const bad: Bad = (problem) => void problems.push(problem);
  if (!isObject(labels)) return ["labels must be an object"];
  if (durationSec > MAX_RECORDING_SEC)
    bad(`audio is longer than ${MAX_RECORDING_SEC / 60} minutes: split the recording`);
  if (labels.format !== FORMAT) bad(`format must be ${FORMAT}`);
  if (typeof labels.id !== "string" || !ID.test(labels.id)) bad("id must be a plain identifier");
  if (typeof labels.synthetic !== "boolean") bad("synthetic must be true or false");
  if (typeof labels.languagePair !== "string" || !PAIR.test(labels.languagePair))
    bad("languagePair must look like en__pt-BR");
  if (!isTexts(labels.keyterms)) bad("keyterms must be a list of strings");

  const speakers = new Set<string>();
  if (!Array.isArray(labels.speakers) || !labels.speakers.length) bad("speakers is empty");
  else
    labels.speakers.forEach((speaker: unknown, i) => {
      if (!isObject(speaker) || typeof speaker.id !== "string" || !ID.test(speaker.id)) {
        bad(`speakers[${i}].id must be a pseudonymous identifier`);
        return;
      }
      speakers.add(speaker.id);
      if (labels.synthetic !== true) consentProblems(speaker.consent, `speakers[${i}]`, bad);
    });
  if (labels.synthetic !== true && labels.allVoicesListed !== true)
    bad("allVoicesListed must be true: everyone in a recording consents");

  if (!Array.isArray(labels.utterances) || !labels.utterances.length) {
    bad("utterances is empty");
    return problems;
  }
  let utteranceStart = 0;
  const speakerEnd = new Map<string, number>();
  labels.utterances.forEach((utterance: unknown, u) => {
    const where = `utterances[${u}]`;
    if (!isObject(utterance) || !Array.isArray(utterance.words) || !utterance.words.length) {
      bad(`${where} needs words`);
      return;
    }
    const speaker = typeof utterance.speaker === "string" ? utterance.speaker : "";
    if (!speakers.has(speaker)) bad(`${where}.speaker is not listed under speakers`);
    if (!isLanguage(utterance.language)) bad(`${where}.language is not a known language`);
    let wordEnd = speakerEnd.get(speaker) ?? 0;
    utterance.words.forEach((word: unknown, w) => {
      const at = `${where}.words[${w}]`;
      if (!isObject(word) || !isText(word.w) || !tokens(word.w).length) {
        bad(`${at}.w has no word`);
        return;
      }
      if (!isLanguage(word.lang)) bad(`${at}.lang is not a known language`);
      const { start, end } = word;
      if (typeof start !== "number" || typeof end !== "number" || !(start >= 0 && end > start)) {
        bad(`${at} needs 0 <= start < end`);
        return;
      }
      if (end > durationSec + 0.05) bad(`${at} ends after the audio`);
      if (start < wordEnd - 0.001) bad(`${at} starts before the speaker's previous word ends`);
      wordEnd = end;
      if (w === 0) {
        if (start < utteranceStart) bad(`${where} is out of order: sort utterances by start`);
        utteranceStart = start;
      }
      if (word.lang !== utterance.language) {
        if (!isTexts(word.translations) || !word.translations.length)
          bad(`${at} is a switch word and needs translations`);
      }
    });
    speakerEnd.set(speaker, wordEnd);
  });
  return problems;
}

function consentProblems(consent: unknown, where: string, bad: Bad): void {
  if (!isObject(consent)) {
    bad(`${where}.consent is missing`);
    return;
  }
  if (typeof consent.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(consent.date))
    bad(`${where}.consent.date must be YYYY-MM-DD`);
  const vendors = Array.isArray(consent.vendors) ? consent.vendors : [];
  for (const vendor of VENDORS)
    if (!vendors.includes(vendor)) bad(`${where}.consent.vendors does not name ${vendor}`);
  if (!isText(consent.retention)) bad(`${where}.consent.retention is missing`);
  if (consent.withdrawal !== WITHDRAWAL) bad(`${where}.consent.withdrawal must be ${WITHDRAWAL}`);
}

/** Keyterms must never contain a labelled switch word, in any file of the corpus. */
export function keytermProblems(all: Labels[]): string[] {
  const switched = new Set<string>();
  for (const labels of all)
    for (const utterance of labels.utterances)
      for (const word of utterance.words)
        if (word.lang !== utterance.language)
          for (const token of tokens(word.w)) switched.add(fold(token));
  const problems: string[] = [];
  for (const labels of all)
    labels.keyterms.forEach((term, i) => {
      if (tokens(term).some((token) => switched.has(fold(token))))
        problems.push(`${labels.id}: keyterms[${i}] contains a labelled switch word`);
    });
  return problems;
}

const REPOSITORY = fileURLToPath(new URL("../../..", import.meta.url));

export function loadCorpus(folder: string, repository = REPOSITORY): Recording[] {
  let names: string[];
  try {
    names = readdirSync(folder).sort();
  } catch {
    throw new BenchError("the corpus folder cannot be read");
  }
  const suffix = ".labels.json";
  const ids = names.filter((n) => n.endsWith(suffix)).map((n) => n.slice(0, -suffix.length));
  if (!ids.length) throw new BenchError("no *.labels.json files in the corpus folder");
  const problems: string[] = [];
  const unlabelled = names.filter((n) => n.endsWith(".wav") && !ids.includes(n.slice(0, -4)));
  if (unlabelled.length) problems.push(`${unlabelled.length} WAV file(s) without labels`);

  const recordings: Recording[] = [];
  for (const [position, id] of ids.entries()) {
    // A file name that is not a plain id could itself quote speech.
    const name = ID.test(id) ? id : `label file ${position + 1}`;
    let pcm: Uint8Array;
    let labels: unknown;
    try {
      pcm = readWav(readFileSync(join(folder, `${id}.wav`)));
    } catch (error) {
      problems.push(`${name}: ${error instanceof BenchError ? error.message : "no readable WAV"}`);
      continue;
    }
    try {
      labels = JSON.parse(readFileSync(join(folder, `${id}${suffix}`), "utf8"));
    } catch {
      // The parser's message would quote the file.
      problems.push(`${name}: labels are not valid JSON`);
      continue;
    }
    const found = validateLabels(labels, pcm.byteLength / BYTES_PER_MS / 1000);
    if (isObject(labels) && labels.id !== id) found.push("id must equal the file name");
    if (found.length) problems.push(...found.map((p) => `${name}: ${p}`));
    else recordings.push({ labels: labels as unknown as Labels, pcm });
  }
  problems.push(...keytermProblems(recordings.map((r) => r.labels)));
  if (recordings.some((r) => !r.labels.synthetic)) {
    const inside = `${realpathSync(folder)}${sep}`.startsWith(`${realpathSync(repository)}${sep}`);
    if (inside) problems.push("real recordings must be kept outside the repository");
  }
  if (problems.length) throw new BenchError(`invalid corpus:\n  ${problems.join("\n  ")}`);
  return recordings;
}
