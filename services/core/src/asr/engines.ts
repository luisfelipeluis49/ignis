// The recognisers that can be named in IGNIS_ASR_ENGINE, and the one key variable each needs.
export const ASR_ENGINES = [
  "fake",
  "deepgram",
  "soniox",
  "gladia",
  "elevenlabs",
  "assemblyai",
] as const;

export type AsrEngine = (typeof ASR_ENGINES)[number];

export const ASR_KEY_VARIABLES = {
  deepgram: "DEEPGRAM_API_KEY",
  soniox: "SONIOX_API_KEY",
  gladia: "GLADIA_API_KEY",
  elevenlabs: "ELEVENLABS_API_KEY",
  assemblyai: "ASSEMBLYAI_API_KEY",
} as const satisfies Record<Exclude<AsrEngine, "fake">, string>;
