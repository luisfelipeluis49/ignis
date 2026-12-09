// Practice from the browser (F11, 7.11): the microphone goes up as Opus on the practice socket and
// Ignis's voice comes down on it. The server decides when a turn has ended. Nothing is recorded or
// kept here.
import {
  type ClientMessage,
  decodeFrame,
  encodeFrame,
  FRAME_SOURCE,
  type SessionCreated,
  validateServerEvent,
} from "@ignis/contracts";
import { browserVoiceDevices, type EnrolSocket, type Mic } from "./voice.ts";

export interface PracticeSocketEvents {
  open(): void;
  message(data: string): void;
  audio(frame: Uint8Array): void;
  closed(): void;
}

export interface Speaker {
  play(opus: Uint8Array): void;
  /** Drops what has not been heard yet. */
  hush(): void;
  close(): void;
}

export interface PracticeDevices {
  socket(stream_url: string, token: string, events: PracticeSocketEvents): EnrolSocket;
  mic(packet: (opus: Uint8Array) => void): Promise<Mic>;
  speaker(): Speaker;
}

export type PracticePhase = "connecting" | "listening" | "speaking" | "over";

export function practise(options: {
  created: SessionCreated;
  token: string;
  version: string;
  devices: PracticeDevices;
  phase: (phase: PracticePhase) => void;
  /** What Ignis is saying, as text. */
  said: (text: string) => void;
  failed: (code: string) => void;
}) {
  const { created, devices, phase, said, failed } = options;
  let socket: EnrolSocket | null = null;
  let mic: Mic | null = null;
  let speaker: Speaker | null = null;
  let over = false;
  let opened = false;
  let sequence = 0;

  const send = (message: ClientMessage) => socket?.send(JSON.stringify(message));
  const finish = () => {
    if (over) return;
    over = true;
    mic?.stop();
    mic = null;
    speaker?.close();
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
      phase("listening");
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
    if (event.type === "ignis.speaking") {
      said(event.payload.text);
      phase("speaking");
    }
    if (event.type === "ignis.speaking.ended") {
      if (event.payload.interrupted) speaker?.hush();
      phase("listening");
    }
    if (event.type !== "session.state") return;
    if (event.payload.status === "active") {
      if (!mic) void record();
    } else finish();
  };

  phase("connecting");
  // Made on the click that started this, so that the browser lets it play.
  speaker = devices.speaker();
  socket = devices.socket(created.stream_url, options.token, {
    open: () => {
      if (over) return;
      opened = true;
      send({
        type: "session.start",
        mode: "practice",
        profile: "team",
        meeting_hint: { calendar_event_id: null, join_code: null },
        sources: ["mic"],
        client: { kind: "phone", version: options.version, os: "web" },
      });
    },
    message: receive,
    audio: (data) => {
      if (over) return;
      try {
        const frame = decodeFrame(data);
        if (frame.source === FRAME_SOURCE.down) speaker?.play(frame.packet);
      } catch {
        // Not a frame of the contract: not played.
      }
    },
    closed: () => {
      if (!over) failed("server_unreachable");
      finish();
    },
  });

  return {
    /** Stops Ignis mid-sentence, here at once and on the server. */
    interrupt(): void {
      if (over) return;
      speaker?.hush();
      send({ type: "interrupt" });
    },
    /** Ends the scene. */
    end(): void {
      if (over) return;
      if (opened) {
        try {
          send({ type: "session.stop", reason: "user" });
        } catch {
          // Best-effort stop; socket may already be closing.
        }
      }
      finish();
    },
  };
}

export type Practising = ReturnType<typeof practise>;

/** Ignis's voice through WebCodecs, one packet after another. */
function browserSpeaker(): Speaker {
  const context = new AudioContext();
  const playing = new Set<AudioBufferSourceNode>();
  let next = 0;
  let timestamp = 0;
  let decoder: AudioDecoder | null = null;
  const open = () => {
    if (typeof AudioDecoder === "undefined") return null;
    const made = new AudioDecoder({
      output: (data) => {
        const buffer = context.createBuffer(1, data.numberOfFrames, data.sampleRate);
        data.copyTo(buffer.getChannelData(0), { planeIndex: 0, format: "f32-planar" });
        data.close();
        const source = context.createBufferSource();
        source.buffer = buffer;
        source.connect(context.destination);
        next = Math.max(next, context.currentTime + 0.05);
        source.start(next);
        next += buffer.duration;
        playing.add(source);
        source.onended = () => playing.delete(source);
      },
      error: () => {},
    });
    made.configure({ codec: "opus", sampleRate: 16000, numberOfChannels: 1 });
    return made;
  };
  return {
    play(opus) {
      if (!decoder || decoder.state === "closed") decoder = open();
      decoder?.decode(new EncodedAudioChunk({ type: "key", timestamp, data: opus.slice() }));
      timestamp += 20000;
    },
    hush() {
      for (const source of playing) source.stop();
      playing.clear();
      next = 0;
      if (decoder && decoder.state !== "closed") decoder.close();
      decoder = null;
    },
    close() {
      this.hush();
      void context.close().catch(() => {});
    },
  };
}

export const browserPracticeDevices: PracticeDevices = {
  socket(stream_url, token, events) {
    const socket = new WebSocket(stream_url, ["ignis.v1", `ignis.token.${token}`]);
    socket.binaryType = "arraybuffer";
    socket.onopen = () => events.open();
    socket.onmessage = ({ data }) => {
      if (typeof data === "string") events.message(data);
      else events.audio(new Uint8Array(data as ArrayBuffer));
    };
    socket.onclose = () => events.closed();
    return {
      send: (data) => {
        if (socket.readyState === WebSocket.OPEN) socket.send(data);
      },
      close: () => socket.close(),
    };
  },
  // With the browser's echo cancellation on, so that Ignis does not hear itself.
  mic: (packet) => browserVoiceDevices.mic(packet),
  speaker: browserSpeaker,
};
