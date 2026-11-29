// Local TLS WebSocket server speaking Deepgram's `/v1/listen` streaming protocol for
// gateway load benchmarking (#8, D-116). Never logs tokens, headers or transcript words outside
// fixed summary counts.
import { readFileSync } from "node:fs";

const BYTES_PER_MS = 32;
const VOICED_RMS = 500;
const PARTIAL_EVERY_MS = 500;
const END_SILENCE_MS = 200;

export interface StreamSentence {
  startMs: number;
  endMs: number;
  partials: number;
}

export interface MockDeepgramEvent {
  isFinal: boolean;
  fromFinalize: boolean;
  text: string;
  startMs: number;
  endMs: number;
}

function rms(pcm16: Uint8Array): number {
  const view = new DataView(pcm16.buffer, pcm16.byteOffset, pcm16.byteLength);
  const samples = Math.floor(pcm16.byteLength / 2);
  let sum = 0;
  for (let i = 0; i < samples; i++) sum += view.getInt16(i * 2, true) ** 2;
  return samples ? Math.sqrt(sum / samples) : 0;
}

/** Deterministic PCM energy tracker shared between `mock-deepgram.ts` and `loadgen.ts`. */
export class MockDeepgramTracker {
  private positionMs = 0;
  private sentence: StreamSentence | null = null;
  private silentMs = 0;

  feed(pcm16: Uint8Array): MockDeepgramEvent[] {
    const events: MockDeepgramEvent[] = [];
    const ms = pcm16.byteLength / BYTES_PER_MS;
    const startMs = this.positionMs;
    this.positionMs += ms;
    if (rms(pcm16) >= VOICED_RMS) {
      this.silentMs = 0;
      this.sentence ??= { startMs, endMs: startMs, partials: 0 };
      this.sentence.endMs = this.positionMs;
      const heard = this.sentence.endMs - this.sentence.startMs;
      if (heard >= (this.sentence.partials + 1) * PARTIAL_EVERY_MS) {
        this.sentence.partials++;
        events.push(this.event(false, false));
      }
    } else if (this.sentence) {
      this.silentMs += ms;
      if (this.silentMs >= END_SILENCE_MS) {
        events.push(this.event(true, false));
        this.sentence = null;
        this.silentMs = 0;
      }
    }
    return events;
  }

  finalize(): MockDeepgramEvent | null {
    if (!this.sentence) return null;
    const event = this.event(true, true);
    this.sentence = null;
    this.silentMs = 0;
    return event;
  }

  private event(isFinal: boolean, fromFinalize: boolean): MockDeepgramEvent {
    const current = this.sentence as StreamSentence;
    const duration = Math.round(current.endMs - current.startMs);
    return {
      isFinal,
      fromFinalize,
      text: `deepgram audio ${duration} ms`,
      startMs: current.startMs,
      endMs: current.endMs,
    };
  }
}

function formatResult(event: MockDeepgramEvent): string {
  const tokens = event.text.split(" ");
  const spanSec = Math.max(0.01, (event.endMs - event.startMs) / 1000);
  const stepSec = spanSec / tokens.length;
  const startSec = event.startMs / 1000;
  const words = tokens.map((token, i) => ({
    word: token,
    punctuated_word: token,
    start: Number((startSec + i * stepSec).toFixed(3)),
    end: Number((startSec + (i + 1) * stepSec).toFixed(3)),
    confidence: 0.99,
    language: "en",
  }));
  return JSON.stringify({
    type: "Results",
    is_final: event.isFinal,
    speech_final: event.isFinal,
    from_finalize: event.fromFinalize,
    channel: { alternatives: [{ transcript: event.text, languages: ["en"], words }] },
  });
}

if (import.meta.main) {
  const port = Number(process.env.PORT ?? 8443);
  const certPath = process.env.TLS_CERT;
  const keyPath = process.env.TLS_KEY;
  if (!certPath || !keyPath) throw new Error("TLS_CERT and TLS_KEY must be set");
  const cert = readFileSync(certPath, "utf8");
  const key = readFileSync(keyPath, "utf8");

  interface SocketState {
    tracker: MockDeepgramTracker;
  }

  let opened = 0;
  let active = 0;
  let peakActive = 0;
  let audioFrames = 0;
  let audioBytes = 0;
  let partialsSent = 0;
  let finalsSent = 0;
  let unauthorized = 0;

  const server = Bun.serve<SocketState>({
    hostname: "0.0.0.0",
    port,
    tls: { cert, key },
    fetch(request, bunServer) {
      const url = new URL(request.url);
      if (url.pathname === "/health") return new Response("ok");
      if (url.pathname !== "/v1/listen") return new Response("not found", { status: 404 });
      const auth = request.headers.get("authorization") ?? "";
      if (!auth.startsWith("Token ") || auth.length <= 6) {
        unauthorized++;
        return new Response("unauthorized", { status: 401 });
      }
      const ok = bunServer.upgrade(request, { data: { tracker: new MockDeepgramTracker() } });
      return ok ? undefined : new Response("bad upgrade", { status: 400 });
    },
    websocket: {
      perMessageDeflate: false,
      open() {
        opened++;
        active++;
        if (active > peakActive) peakActive = active;
      },
      message(socket, data) {
        if (typeof data === "string") {
          try {
            const msg = JSON.parse(data) as { type?: string };
            if (msg.type === "Finalize") {
              const event = socket.data.tracker.finalize();
              if (event) {
                finalsSent++;
                socket.send(formatResult(event));
              }
            } else if (msg.type === "CloseStream") {
              socket.close(1000);
            }
          } catch {
            // Ignore malformed control frames in load mock.
          }
          return;
        }
        const chunk = data instanceof Uint8Array ? data : new Uint8Array(data);
        audioFrames++;
        audioBytes += chunk.byteLength;
        for (const event of socket.data.tracker.feed(chunk)) {
          if (event.isFinal) finalsSent++;
          else partialsSent++;
          socket.send(formatResult(event));
        }
      },
      close() {
        active = Math.max(0, active - 1);
      },
    },
  });

  const emitSummary = () => {
    console.log(
      JSON.stringify({
        event: "mock_vendor_summary",
        opened,
        peakActive,
        activeAtStop: active,
        audioFrames,
        audioBytes,
        partialsSent,
        finalsSent,
        unauthorized,
      }),
    );
  };

  for (const signal of ["SIGTERM", "SIGINT"] as const) {
    process.on(signal, () => {
      emitSummary();
      void server.stop(true);
      process.exit(0);
    });
  }

  console.log(JSON.stringify({ event: "listening", service: "mock-deepgram", port: server.port }));
}
