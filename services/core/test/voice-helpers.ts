// Fake voices for the voice tests: a tone per person, and an embedder that tells tones apart.
import OpusScript from "opusscript";
import { EMBEDDING_SIZE, type VoiceEmbedder } from "../src/voice/embedder.ts";

const SAMPLES = 320; // 20 ms at 16 kHz

/** `count` 20 ms Opus packets of one tone. */
export function tone(hz: number, count: number): Uint8Array[] {
  const encoder = new OpusScript(16000, 1, OpusScript.Application.VOIP);
  const pcm = Buffer.alloc(SAMPLES * 2);
  const packets = Array.from({ length: count }, (_, n) => {
    for (let i = 0; i < SAMPLES; i++)
      pcm.writeInt16LE(
        Math.round(9000 * Math.sin((2 * Math.PI * hz * (n * SAMPLES + i)) / 16000)),
        i * 2,
      );
    return new Uint8Array(encoder.encode(pcm, SAMPLES));
  });
  encoder.delete();
  return packets;
}

/**
 * One direction per pitch, from how often the signal crosses zero (in steps of 200 Hz). Counts
 * what it was given in `heard`, to show when nothing was analysed.
 */
export class ToneEmbedder implements VoiceEmbedder {
  readonly model = "tone";
  heard = 0;

  async embed(pcm16: Uint8Array): Promise<Float32Array> {
    this.heard++;
    const view = new DataView(pcm16.buffer, pcm16.byteOffset, pcm16.byteLength);
    let crossings = 0;
    let loudSamples = 0;
    let previous = 0;
    for (let i = 0; i + 1 < pcm16.byteLength; i += 2) {
      const sample = view.getInt16(i, true);
      if (Math.abs(sample) < 200) continue;
      loudSamples++;
      if (previous && Math.sign(sample) !== Math.sign(previous)) crossings++;
      previous = sample;
    }
    const hz = loudSamples ? (crossings / loudSamples) * 8000 : 0;
    const vector = new Float32Array(EMBEDDING_SIZE);
    vector[Math.round(hz / 200) % EMBEDDING_SIZE] = 1;
    return vector;
  }
}
