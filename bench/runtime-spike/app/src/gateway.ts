// What the gateway does per socket, independent of the WebSocket server: validate JSON frames,
// parse the 13.1 binary header, decode Opus, hop through a fake recogniser, send an event back.
// Audio is decoded and dropped: nothing is stored or logged.

import type { ServerEvent } from "@ignis/contracts";
import {
  FRAME_HEADER_BYTES,
  FRAME_SOURCE,
  PROTOCOL_VERSION,
  validateClientMessage,
} from "@ignis/contracts";
import type { Decoder } from "./opus.ts";

export const FRAMES_PER_PARTIAL = 10; // one event per 200 ms of audio

export const counters = { sockets: 0, frames: 0, samples: 0, events: 0, errors: 0 };

interface Partial {
  sequence: number;
}

/** Stand-in for a streaming recogniser: results arrive on a later turn of the event loop. */
class FakeAsr {
  private pushed = 0;
  private closed = false;
  private queue: Partial[] = [];
  private wake: (() => void) | undefined;

  push(sequence: number): void {
    this.pushed++;
    if (this.pushed % FRAMES_PER_PARTIAL !== 0) return;
    setImmediate(() => {
      this.queue.push({ sequence });
      this.wake?.();
    });
  }

  close(): void {
    this.closed = true;
    this.wake?.();
  }

  async *results(): AsyncGenerator<Partial> {
    while (!this.closed) {
      const next = this.queue.shift();
      if (next) {
        yield next;
        continue;
      }
      await new Promise<void>((resolve) => {
        this.wake = resolve;
      });
      this.wake = undefined;
    }
  }
}

export function parseHeader(data: Uint8Array): { source: number; sequence: number } | null {
  if (data.byteLength <= FRAME_HEADER_BYTES) return null;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const source = view.getUint8(0);
  if (source !== FRAME_SOURCE.mic && source !== FRAME_SOURCE.system && source !== FRAME_SOURCE.room)
    return null;
  // The byte order of the sequence is not specified in 13.1; the spike assumes big-endian.
  return { source, sequence: view.getUint32(1) };
}

export interface Connection {
  text(message: string): void;
  binary(data: Uint8Array): void;
  close(): void;
}

export function connection(
  sessionId: string,
  send: (message: string) => void,
  decoder: Decoder,
): Connection {
  counters.sockets++;
  let seq = 0;
  let active = false;
  let asr = new FakeAsr();

  const emit = (type: ServerEvent["type"], payload: object) => {
    seq++;
    counters.events++;
    const at = new Date().toISOString();
    send(
      JSON.stringify({
        v: PROTOCOL_VERSION,
        event_id: `evt_${seq}`,
        seq,
        type,
        session_id: sessionId,
        at,
        payload,
      }),
    );
  };

  const consume = async (stream: FakeAsr) => {
    for await (const partial of stream.results()) {
      if (!active) continue;
      emit("transcript.line", {
        segment_id: `seg_${partial.sequence}`,
        speaker: { user_id: "usr_ana", label: "Ana" },
        text: "I need to adiar my meeting.",
        language: "en",
        at: new Date().toISOString(),
        final: false,
      });
    }
  };

  return {
    text(message) {
      let data: unknown;
      try {
        data = JSON.parse(message);
      } catch {
        counters.errors++;
        return;
      }
      if (!validateClientMessage(data)) {
        counters.errors++;
        return;
      }
      if (data.type === "session.start") {
        active = true;
        asr = new FakeAsr();
        void consume(asr);
        emit("session.state", {
          status: "active",
          mode: data.mode,
          profile: data.profile,
          meeting_id: null,
          participants: [],
        });
      } else if (data.type === "session.stop") {
        active = false;
        asr.close();
      }
    },
    binary(data) {
      if (!active) return;
      const header = parseHeader(data);
      if (!header) {
        counters.errors++;
        return;
      }
      try {
        counters.samples += decoder.decode(data.subarray(FRAME_HEADER_BYTES));
      } catch {
        counters.errors++;
        return;
      }
      counters.frames++;
      asr.push(header.sequence);
    },
    close() {
      active = false;
      asr.close();
      counters.sockets--;
    },
  };
}
