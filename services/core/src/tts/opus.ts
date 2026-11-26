// PCM (16 kHz, mono, signed 16-bit little-endian) to the 20 ms Opus packets sent down the
// socket (13.1). Neither vendor returns Opus in that format, so it is encoded here.
import OpusScript from "opusscript";

export const SAMPLE_RATE = 16_000;
export const FRAME_MS = 20;
const FRAME_SAMPLES = (SAMPLE_RATE * FRAME_MS) / 1000;
export const FRAME_BYTES = FRAME_SAMPLES * 2;

/** One per utterance: the encoder keeps state from one packet to the next. */
export class OpusFramer {
  private readonly encoder = new OpusScript(SAMPLE_RATE, 1, OpusScript.Application.VOIP);
  /** The part of a frame not filled yet; a chunk may end anywhere, even inside a sample. */
  private readonly rest = Buffer.alloc(FRAME_BYTES);
  private filled = 0;
  private closed = false;

  *push(pcm: Uint8Array): Generator<Uint8Array> {
    for (let offset = 0; offset < pcm.length; ) {
      const part = pcm.subarray(offset, offset + FRAME_BYTES - this.filled);
      this.rest.set(part, this.filled);
      this.filled += part.length;
      offset += part.length;
      if (this.filled === FRAME_BYTES) yield this.encode();
    }
  }

  /** The last frame, padded with silence. */
  *flush(): Generator<Uint8Array> {
    if (this.filled === 0) return;
    this.rest.fill(0, this.filled);
    yield this.encode();
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.encoder.delete();
  }

  private encode(): Uint8Array {
    this.filled = 0;
    return new Uint8Array(this.encoder.encode(this.rest, FRAME_SAMPLES));
  }
}
