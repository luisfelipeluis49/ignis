// The speech synthesis engines that can be named in IGNIS_TTS_ENGINE, and the one key variable
// each needs. None is chosen: the listening test of 7.11 chooses (bench/tts/).
export const TTS_ENGINES = ["fake", "cartesia", "elevenlabs"] as const;

export type TtsEngine = (typeof TTS_ENGINES)[number];

export const TTS_KEY_VARIABLES = {
  cartesia: "CARTESIA_API_KEY",
  elevenlabs: "ELEVENLABS_API_KEY",
} as const satisfies Record<Exclude<TtsEngine, "fake">, string>;
