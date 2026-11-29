// Load generator for the real gateway (AGENTS.md 10.1, M1 row). SESSIONS sessions, each with one
// socket and one mic source, send real 20 ms Opus packets in real time. All times are taken on
// this process's clock. Runs under Bun in a container; prints one JSON result line.
//
// Latency measured: from just before the send of the 20 ms frame that makes the fake recogniser
// produce a result, to the receipt of that `transcript.line` here. It covers the socket both ways
// (one Docker bridge, no TLS), header and Opus decode, the fake recogniser, contract validation and
// serialisation. It does NOT include capture, VAD, encoding, a real recogniser, or the wait that
// ends a sentence (a final is counted from the silent frame that triggers it).
//
// Which frame triggers which result is worked out before the run, by passing the same packet
// sequence through the gateway's own decoder and fake recogniser.
import { validateServerEvent, validateSessionCreated } from "../../packages/contracts/src/index.js";
// Dev dependency of services/core (WASM libopus), used here only to encode.
import OpusScript from "../../services/core/node_modules/opusscript/index.js";
import { FakeAsrStream } from "../../services/core/src/asr/fake.ts";
import { signToken } from "../../services/core/src/auth.ts";
import { devId } from "../../services/core/src/dev/ids.ts";
import { SourceDecoder } from "../../services/core/src/gateway/audio.ts";
import { MockDeepgramTracker } from "./mock-deepgram.ts";

const env = (name: string, fallback: number) => Number(process.env[name] ?? fallback);
const API = process.env.API ?? "http://127.0.0.1:8080";
const KEY = process.env.SESSION_SIGNING_KEY ?? "";
// The gateway under test: a token counts in its region and in dev only.
const REGION = process.env.AWS_REGION || "sa-east-1";
const SESSIONS = env("SESSIONS", 200);
const SOURCES = env("SOURCES", 1);
if (SOURCES !== 1 && SOURCES !== 2) throw new Error("SOURCES must be 1 or 2");
const VENDOR = process.env.VENDOR ?? "fake";
if (VENDOR !== "fake" && VENDOR !== "deepgram") throw new Error("VENDOR must be fake or deepgram");
const PER_USER = 5;
const WARMUP_S = env("WARMUP", 30);
const DURATION_S = env("DURATION", 300);

const FRAME_MS = 20;
const RATE = 16000;
const SAMPLES = (RATE * FRAME_MS) / 1000;
// One cycle: 1.6 s of sound (partials at 0.5, 1.0 and 1.5 s) and 0.4 s of silence (one final).
const VOICED_FRAMES = 80;
const CYCLE_FRAMES = 100;

/** Speech-like sound: harmonics of a gliding pitch, with a syllable-rate envelope, never faint. */
function corpus(): Uint8Array[] {
  const encoder = new OpusScript(RATE, 1, OpusScript.Application.VOIP);
  encoder.setBitrate(24000); // as the capture library (apps/desktop/crates/capture)
  const packets: Uint8Array[] = [];
  let phase = 0;
  let noise = 1;
  for (let f = 0; f < CYCLE_FRAMES; f++) {
    const pcm = Buffer.alloc(SAMPLES * 2);
    for (let i = 0; f < VOICED_FRAMES && i < SAMPLES; i++) {
      const t = (f * SAMPLES + i) / RATE;
      phase += (2 * Math.PI * (140 + 40 * Math.sin(2 * Math.PI * 1.3 * t))) / RATE;
      let sample = 0;
      for (let h = 1; h <= 12; h++) sample += Math.sin(h * phase) / h;
      noise = (noise * 48271) % 2147483647;
      sample += (noise / 2147483647 - 0.5) * 0.3;
      const envelope = 0.55 + 0.45 * Math.sin(2 * Math.PI * 4 * t);
      pcm.writeInt16LE(Math.round(sample * envelope * 5000), i * 2);
    }
    packets.push(new Uint8Array(encoder.encode(pcm, SAMPLES)));
  }
  encoder.delete();
  return packets;
}

interface Expected {
  text: string;
  final: boolean;
}

/** For each frame index of a stream, the result it causes, if any. */
async function triggers(packets: Uint8Array[], frames: number): Promise<Map<number, Expected>> {
  const decoder = await SourceDecoder.create();
  const found = new Map<number, Expected>();
  if (VENDOR === "deepgram") {
    const tracker = new MockDeepgramTracker();
    for (let frame = 0; frame < frames; frame++) {
      const decoded = decoder.decode(frame, packets[frame % packets.length] as Uint8Array);
      if (!decoded) throw new Error("a packet of the corpus does not decode");
      for (const pcm of decoded.pcm) {
        const events = tracker.feed(pcm);
        if (events.length > 1) throw new Error("two results from one frame");
        const only = events[0];
        if (only) found.set(frame, { text: only.text, final: only.isFinal });
      }
    }
    decoder.free();
    return found;
  }
  const asr = new FakeAsrStream();
  let frame = 0;
  const queue = (asr as unknown as { queue: { push(r: { kind: string; text: string }): void } })
    .queue;
  queue.push = (result) => {
    if (found.has(frame)) throw new Error("two results from one frame");
    found.set(frame, { text: result.text, final: result.kind === "final" });
  };
  for (; frame < frames; frame++) {
    const decoded = decoder.decode(frame, packets[frame % packets.length] as Uint8Array);
    if (!decoded) throw new Error("a packet of the corpus does not decode");
    for (const pcm of decoded.pcm) await asr.send(pcm);
  }
  await asr.close();
  decoder.free();
  return found;
}

const packets = corpus();
const maxFrames = Math.ceil(((WARMUP_S + DURATION_S + 5) * 1000) / FRAME_MS);
const expected = await triggers(packets, maxFrames);

let sending = false;
let sendingDone = false;
let stopping = false;
let measuring = false;
let disconnects = 0;
let invalidEvents = 0;
let mismatched = 0;
let unexpected = 0;
let received = 0;
const errorEvents: Record<string, number> = {};
const latencies = { partial: [] as number[], final: [] as number[] };
const lateness: number[] = [];

interface PendingEvent extends Expected {
  at: number;
  measured: boolean;
}

interface Stream {
  socket: WebSocket;
  next: number;
  due: number;
  pending: { mic: PendingEvent[]; system: PendingEvent[] };
}

async function open(index: number): Promise<Stream> {
  // The same company, one user per PER_USER sessions (the gateway's limit of live sessions).
  const user_id = `usr_load_${Math.floor(index / PER_USER)}`;
  const who = { company_id: devId("cmp_dev"), user_id: devId(user_id), role: "member" as const };
  const authorization = `Bearer ${signToken(who, KEY, REGION, "dev")}`;
  const response = await fetch(`${API}/v1/sessions`, {
    method: "POST",
    headers: { authorization },
  });
  if (!response.ok) throw new Error(`POST /v1/sessions answered ${response.status}`);
  const created = (await response.json()) as { session_id: string; stream_url: string };
  if (!validateSessionCreated(created)) throw new Error("unexpected body of POST /v1/sessions");
  const sources = SOURCES === 2 ? ["mic", "system"] : ["mic"];
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(created.stream_url, { headers: { authorization } });
    const stream: Stream = { socket, next: 0, due: 0, pending: { mic: [], system: [] } };
    let ready = false;
    socket.addEventListener("open", () =>
      socket.send(
        JSON.stringify({
          type: "session.start",
          mode: "meeting",
          profile: "team",
          meeting_hint: { calendar_event_id: null, join_code: null },
          sources,
          client: { kind: "desktop", version: "1.0.0", os: "load" },
        }),
      ),
    );
    socket.addEventListener("message", ({ data }) => {
      const now = performance.now();
      const event = JSON.parse(String(data));
      // A sample is validated, so that the generator's own cost stays small.
      if (++received % 200 === 1 && !validateServerEvent(event)) invalidEvents++;
      if (event.type === "session.state") {
        ready = true;
        return resolve(stream);
      }
      if (event.type === "error") {
        errorEvents[event.payload.code] = (errorEvents[event.payload.code] ?? 0) + 1;
        return;
      }
      if (event.type !== "transcript.line") return;
      const bucket = event.payload.speaker?.user_id === null ? "system" : "mic";
      const next = stream.pending[bucket].shift();
      if (!next) {
        // A sentence cut off when sending ends is closed by the recogniser's idle timer.
        if (!sendingDone) unexpected++;
        return;
      }
      if (event.payload.text !== next.text || event.payload.final !== next.final) mismatched++;
      else if (next.measured) latencies[next.final ? "final" : "partial"].push(now - next.at);
    });
    socket.addEventListener("error", () => reject(new Error("the socket failed")));
    socket.addEventListener("close", () => {
      if (!ready) reject(new Error("socket closed before ready"));
      if (!stopping) disconnects++;
    });
  });
}

const streams: Stream[] = [];
for (let i = 0; i < SESSIONS; i += 10) {
  const batch = Array.from({ length: Math.min(10, SESSIONS - i) }, (_, k) => open(i + k));
  streams.push(...(await Promise.all(batch)));
}

// Starts are spread over about one cycle, so that frames and results do not arrive in bursts.
const start = performance.now() + 100;
streams.forEach((s, i) => {
  s.due = start + i * 10.1;
});
let framesSent = 0;
let windowStart = 0;
let windowEnd = 0;
let cpu = process.cpuUsage();
const measureFrom = start + WARMUP_S * 1000;
const measureTo = measureFrom + DURATION_S * 1000;
let framesInWindow = 0;
let bytesInWindow = 0;
sending = true;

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
      sending = false;
      return done();
    }
    for (const s of streams) {
      while (s.due <= now) {
        const packet = packets[s.next % packets.length] as Uint8Array;
        const result = expected.get(s.next);
        for (let src = 0; src < SOURCES; src++) {
          const frame = new Uint8Array(5 + packet.length);
          frame[0] = src === 0 ? 0x01 : 0x02;
          new DataView(frame.buffer).setUint32(1, s.next, false);
          frame.set(packet, 5);
          const at = performance.now();
          if (result) {
            s.pending[src === 0 ? "mic" : "system"].push({
              ...result,
              at,
              measured: measuring,
            });
          }
          s.socket.send(frame);
          framesSent++;
          if (measuring) {
            lateness.push(at - s.due);
            framesInWindow++;
            bytesInWindow += packet.length;
          }
        }
        s.next++;
        s.due += FRAME_MS;
      }
    }
    if (sending) setTimeout(tick, 1);
  };
  tick();
});
sendingDone = true;

await Bun.sleep(5000);
const lostEvents = streams.reduce((n, s) => n + s.pending.mic.length + s.pending.system.length, 0);
stopping = true;
for (const s of streams) {
  s.socket.send(JSON.stringify({ type: "session.stop", reason: "user" }));
}
await Bun.sleep(1000);
for (const s of streams) s.socket.close();

const percentile = (sorted: number[], p: number) =>
  sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] ?? null;
const summary = (values: number[]) => {
  const sorted = values.toSorted((a, b) => a - b);
  const round = (v: number | null) => (v === null ? null : Math.round(v * 100) / 100);
  return {
    n: sorted.length,
    p50: round(percentile(sorted, 50)),
    p95: round(percentile(sorted, 95)),
    p99: round(percentile(sorted, 99)),
    max: round(sorted.at(-1) ?? null),
  };
};

console.log(
  JSON.stringify({
    sessions: streams.length,
    users: Math.ceil(streams.length / PER_USER),
    sourcesPerSession: SOURCES,
    totalStreams: streams.length * SOURCES,
    vendor: VENDOR,
    warmupS: WARMUP_S,
    durationS: DURATION_S,
    windowStart,
    windowEnd,
    latencyMs: summary(latencies.partial.concat(latencies.final)),
    partialLatencyMs: summary(latencies.partial),
    finalLatencyMs: summary(latencies.final),
    sendLatenessMs: summary(lateness),
    eventsPerSecond: Math.round((latencies.partial.length + latencies.final.length) / DURATION_S),
    framesSent,
    framesPerSecond: Math.round(framesInWindow / DURATION_S),
    meanPacketBytes: Math.round(bytesInWindow / framesInWindow),
    lostEvents,
    mismatchedEvents: mismatched,
    unexpectedEvents: unexpected,
    invalidEvents,
    errorEvents,
    disconnects,
    loadgenCpuPercent: Math.round((cpu.user + cpu.system) / 10 / (windowEnd - windowStart)),
  }),
);
process.exit(0);
