// Guards the names and the interface shared with the backend (docs/plans/M2.md). Adapters are
// created with a made-up key and never opened: nothing is sent to any vendor.
import { describe, expect, it } from "bun:test";
import { ASR_ENGINES, ASR_KEY_VARIABLES } from "../../../services/core/src/asr/engines.ts";
import { VENDORS } from "../src/corpus.ts";
import { ACTIVE_ENGINES, ENGINES, liveAdapter, vendorOf } from "../src/engines.ts";
import { PRICES, RETENTION } from "../src/pricing.ts";

describe("backend engines", () => {
  it("are the ones the benchmark knows, prices and retention included", () => {
    expect<string[]>([...ASR_ENGINES].sort()).toEqual(["fake", ...VENDORS].sort());
    for (const engine of ASR_ENGINES) {
      expect(PRICES[engine]).toBeDefined();
      expect(RETENTION[engine]).toBeDefined();
    }
  });

  it("are created by name, with only that engine's key", async () => {
    expect(ENGINES).not.toContain("elevenlabs:scribe_v2_realtime");
    expect(ENGINES).toContain("elevenlabs:scribe_v3_live");
    expect(ACTIVE_ENGINES).toEqual([
      "deepgram",
      "gladia",
      "elevenlabs:scribe_v3_live",
      "assemblyai",
    ]);
    for (const engine of ENGINES) {
      const variable = ASR_KEY_VARIABLES[vendorOf(engine) as keyof typeof ASR_KEY_VARIABLES];
      // A model set in the environment does not override the entry's.
      const env = { [variable]: "not-a-key", IGNIS_ELEVENLABS_MODEL: "not-a-model" };
      if (!engine.includes(":")) delete (env as Record<string, string>).IGNIS_ELEVENLABS_MODEL;
      const adapter = await liveAdapter(engine, env);
      expect(typeof adapter.open).toBe("function");
      await expect(liveAdapter(engine, {})).rejects.toThrow(`${variable} is not set`);
    }
  });
});
