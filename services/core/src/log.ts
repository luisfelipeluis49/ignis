// Structured logs. No user text, ever (AGENTS.md 17.6): only the fields below are written, and
// they carry ids, counts, lengths, timings and fixed codes. Never pass an error message, a header,
// a raw URL or anything a client typed.
import type { AudioSource } from "@ignis/contracts";

export interface LogFields {
  service?: string;
  session_id?: string;
  segment_id?: string;
  source?: AudioSource;
  user_id?: string;
  company_id?: string;
  method?: string;
  route?: string;
  status?: number;
  code?: string;
  chars?: number;
  count?: number;
  ms?: number;
  port?: number;
}

const ALLOWED: readonly (keyof LogFields)[] = [
  "service",
  "session_id",
  "segment_id",
  "source",
  "user_id",
  "company_id",
  "method",
  "route",
  "status",
  "code",
  "chars",
  "count",
  "ms",
  "port",
];

export type Log = (event: string, fields?: LogFields) => void;

export function createLog(
  write: (line: string) => void = (line) => void process.stdout.write(line),
): Log {
  return (event, fields = {}) => {
    const entry: Record<string, unknown> = { at: new Date().toISOString(), event };
    for (const key of ALLOWED) if (fields[key] !== undefined) entry[key] = fields[key];
    write(`${JSON.stringify(entry)}\n`);
  };
}

/** An error's system code or class, which unlike its message cannot quote input. */
export function errorCode(error: unknown): string {
  if (!(error instanceof Error)) return "unknown";
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" ? code : error.name;
}
