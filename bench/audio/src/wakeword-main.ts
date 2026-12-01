import { BenchError, errorCode } from "./errors.ts";
import { wakewordBench } from "./wakeword.ts";

function finish(code: number): void {
  process.exitCode = code;
  setTimeout(() => process.exit(code), 180_000).unref();
}

try {
  await wakewordBench(process.argv.slice(2));
  finish(0);
} catch (error) {
  const safe =
    error instanceof BenchError || (error instanceof Error && error.name === "ConfigError");
  console.error(`wakeword: ${safe ? (error as Error).message : `failed (${errorCode(error)})`}`);
  finish(1);
}
