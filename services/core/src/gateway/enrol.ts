// One enrolment (session mode voice_enrol, D-055): the person's microphone, held in memory until
// stop, made into an embedding and wiped. No recogniser hears it, nothing of it is written,
// logged or queued.
import { BYTES_PER_MS, MAX_ENROL_MS, MIN_ENROL_SPEECH_MS } from "../voice/index.ts";
import { SourceDecoder } from "./audio.ts";
import { loud } from "./meetings.ts";

export class Enrolment {
  private decoder: SourceDecoder | null = null;
  private audio: Uint8Array[] = [];
  private waiting: { sequence: number; packet: Uint8Array }[] = [];
  private totalMs = 0;
  private speechMs = 0;
  private over = false;
  private readonly full: () => void;
  private readonly opened: Promise<void>;

  /** `full` is called once, when no more audio is wanted. */
  constructor(full: () => void) {
    this.full = full;
    this.opened = SourceDecoder.create().then((decoder) => {
      if (this.over) return decoder.free();
      this.decoder = decoder;
      for (const { sequence, packet } of this.waiting.splice(0)) this.frame(sequence, packet);
    });
  }

  open(): Promise<void> {
    return this.opened;
  }

  frame(sequence: number, packet: Uint8Array): void {
    if (this.over || this.totalMs >= MAX_ENROL_MS) return;
    if (!this.decoder) {
      this.waiting.push({ sequence, packet: new Uint8Array(packet) });
      return;
    }
    const decoded = this.decoder.decode(sequence, packet);
    for (const pcm of decoded?.pcm ?? []) {
      const copy = new Uint8Array(pcm);
      const ms = copy.byteLength / BYTES_PER_MS;
      this.audio.push(copy);
      this.totalMs += ms;
      if (loud(copy)) this.speechMs += ms;
    }
    if (this.totalMs >= MAX_ENROL_MS) this.full();
  }

  /** The audio, once; null when too little of it was speech. The caller wipes it. */
  take(): Uint8Array | null {
    const enough = !this.over && this.speechMs >= MIN_ENROL_SPEECH_MS;
    const whole = enough ? new Uint8Array(Buffer.concat(this.audio)) : null;
    this.discard();
    return whole;
  }

  discard(): void {
    this.over = true;
    for (const pcm of this.audio) pcm.fill(0);
    this.audio = [];
    this.waiting = [];
    this.decoder?.free();
    this.decoder = null;
  }
}
