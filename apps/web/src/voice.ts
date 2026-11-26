// Voice enrolment from the browser (D-055, session mode voice_enrol): the microphone goes up as
// 20 ms Opus frames on the stream socket. Nothing is recorded, played back or kept here.
import {
  type ClientMessage,
  encodeFrame,
  FRAME_SOURCE,
  type SessionCreated,
  validateServerEvent,
} from "@ignis/contracts";

/** The consent text this app shows (consent_* in i18n). A DRAFT until legal review (D-057). */
export const VOICE_CONSENT_VERSION = "2026-11-26-draft";

export interface EnrolSocket {
  send(data: string | Uint8Array<ArrayBuffer>): void;
  close(): void;
}

export interface EnrolSocketEvents {
  open(): void;
  message(data: string): void;
  closed(): void;
}

export interface Mic {
  stop(): void;
}

/** What a browser gives; tests give their own. */
export interface VoiceDevices {
  socket(stream_url: string, token: string, events: EnrolSocketEvents): EnrolSocket;
  /** Calls `packet` with each 20 ms Opus packet at 16 kHz mono, until stopped. */
  mic(packet: (opus: Uint8Array) => void): Promise<Mic>;
}

export type EnrolPhase = "connecting" | "recording" | "saving" | "over";

export function enrol(options: {
  created: SessionCreated;
  token: string;
  version: string;
  devices: VoiceDevices;
  phase: (phase: EnrolPhase) => void;
  failed: (code: string) => void;
}) {
  const { created, devices, phase, failed } = options;
  let socket: EnrolSocket | null = null;
  let mic: Mic | null = null;
  let over = false;
  let sequence = 0;

  const send = (message: ClientMessage) => socket?.send(JSON.stringify(message));
  const quiet = () => {
    mic?.stop();
    mic = null;
  };
  const finish = () => {
    if (over) return;
    over = true;
    quiet();
    socket?.close();
    phase("over");
  };

  const record = async () => {
    try {
      const started = await devices.mic((opus) => {
        if (!over && mic) socket?.send(encodeFrame(FRAME_SOURCE.mic, ++sequence, opus));
      });
      if (over) return started.stop();
      mic = started;
      phase("recording");
    } catch {
      failed("mic_unavailable");
      finish();
    }
  };

  const receive = (raw: string) => {
    let event: unknown;
    try {
      event = JSON.parse(raw);
    } catch {
      return;
    }
    if (over || !validateServerEvent(event)) return;
    if (event.type === "error") failed(event.payload.code);
    if (event.type !== "session.state") return;
    if (event.payload.status === "active") void record();
    else finish();
  };

  phase("connecting");
  socket = devices.socket(created.stream_url, options.token, {
    open: () =>
      send({
        type: "session.start",
        mode: "voice_enrol",
        profile: "team",
        meeting_hint: { calendar_event_id: null, join_code: null },
        sources: ["mic"],
        client: { kind: "phone", version: options.version, os: "web" },
      }),
    message: receive,
    closed: () => {
      if (!over) failed("server_unreachable");
      finish();
    },
  });

  return {
    /** Enough has been said: the server makes the voiceprint and says when it is done. */
    done(): void {
      if (over) return;
      quiet();
      send({ type: "session.stop", reason: "user" });
      phase("saving");
    },
    /** Leaving: closing the socket makes the server throw away what it heard. */
    abandon(): void {
      over = true;
      quiet();
      socket?.close();
    },
  };
}

export type Enrolment = ReturnType<typeof enrol>;

// Takes 20 ms of samples at a time out of the audio thread.
const WORKLET = `
registerProcessor("ignis-frames", class extends AudioWorkletProcessor {
  constructor() { super(); this.frame = new Float32Array(320); this.at = 0; }
  process(inputs) {
    for (const sample of inputs[0][0] ?? []) {
      this.frame[this.at++] = sample;
      if (this.at === 320) { this.port.postMessage(this.frame.slice()); this.at = 0; }
    }
    return true;
  }
});`;

/** The browser's own: a WebSocket (D-063) and the microphone through WebCodecs. */
export const browserVoiceDevices: VoiceDevices = {
  socket(stream_url, token, events) {
    const socket = new WebSocket(stream_url, ["ignis.v1", `ignis.token.${token}`]);
    socket.onopen = () => events.open();
    socket.onmessage = ({ data }) => {
      if (typeof data === "string") events.message(data);
    };
    socket.onclose = () => events.closed();
    return { send: (data) => socket.send(data), close: () => socket.close() };
  },

  async mic(packet) {
    // Throws where the browser has no Opus encoder.
    if (typeof AudioEncoder === "undefined") throw new Error("no Opus encoder");
    const media = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 } });
    const context = new AudioContext({ sampleRate: 16000 });
    let encoder: AudioEncoder | null = null;
    const stop = () => {
      for (const track of media.getTracks()) track.stop();
      void context.close().catch(() => {});
      if (encoder && encoder.state !== "closed") encoder.close();
    };
    try {
      encoder = new AudioEncoder({
        output: (chunk) => {
          const opus = new Uint8Array(chunk.byteLength);
          chunk.copyTo(opus);
          packet(opus);
        },
        error: () => stop(),
      });
      encoder.configure({
        codec: "opus",
        sampleRate: 16000,
        numberOfChannels: 1,
        bitrate: 24000,
        opus: { frameDuration: 20000 },
      } as AudioEncoderConfig);
      const url = URL.createObjectURL(new Blob([WORKLET], { type: "text/javascript" }));
      await context.audioWorklet.addModule(url).finally(() => URL.revokeObjectURL(url));
      const node = new AudioWorkletNode(context, "ignis-frames", { numberOfOutputs: 0 });
      let at = 0;
      node.port.onmessage = ({ data }: MessageEvent<Float32Array<ArrayBuffer>>) => {
        if (encoder?.state !== "configured") return;
        const frame = new AudioData({
          format: "f32-planar",
          sampleRate: 16000,
          numberOfFrames: data.length,
          numberOfChannels: 1,
          timestamp: at,
          data,
        });
        at += 20000;
        encoder.encode(frame);
        frame.close();
      };
      context.createMediaStreamSource(media).connect(node);
    } catch (error) {
      stop();
      throw error;
    }
    return { stop };
  },
};
