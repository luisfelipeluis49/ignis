// Opus packets back to a WAV file, so that a person hears what a client would play. Used by the
// listening test (bench/tts/).
import { OpusDecoder } from "opus-decoder";
import { SAMPLE_RATE } from "./opus.ts";

export async function wavFromOpus(frames: Uint8Array[]): Promise<Uint8Array> {
  const decoder = new OpusDecoder({ sampleRate: SAMPLE_RATE, channels: 1 });
  await decoder.ready;
  try {
    const { channelData, samplesDecoded } = decoder.decodeFrames(frames);
    const wav = Buffer.alloc(44 + samplesDecoded * 2);
    wav.write("RIFF", 0);
    wav.writeUInt32LE(wav.length - 8, 4);
    wav.write("WAVEfmt ", 8);
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20); // PCM
    wav.writeUInt16LE(1, 22); // mono
    wav.writeUInt32LE(SAMPLE_RATE, 24);
    wav.writeUInt32LE(SAMPLE_RATE * 2, 28);
    wav.writeUInt16LE(2, 32);
    wav.writeUInt16LE(16, 34);
    wav.write("data", 36);
    wav.writeUInt32LE(samplesDecoded * 2, 40);
    const [samples = new Float32Array()] = channelData;
    for (let i = 0; i < samplesDecoded; i++) {
      const sample = Math.max(-1, Math.min(1, samples[i] ?? 0));
      wav.writeInt16LE(Math.round(sample * 32767), 44 + i * 2);
    }
    return wav;
  } finally {
    decoder.free();
  }
}
