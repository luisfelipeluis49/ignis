// The fast path's log (AGENTS.md 16.3, 17.6): the line shape of ../log.ts, whose field list has
// no room for these. Ids, fixed codes and timings only: never a sentence, an expression or
// anything a client typed.
import type { AudioSource, CardKind, Signal } from "@ignis/contracts";

export interface FastLogFields {
  session_id?: string;
  segment_id?: string;
  intervention_id?: string;
  source?: AudioSource;
  stage?: FastStage;
  kind?: CardKind | "suggestion" | "translation";
  signal?: Signal | null;
  tier?: 1 | 2;
  verdict?: "helpful" | "wrong" | "dismissed";
  outcome?: string;
  ms?: number;
}

const ALLOWED: readonly (keyof FastLogFields)[] = [
  "session_id",
  "segment_id",
  "intervention_id",
  "source",
  "stage",
  "kind",
  "signal",
  "tier",
  "verdict",
  "outcome",
  "ms",
];

export type FastStage = "gate" | "judge" | "delivery" | "suggest" | "explain" | "misread";

export type FastEvent = "stage" | "intervention" | "late_drop" | "card_feedback";

export type FastLog = (event: FastEvent, fields: FastLogFields) => void;

export function createFastLog(
  write: (line: string) => void = (line) => void process.stdout.write(line),
): FastLog {
  return (event, fields) => {
    const entry: Record<string, unknown> = { at: new Date().toISOString(), event };
    for (const key of ALLOWED) if (fields[key] !== undefined) entry[key] = fields[key];
    write(`${JSON.stringify(entry)}\n`);
  };
}
