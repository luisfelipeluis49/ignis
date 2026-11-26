// A stand-in that calls nobody: a tone whose length follows the text, as real Opus packets.
import type { Language } from "@ignis/contracts";
import type { Log } from "../log.ts";
import { FRAME_BYTES, SAMPLE_RATE } from "./opus.ts";
import { speakPcm } from "./stream.ts";
import type { TtsPort, VoiceId } from "./types.ts";

const FRAMES_PER_CHAR = 3;

export class FakeTts implements TtsPort {
  private readonly log: Log | undefined;

  constructor(log?: Log) {
    this.log = log;
  }

  speak(text: string, _language: Language, _voice: VoiceId, signal: AbortSignal) {
    return speakPcm("fake", text, signal, () => tone(text.length * FRAMES_PER_CHAR), this.log);
  }
}

async function* tone(frames: number): AsyncGenerator<Uint8Array> {
  for (let frame = 0; frame < frames; frame++) {
    const pcm = new Int16Array(FRAME_BYTES / 2);
    for (let i = 0; i < pcm.length; i++)
      pcm[i] = 8000 * Math.sin((2 * Math.PI * 440 * (frame * pcm.length + i)) / SAMPLE_RATE);
    yield new Uint8Array(pcm.buffer);
  }
}
