import { BenchError, errorCode } from "../../audio/src/errors.ts";
import { bench } from "./bench.ts";

try {
  await bench(process.argv.slice(2));
} catch (error) {
  // Our messages, and the backend's configuration errors (they name variables, never values),
  // are safe to print.
  const safe =
    error instanceof BenchError || (error instanceof Error && error.name === "ConfigError");
  console.error(`bench: ${safe ? (error as Error).message : `failed (${errorCode(error)})`}`);
  process.exitCode = 1;
}
