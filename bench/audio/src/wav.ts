// The only audio the benchmark reads: WAV, PCM 16-bit, 16 kHz, mono, as the clients send it.
import { BenchError } from "./errors.ts";

export const SAMPLE_RATE = 16_000;
export const BYTES_PER_MS = 32;

export function readWav(file: Uint8Array): Uint8Array {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const tag = (at: number) => String.fromCharCode(...file.subarray(at, at + 4));
  if (file.byteLength < 12 || tag(0) !== "RIFF" || tag(8) !== "WAVE")
    throw new BenchError("not a WAV file");
  let formatSeen = false;
  for (let at = 12; at + 8 <= file.byteLength; ) {
    const size = view.getUint32(at + 4, true);
    if (tag(at) === "fmt ") {
      const pcm = view.getUint16(at + 8, true) === 1;
      const mono = view.getUint16(at + 10, true) === 1;
      const rate = view.getUint32(at + 12, true) === SAMPLE_RATE;
      const bits = view.getUint16(at + 22, true) === 16;
      if (!pcm || !mono || !rate || !bits)
        throw new BenchError("audio must be PCM 16-bit, 16 kHz, mono");
      formatSeen = true;
    } else if (tag(at) === "data") {
      if (!formatSeen) throw new BenchError("WAV data before its format");
      if (at + 8 + size > file.byteLength) throw new BenchError("WAV data is cut short");
      return file.slice(at + 8, at + 8 + size - (size % 2));
    }
    at += 8 + size + (size % 2);
  }
  throw new BenchError("WAV file has no data");
}

export function writeWav(pcm: Uint8Array): Uint8Array {
  const out = new Uint8Array(44 + pcm.byteLength);
  const view = new DataView(out.buffer);
  const text = (at: number, value: string) => {
    for (let i = 0; i < value.length; i++) out[at + i] = value.charCodeAt(i);
  };
  text(0, "RIFF");
  view.setUint32(4, 36 + pcm.byteLength, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, SAMPLE_RATE, true);
  view.setUint32(28, SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, pcm.byteLength, true);
  out.set(pcm, 44);
  return out;
}
