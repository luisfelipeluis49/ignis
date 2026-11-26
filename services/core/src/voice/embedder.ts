// The voice embedding model behind a port (D-061). No real model is here: the open ECAPA weights
// found are trained on VoxCeleb, whose terms do not clearly allow commercial use, so none is
// shipped or downloaded. The fake is for development only.
import { randomBytes } from "node:crypto";
import { ConfigError, type IgnisEnv } from "../config.ts";

export const EMBEDDING_SIZE = 192;

export interface VoiceEmbedder {
  /** Embeddings of different models are never compared. */
  readonly model: string;
  /** From 16 kHz mono PCM16. The audio is not kept. */
  embed(pcm16: Uint8Array): Promise<Float32Array>;
}

/**
 * A new random direction every time, whatever it hears: enrolment can be tried in development and
 * nobody is ever recognised. Tests that need matches bring their own embedder.
 */
export class FakeEmbedder implements VoiceEmbedder {
  readonly model = "fake";

  async embed(_pcm16: Uint8Array): Promise<Float32Array> {
    const bytes = randomBytes(EMBEDDING_SIZE);
    return Float32Array.from({ length: EMBEDDING_SIZE }, (_, i) => (bytes[i] as number) - 127.5);
  }
}

export function createEmbedder(ignisEnv: IgnisEnv): VoiceEmbedder {
  if (ignisEnv !== "dev")
    throw new ConfigError("IGNIS_VOICEPRINTS: no voice embedding model is available outside dev");
  return new FakeEmbedder();
}
