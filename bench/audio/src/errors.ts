/** An expected failure whose message is safe to print: ids, counts and field names only. */
export class BenchError extends Error {
  override name = "BenchError";
}

/** An error's system code or class, which unlike its message cannot quote what was said. */
export function errorCode(error: unknown): string {
  if (!(error instanceof Error)) return "unknown";
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" && /^[\w.-]{1,60}$/.test(code) ? code : error.name;
}
