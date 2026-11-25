// Opus to PCM16 for one source of one capture (AGENTS.md 13.1). The audio lives in these
// buffers only until the recogniser has it.
import { FRAME_DURATION_MS, FRAME_SAMPLE_RATE_HZ } from "@ignis/contracts";
import { OpusDecoder } from "opus-decoder";
import { withoutLibopusLines } from "../libopus.ts";

const FRAME_SAMPLES = (FRAME_SAMPLE_RATE_HZ * FRAME_DURATION_MS) / 1000;
/** A longer gap is not worth inventing. */
export const MAX_CONCEALED_FRAMES = 5;
/** libopus conceals a loss when given no packet. */
const LOST = new Uint8Array(0);
/** A source that only sends corrupt packets is tried rarely. */
const FAILURES_BEFORE_BACKOFF = 10;
const BACKOFF_FRAMES = 50;

function pcm16(samples: Float32Array): Uint8Array {
  const out = new Uint8Array(samples.length * 2);
  const view = new DataView(out.buffer);
  samples.forEach((sample, i) => {
    view.setInt16(i * 2, Math.max(-32768, Math.min(32767, Math.round(sample * 32768))), true);
  });
  return out;
}

export interface Decoded {
  /** One chunk per concealed frame, then the packet's own audio. */
  pcm: Uint8Array[];
  concealed: number;
}

export class SourceDecoder {
  private readonly decoder = new OpusDecoder({ sampleRate: FRAME_SAMPLE_RATE_HZ, channels: 1 });
  private previous: number | null = null;
  private failures = 0;
  private skipped = 0;
  private freed = false;

  static async create(): Promise<SourceDecoder> {
    const source = new SourceDecoder();
    await source.decoder.ready;
    return source;
  }

  /**
   * The PCM of a packet, preceded by concealment for the frames missing before it. The caller
   * has already dropped duplicates and older sequence numbers. Null for a corrupt packet.
   */
  decode(sequence: number, packet: Uint8Array): Decoded | null {
    if (this.freed) return null;
    if (this.failures >= FAILURES_BEFORE_BACKOFF && ++this.skipped % BACKOFF_FRAMES) return null;
    const missing = this.previous === null ? 0 : sequence - this.previous - 1;
    const concealed = missing > 0 && missing <= MAX_CONCEALED_FRAMES ? missing : 0;
    const pcm: Uint8Array[] = [];
    // The library answers a loss with 120 ms: one frame of it stands for one missing frame.
    for (let i = 0; i < concealed; i++) {
      const lost = this.decodeFrame(LOST).channelData[0];
      if (lost) pcm.push(pcm16(lost.subarray(0, FRAME_SAMPLES)));
    }
    const decoded = this.decodeFrame(packet);
    const channel = decoded.channelData[0];
    if (decoded.errors.length || !channel?.length) {
      this.failures++;
      return null;
    }
    this.failures = 0;
    this.previous = sequence;
    pcm.push(pcm16(channel));
    return { pcm, concealed };
  }

  private decodeFrame(packet: Uint8Array) {
    return withoutLibopusLines(() => this.decoder.decodeFrame(packet));
  }

  free(): void {
    if (this.freed) return;
    this.freed = true;
    this.decoder.free();
  }
}
