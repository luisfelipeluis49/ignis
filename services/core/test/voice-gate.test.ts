// IGNIS_VOICEPRINTS (D-057) is off by default and refused outside dev; the sealed voiceprint.
import { describe, expect, it } from "bun:test";
import { loadVoiceConfig } from "../src/config.ts";
import { createEmbedder, EMBEDDING_SIZE, FakeEmbedder } from "../src/voice/embedder.ts";
import { cosine, seal, unseal } from "../src/voice/seal.ts";

const KEY = "ab".repeat(32);
const ON = { IGNIS_VOICEPRINTS: "true", IGNIS_VOICEPRINT_KEY: KEY };

describe("the voiceprint switch", () => {
  it("is off unless asked for, in every environment", () => {
    for (const env of ["dev", "staging", "prod"] as const)
      expect(loadVoiceConfig({ IGNIS_VOICEPRINT_KEY: KEY }, env)).toEqual({ enabled: false });
    expect(() => loadVoiceConfig({ IGNIS_VOICEPRINTS: "yes" }, "dev")).toThrow("IGNIS_VOICEPRINTS");
  });

  it("is refused outside dev without the operator's statement", () => {
    for (const env of ["staging", "prod"] as const) {
      expect(() => loadVoiceConfig(ON, env)).toThrow("IGNIS_VOICEPRINTS_LEGAL_REVIEW");
      expect(() => loadVoiceConfig({ ...ON, IGNIS_VOICEPRINTS_LEGAL_REVIEW: "no" }, env)).toThrow();
      const stated = { ...ON, IGNIS_VOICEPRINTS_LEGAL_REVIEW: "completed" };
      expect(loadVoiceConfig(stated, env).enabled).toBe(true);
      // And even then there is no model to run.
      expect(() => createEmbedder(env)).toThrow("no voice embedding model");
    }
  });

  it("needs a key of its own", () => {
    expect(() => loadVoiceConfig({ IGNIS_VOICEPRINTS: "true" }, "dev")).toThrow("VOICEPRINT_KEY");
    expect(() => loadVoiceConfig({ ...ON, IGNIS_VOICEPRINT_KEY: "short" }, "dev")).toThrow();
    expect(() => loadVoiceConfig({ ...ON, SESSION_SIGNING_KEY: KEY }, "dev")).toThrow("signing");
    expect(() => loadVoiceConfig({ ...ON, IGNIS_VOICE_MATCH_THRESHOLD: "2" }, "dev")).toThrow();
    expect(loadVoiceConfig(ON, "dev")).toMatchObject({ enabled: true, threshold: 0.75 });
  });

  it("has a development fake that recognises nobody", async () => {
    const fake = new FakeEmbedder();
    const audio = new Uint8Array(64_000);
    const [a, b] = [await fake.embed(audio), await fake.embed(audio)];
    expect(a.length).toBe(EMBEDDING_SIZE);
    expect(cosine(a, b)).toBeLessThan(0.5);
  });

  it("seals a voiceprint to its key and owner", async () => {
    const key = Buffer.from(KEY, "hex");
    const vector = await new FakeEmbedder().embed(new Uint8Array());
    const sealed = seal(vector, key, "company", "ana");
    expect(unseal(sealed, key, "company", "ana")).toEqual(Float32Array.from(vector));
    expect(() => unseal(sealed, key, "company", "ben")).toThrow();
    expect(() => unseal(sealed, Buffer.alloc(32), "company", "ana")).toThrow();
  });
});
