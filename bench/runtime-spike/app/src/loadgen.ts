// Load generator: N streams of 20 ms frames in real time. All times are taken on this process's
// clock. Prints one JSON result line. Always run on node:22-slim, whatever the server is.
import process from "node:process";
import { validateServerEvent } from "@ignis/contracts";
import { WebSocket } from "ws";
import { encodeCorpus } from "./opus.ts";

const URL_ = process.env.URL ?? "ws://127.0.0.1:8080";
const STREAMS = Number(process.env.STREAMS ?? 200);
const WARMUP_S = Number(process.env.WARMUP ?? 30);
const DURATION_S = Number(process.env.DURATION ?? 300);
const FRAME_MS = 20;
const PARTIAL = 10;

const corpus = encodeCorpus(500);
let disconnects = 0;
let invalidEvents = 0;
let received = 0;
let measuring = false;
let stopping = false;

interface Stream {
  socket: WebSocket;
  next: number;
  due: number;
  offset: number;
  pending: Map<number, { at: number; measured: boolean }>;
}
const latencies: number[] = [];
const lateness: number[] = [];

const open = (index: number) =>
  new Promise<Stream>((resolve, reject) => {
    const socket = new WebSocket(URL_, { perMessageDeflate: false });
    const stream: Stream = {
      socket,
      next: 0,
      due: 0,
      offset: (index * 7) % corpus.length,
      pending: new Map(),
    };
    socket.on("open", () => {
      socket.send(
        JSON.stringify({
          type: "session.start",
          mode: "meeting",
          profile: "team",
          meeting_hint: { calendar_event_id: null, join_code: null },
          sources: ["mic"],
          client: { kind: "desktop", version: "1.0.0", os: "spike" },
        }),
      );
    });
    socket.on("message", (data) => {
      const now = performance.now();
      const event = JSON.parse(data.toString());
      if (++received % 500 === 1 && !validateServerEvent(event)) invalidEvents++;
      if (event.type === "session.state") return resolve(stream);
      const sequence = Number(event.payload.segment_id.slice(4));
      const sent = stream.pending.get(sequence);
      if (!sent) return;
      stream.pending.delete(sequence);
      if (sent.measured) latencies.push(now - sent.at);
    });
    socket.on("error", reject);
    socket.on("close", () => {
      if (!stopping) disconnects++;
    });
  });

const streams: Stream[] = [];
for (let i = 0; i < STREAMS; i += 20) {
  const batch = Array.from({ length: Math.min(20, STREAMS - i) }, (_, k) => open(i + k));
  streams.push(...(await Promise.all(batch)));
}

// Stream i starts i/STREAMS of a partial period later, so frames and events are spread evenly.
const start = performance.now() + 100;
streams.forEach((s, i) => {
  s.due = start + (i * FRAME_MS * PARTIAL) / STREAMS;
});
let framesSent = 0;
let windowStart = 0;
let windowEnd = 0;
let cpu = process.cpuUsage();
const measureFrom = start + WARMUP_S * 1000;
const measureTo = measureFrom + DURATION_S * 1000;

await new Promise<void>((done) => {
  const tick = () => {
    const now = performance.now();
    if (!measuring && now >= measureFrom && now < measureTo) {
      measuring = true;
      windowStart = Date.now();
      cpu = process.cpuUsage();
    }
    if (now >= measureTo) {
      windowEnd = Date.now();
      cpu = process.cpuUsage(cpu);
      return done();
    }
    for (const s of streams) {
      while (s.due <= now) {
        const packet = corpus[(s.offset + s.next) % corpus.length]!;
        const frame = Buffer.allocUnsafe(5 + packet.length);
        frame[0] = 0x01;
        frame.writeUInt32BE(s.next, 1);
        frame.set(packet, 5);
        const at = performance.now();
        if (measuring) lateness.push(at - s.due);
        if (s.next % PARTIAL === PARTIAL - 1) s.pending.set(s.next, { at, measured: measuring });
        s.socket.send(frame);
        framesSent++;
        s.next++;
        s.due += FRAME_MS;
      }
    }
    setTimeout(tick, 1);
  };
  tick();
});

await new Promise((r) => setTimeout(r, 3000));
const response = await fetch(`${URL_.replace("ws", "http")}/stats`);
const stats = (await response.json()) as { frames: number; errors: number };
const lostEvents = streams.reduce((n, s) => n + s.pending.size, 0);
stopping = true;
for (const s of streams) s.socket.close();

const percentile = (sorted: number[], p: number) =>
  sorted.length
    ? sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)]!
    : 0;
const summary = (values: number[]) => {
  values.sort((a, b) => a - b);
  return {
    n: values.length,
    p50: percentile(values, 50),
    p95: percentile(values, 95),
    p99: percentile(values, 99),
    max: values.at(-1) ?? 0,
  };
};
console.log(
  JSON.stringify({
    streams: STREAMS,
    durationS: DURATION_S,
    windowStart,
    windowEnd,
    latencyMs: summary(latencies),
    sendLatenessMs: summary(lateness),
    framesSent,
    framesDecoded: stats.frames,
    serverErrors: stats.errors,
    lostEvents,
    invalidEvents,
    disconnects,
    loadgenCpuPercent: (cpu.user + cpu.system) / 10 / (windowEnd - windowStart),
  }),
);
process.exit(0);
