// The practice loop's log (AGENTS.md 16.3, 17.6): ids, fixed codes and timings only, never a
// sentence said by anybody.
export interface PracticeLogFields {
  session_id?: string;
  segment_id?: string;
  stage?:
    | "end_of_turn"
    | "smart_turn"
    | "asr_final"
    | "echo"
    | "model_first_clause"
    | "tts_first_audio"
    | "first_audio"
    | "target_leak"
    | "turn";
  outcome?: string;
  ms?: number;
}

const ALLOWED: readonly (keyof PracticeLogFields)[] = [
  "session_id",
  "segment_id",
  "stage",
  "outcome",
  "ms",
];

export type PracticeLog = (event: "practice_stage", fields: PracticeLogFields) => void;

export function createPracticeLog(
  write: (line: string) => void = (line) => void process.stdout.write(line),
): PracticeLog {
  return (event, fields) => {
    const entry: Record<string, unknown> = { at: new Date().toISOString(), event };
    for (const key of ALLOWED) if (fields[key] !== undefined) entry[key] = fields[key];
    write(`${JSON.stringify(entry)}\n`);
  };
}
