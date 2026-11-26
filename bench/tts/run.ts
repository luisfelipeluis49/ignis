// Listening test, from the root:
//   corepack pnpm --filter @ignis/core exec bun --no-env-file ../../bench/tts/run.ts
//     [--engines cartesia,elevenlabs] [--live] [--max-chars N]
// Files go to bench/tts/out/<engine>/ (not committed).
import { join } from "node:path";
import { parseArgs } from "node:util";
import { run } from "./harness.ts";

const { values } = parseArgs({
  options: {
    engines: { type: "string", default: "cartesia,elevenlabs" },
    live: { type: "boolean", default: false },
    "max-chars": { type: "string" },
  },
});

try {
  await run({
    engines: values.engines.split(","),
    live: values.live,
    ...(values["max-chars"] ? { maxChars: Number(values["max-chars"]) } : {}),
    out: join(import.meta.dir, "out"),
    env: process.env,
    print: (line) => console.log(line),
  });
} catch (error) {
  // The messages here name variables, limits and engines, never a key or a text.
  console.error(error instanceof Error ? error.message : "failed");
  process.exit(1);
}
