// Misreading alerts (F5) in the text benchmark: what the rules around the model do. The fixtures
// carry the model's answer, so this is no measure of a model. The catalogue's drafts are not shown
// to anybody by the product; here, in memory only, they are run as if approved, to measure their
// patterns before somebody reviews them.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { AudioSource, Language } from "@ignis/contracts";
import {
  approvedEntries,
  buildPack,
  looksForListenerHelp,
  misreadCandidates,
  type Participant,
  type PragmaticEntry,
} from "../../../services/core/src/intelligence/index.ts";
import { readCatalogue } from "../../../services/core/src/pragmatics.ts";
import type { TalkLine } from "./cases.ts";

export interface MisreadCase {
  id: string;
  direction: "en" | "pt";
  polarity: "positive" | "near_miss";
  listener_native: Language;
  source: AudioSource;
  language: Language;
  text: string;
  /** The entry the scripted model says is meant, whenever it is among those offered. */
  scripted: string | null;
  /** The entry an alert is expected for, or null for silence. */
  expect: string | null;
}

const FILE = fileURLToPath(new URL("../../fixtures/listener/misread.jsonl", import.meta.url));

export const loadMisread = (): MisreadCase[] =>
  readFileSync(FILE, "utf8")
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line) as MisreadCase);

const asIfApproved = (entries: PragmaticEntry[]): PragmaticEntry[] =>
  entries.map((e) => ({ ...e, status: "approved", reviewed_by: "benchmark, not a review" }));

function offered(
  said: { text: string; language: Language },
  native: Language,
  entries: PragmaticEntry[],
): string[] {
  const listener: Participant = {
    user_id: "usr_listener",
    display_name: "Sam",
    native_language: native,
    learning_language: native === "en" ? "pt-BR" : "en",
    on_ignis: true,
  };
  const pack = buildPack({
    company_id: "cmp_bench",
    session_id: "ses_bench",
    participants: [listener],
    languages: ["en", "pt-BR"],
    terms: [],
  });
  const sentence = { ...said, words: [] };
  if (!looksForListenerHelp(sentence, listener, pack, [])) return [];
  return misreadCandidates(sentence, listener, pack, entries, new Set()).map((c) => c.entry.id);
}

export interface MisreadFacts {
  entries: number;
  approved: number;
  positives: number;
  alerted: number;
  nearMisses: number;
  /** Near misses whose words fit an entry, so a model would be asked. */
  reachedModel: number;
  falseAlerts: string[];
  missed: string[];
  /** Colleague sentences of the ordinary talk whose words fit an entry. */
  talk: { sentences: number; fits: number[] };
}

export function replayMisread(talk: TalkLine[]): MisreadFacts {
  const shipped = readCatalogue();
  const entries = asIfApproved(shipped);
  const cases = loadMisread();
  const facts: MisreadFacts = {
    entries: shipped.length,
    approved: approvedEntries(shipped).length,
    positives: 0,
    alerted: 0,
    nearMisses: 0,
    reachedModel: 0,
    falseAlerts: [],
    missed: [],
    talk: { sentences: 0, fits: [] },
  };
  for (const row of cases) {
    // The user's own microphone is never listener help.
    const candidates = row.source === "system" ? offered(row, row.listener_native, entries) : [];
    const got = row.scripted && candidates.includes(row.scripted) ? row.scripted : null;
    if (row.expect) {
      facts.positives++;
      if (got === row.expect) facts.alerted++;
      else facts.missed.push(row.id);
    } else {
      facts.nearMisses++;
      if (candidates.length) facts.reachedModel++;
      if (got) facts.falseAlerts.push(row.id);
    }
  }
  for (const line of talk) {
    if (line.source !== "system") continue;
    facts.talk.sentences++;
    const native: Language = line.language === "en" ? "pt-BR" : "en";
    if (offered(line, native, entries).length) facts.talk.fits.push(line.n);
  }
  return facts;
}
