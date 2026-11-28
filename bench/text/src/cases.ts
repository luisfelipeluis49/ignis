// The frozen, synthetic fixtures of bench/fixtures (their README says how to run a case), read as
// two splits that are never mixed: the files in the folder itself (visible to whoever wrote the
// rules) and heldout/.
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { AudioSource, Language } from "@ignis/contracts";
import type {
  GlossaryTerm,
  JudgeResult,
  Participant,
} from "../../../services/core/src/intelligence/index.ts";

export const SPLITS = ["visible", "heldout"] as const;
export type Split = (typeof SPLITS)[number];

export interface ExpectedCard {
  kind: string[];
  signal: string[];
  tier: number[];
  targets: string[];
  language: string;
  expression_any: string[];
  candidates?: { expression: string; meaning: string }[] | null;
  said?: string;
}

export interface Case {
  id: string;
  category: string;
  tags: string[];
  participants: Participant[];
  terms: Pick<GlossaryTerm, "surface" | "language" | "kind">[];
  history: {
    speaker: string | null;
    source: AudioSource;
    text: string;
    language: Language;
    card_shown: boolean;
  }[];
  source: AudioSource;
  speaker: string | null;
  language: Language;
  text: string;
  tagged_words?: Record<string, Language>;
  pauses?: { after: string; ms: number }[];
  judge: JudgeResult | null;
  judge_latency_ms?: number;
  scripted_suggestion?: string;
  expect: {
    gate: string[];
    card: ExpectedCard | null;
    suggestion: string | null;
    dropped_reason?: string;
  };
}

export interface TalkLine {
  n: number;
  at_ms: number;
  speaker: string;
  source: AudioSource;
  text: string;
  language: Language;
}

const FIXTURES = fileURLToPath(new URL("../../fixtures", import.meta.url));

const lines = <T>(path: string): T[] =>
  readFileSync(path, "utf8")
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line) as T);

export function loadCases(split: Split): Case[] {
  const folder = split === "visible" ? FIXTURES : `${FIXTURES}/heldout`;
  return readdirSync(folder)
    .filter((name) => name.endsWith(".jsonl") && !name.startsWith("ordinary-talk"))
    .sort()
    .flatMap((name) => lines<Case>(`${folder}/${name}`));
}

/** The ten-minute ordinary talk, where every card is a false one. It has no held-out split. */
export const loadTalk = (): TalkLine[] => lines<TalkLine>(`${FIXTURES}/ordinary-talk.jsonl`);

/** Cases a live model may be given: `scripted_only` ones differ only in the scripted answer. */
export const forModels = (cases: Case[]): Case[] =>
  cases.filter((row) => !row.tags.includes("scripted_only"));
