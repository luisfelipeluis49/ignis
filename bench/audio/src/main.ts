import { bench } from "./bench.ts";
import { BenchError, errorCode } from "./errors.ts";

try {
  await bench(process.argv.slice(2));
  // An engine's socket or timer must not keep a finished run alive.
  process.exit(0);
} catch (error) {
  // Our messages, and the backend's configuration errors (they name variables, never values),
  // are safe to print. Anything else could quote what was said.
  const safe =
    error instanceof BenchError || (error instanceof Error && error.name === "ConfigError");
  console.error(`bench: ${safe ? (error as Error).message : `failed (${errorCode(error)})`}`);
  process.exit(1);
}
