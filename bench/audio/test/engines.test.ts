// Guards the names shared with the backend (docs/plans/M2.md, shared interface). Skipped while the
// backend has no engine selection; calls no vendor.
import { describe, expect, it } from "bun:test";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { VENDORS } from "../src/corpus.ts";

const index = fileURLToPath(new URL("../../../services/core/src/asr/index.ts", import.meta.url));

describe("backend engines", () => {
  it.skipIf(!existsSync(index))("has every engine the benchmark knows", async () => {
    const core = (await import(index)) as { ASR_ENGINES: readonly string[] };
    for (const vendor of VENDORS) expect(core.ASR_ENGINES).toContain(vendor);
  });
});
