// The engine named by the configuration (loadTtsConfig).
import type { TtsConfig } from "../config.ts";
import type { Log } from "../log.ts";
import { CartesiaTts } from "./cartesia.ts";
import { ElevenLabsTts } from "./elevenlabs.ts";
import { FakeTts } from "./fake.ts";
import type { TtsPort } from "./types.ts";

export function createTts(config: TtsConfig, log?: Log): TtsPort {
  if (config.engine === "fake") return new FakeTts(log);
  const options = { apiKey: config.apiKey, ...(log ? { log } : {}) };
  switch (config.engine) {
    case "cartesia":
      return new CartesiaTts(options);
    case "elevenlabs":
      return new ElevenLabsTts({ ...options, zeroRetention: config.zeroRetention });
  }
}
