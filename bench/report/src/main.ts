import { BenchError, errorCode } from "../../audio/src/errors.ts";
import { bench } from "./bench.ts";

try {
  await bench(process.argv.slice(2));
} catch (error) {
  // Our messages carry no text from a transcript.
  const message = error instanceof BenchError ? error.message : `failed (${errorCode(error)})`;
  console.error(`bench: ${message}`);
  process.exitCode = 1;
}
