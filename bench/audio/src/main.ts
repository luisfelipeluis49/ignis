import { bench } from "./bench.ts";
import { BenchError, errorCode } from "./errors.ts";

// Not process.exit at once: an adapter may still be deleting its session at the vendor (Gladia
// retries for under three minutes). A socket or timer left over must not keep the run alive.
function finish(code: number): void {
  process.exitCode = code;
  setTimeout(() => process.exit(code), 180_000).unref();
}

try {
  await bench(process.argv.slice(2));
  finish(0);
} catch (error) {
  // Our messages, and the backend's configuration errors (they name variables, never values),
  // are safe to print. Anything else could quote what was said.
  const safe =
    error instanceof BenchError || (error instanceof Error && error.name === "ConfigError");
  console.error(`bench: ${safe ? (error as Error).message : `failed (${errorCode(error)})`}`);
  finish(1);
}
