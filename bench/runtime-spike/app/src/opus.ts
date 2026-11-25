// In-process Opus decoders, 16 kHz mono (AGENTS.md 13.1). Same code on every runtime.
import { createRequire } from "node:module";

export type OpusImpl = "native" | "opus-decoder" | "opusscript";

export interface Decoder {
  /** Returns the number of samples decoded from one packet. Throws on a bad packet. */
  decode(packet: Uint8Array): number;
}

const require = createRequire(import.meta.url);

export async function decoderFactory(impl: OpusImpl): Promise<() => Promise<Decoder>> {
  if (impl === "native") {
    const { OpusEncoder } = require("@discordjs/opus");
    return async () => {
      const codec = new OpusEncoder(16000, 1);
      return {
        decode: (p) => codec.decode(Buffer.from(p.buffer, p.byteOffset, p.byteLength)).length / 2,
      };
    };
  }
  if (impl === "opusscript") {
    const OpusScript = require("opusscript");
    return async () => {
      const codec = new OpusScript(16000, 1, OpusScript.Application.VOIP);
      return {
        decode: (p) => codec.decode(Buffer.from(p.buffer, p.byteOffset, p.byteLength)).length / 2,
      };
    };
  }
  const { OpusDecoder } = require("opus-decoder");
  return async () => {
    const codec = new OpusDecoder({ sampleRate: 16000, channels: 1 });
    await codec.ready;
    return {
      decode: (p) => {
        const out = codec.decodeFrame(p);
        if (out.errors.length) throw new Error("opus decode error");
        return out.samplesDecoded;
      },
    };
  };
}

/** Deterministic speech-like test signal as 20 ms Opus packets (harmonics, syllable envelope, noise). */
export function encodeCorpus(packets: number): Uint8Array[] {
  const OpusScript = require("opusscript");
  const encoder = new OpusScript(16000, 1, OpusScript.Application.VOIP);
  encoder.setBitrate(24000);
  let seed = 1;
  const noise = () => {
    seed = (seed * 48271) % 2147483647;
    return seed / 2147483647 - 0.5;
  };
  const corpus: Uint8Array[] = [];
  let n = 0;
  for (let i = 0; i < packets; i++) {
    const pcm = Buffer.alloc(640);
    for (let s = 0; s < 320; s++, n++) {
      const t = n / 16000;
      const pitch = 120 + 40 * Math.sin(2 * Math.PI * 0.7 * t);
      let v = 0;
      for (let h = 1; h <= 8; h++) v += Math.sin(2 * Math.PI * pitch * h * t) / h;
      const envelope = Math.max(0, Math.sin(2 * Math.PI * 3.1 * t));
      pcm.writeInt16LE(Math.round((v * envelope * 0.25 + noise() * 0.03) * 20000), s * 2);
    }
    corpus.push(new Uint8Array(encoder.encode(pcm, 320)));
  }
  return corpus;
}
