// Log of model calls: vendor, model, tokens, latency and outcome, never text or keys
// (AGENTS.md 17.6). The same line shape as ../log.ts, whose field list has no room for these.

export interface ModelLogFields {
  task?:
    | "judge"
    | "explain"
    | "suggest"
    | "translate"
    | "report"
    | "terms"
    | "misread"
    | "practice";
  vendor?: string | undefined;
  model?: string | undefined;
  role?: "primary" | "fallback";
  outcome?: string | undefined;
  status?: number | undefined;
  ms?: number | undefined;
  segment_id?: string | undefined;
  session_id?: string | undefined;
  /** The whole prompt, cached tokens included. */
  input_tokens?: number | undefined;
  output_tokens?: number | undefined;
  cache_read_tokens?: number | undefined;
  cache_write_tokens?: number | undefined;
}

const ALLOWED: readonly (keyof ModelLogFields)[] = [
  "task",
  "vendor",
  "model",
  "role",
  "outcome",
  "status",
  "ms",
  "segment_id",
  "session_id",
  "input_tokens",
  "output_tokens",
  "cache_read_tokens",
  "cache_write_tokens",
];

/** `model_call`: one request to a vendor. `model_result`: what the caller got. */
export type ModelLog = (event: "model_call" | "model_result", fields: ModelLogFields) => void;

export function createModelLog(
  write: (line: string) => void = (line) => void process.stdout.write(line),
): ModelLog {
  return (event, fields) => {
    const entry: Record<string, unknown> = { at: new Date().toISOString(), event };
    for (const key of ALLOWED) if (fields[key] !== undefined) entry[key] = fields[key];
    write(`${JSON.stringify(entry)}\n`);
  };
}
