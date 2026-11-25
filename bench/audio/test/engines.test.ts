// Guards the names and the interface shared with the backend (docs/plans/M2.md). Adapters are
// created with a made-up key and never opened: nothing is sent to any vendor.
import { describe, expect, it } from "bun:test";
import { ASR_ENGINES, ASR_KEY_VARIABLES } from "../../../services/core/src/asr/engines.ts";
import { VENDORS } from "../src/corpus.ts";
import { liveAdapter } from "../src/engines.ts";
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
    for (const vendor of VENDORS) {
      const variable = ASR_KEY_VARIABLES[vendor];
      const adapter = await liveAdapter(vendor, { [variable]: "not-a-key" });
      expect(typeof adapter.open).toBe("function");
      await expect(liveAdapter(vendor, {})).rejects.toThrow(`${variable} is not set`);
    }
  });
});
