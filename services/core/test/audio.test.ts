// The audio path over a real socket, with real Opus packets.
import { afterEach, describe, expect, it, spyOn } from "bun:test";
import { encodeFrame, FRAME_SOURCE, type FrameSourceByte } from "@ignis/contracts";
import OpusScript from "opusscript";
import { FakeAsr, type FakeAsrStream } from "../src/asr/fake.ts";
import type { AsrAdapter } from "../src/asr/types.ts";
import { MAX_CONCEALED_FRAMES, SourceDecoder } from "../src/gateway/audio.ts";
import { DEFAULT_LIMITS, type SessionLimits } from "../src/gateway/sessions.ts";
import { isUuid } from "../src/ids.ts";
import { withoutLibopusLines } from "../src/libopus.ts";
import { ANA, Client, eventually, START, STOP, startGateway, token } from "./helpers.ts";

const ana = token("usr_ana");
const ben = token("usr_ben");
const SAMPLES = 320;

/** 20 ms packets of a tone (0 Hz is silence), from one encoder. */
function tone(hz: number, count: number): Uint8Array[] {
  const encoder = new OpusScript(16000, 1, OpusScript.Application.VOIP);
  const packets = Array.from({ length: count }, (_, i) => {
    const pcm = Buffer.alloc(SAMPLES * 2);
    for (let s = 0; s < SAMPLES; s++) {
      const t = (i * SAMPLES + s) / 16000;
      pcm.writeInt16LE(Math.round(8000 * Math.sin(2 * Math.PI * hz * t)), s * 2);
    }
    return new Uint8Array(encoder.encode(pcm, SAMPLES));
  });
  encoder.delete();
  return packets;
}

/** The pitch of PCM16, from its zero crossings. */
function pitch(chunks: Uint8Array[]): number {
  const bytes = Buffer.concat(chunks);
  let crossings = 0;
  for (let i = 2; i + 1 < bytes.length; i += 2)
    if (bytes.readInt16LE(i - 2) < 0 !== bytes.readInt16LE(i) < 0) crossings++;
  return (crossings * 16000) / bytes.length;
}

interface Heard {
  stream: FakeAsrStream;
  pcm: Uint8Array[];
  closed: boolean;
}

/** The fake recogniser, remembering what reached it. */
function recording(delayMs = 0) {
  const heard: Heard[] = [];
  const fake = new FakeAsr();
  const asr: AsrAdapter = {
    async open(pair, keyterms) {
      if (delayMs) await Bun.sleep(delayMs);
      const stream = await fake.open(pair, keyterms);
      const entry: Heard = { stream, pcm: [], closed: false };
      heard.push(entry);
      const send = stream.send.bind(stream);
      const close = stream.close.bind(stream);
      stream.send = (pcm16) => {
        entry.pcm.push(new Uint8Array(pcm16));
        return send(pcm16);
      };
      stream.close = () => {
        entry.closed = true;
        return close();
      };
      return stream;
    },
  };
  return { asr, heard };
}

const closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

async function setUp(options: { delayMs?: number; limits?: SessionLimits } = {}) {
  const mic = recording(options.delayMs);
  const system = recording(options.delayMs);
  const gateway = await startGateway("dev", async () => {}, {
    asr: mic.asr,
    systemAsr: system.asr,
    limits: options.limits ?? DEFAULT_LIMITS,
  });
  closers.push(gateway.close);
  const session = await gateway.createSession(ana);
  const client = await Client.open(session.stream_url, ana);
  return { gateway, session, client, mic: mic.heard, system: system.heard };
}

function play(client: Client, source: FrameSourceByte, packets: Uint8Array[], from: number) {
  packets.forEach((packet, i) => {
    client.socket.send(encodeFrame(source, from + i, packet));
  });
  return from + packets.length;
}

const samples = (heard: Heard[]) =>
  heard.reduce((sum, h) => sum + h.pcm.reduce((n, chunk) => n + chunk.length / 2, 0), 0);

describe("audio path", () => {
  it("hands the recogniser only the audio between session.start and session.stop", async () => {
    const { client, mic, gateway } = await setUp();
    // A different pitch in each phase tells them apart at the other end.
    let sequence = play(client, FRAME_SOURCE.mic, tone(300, 15), 0);
    await client.start(["mic"]);
    sequence = play(client, FRAME_SOURCE.mic, tone(1000, 25), sequence);
    client.send(STOP);
    play(client, FRAME_SOURCE.mic, tone(2500, 15), sequence);
    await client.settled();
    expect(mic).toHaveLength(1);
    expect(samples(mic)).toBe(25 * SAMPLES);
    expect(Math.abs(pitch(mic[0]?.pcm ?? []) - 1000)).toBeLessThan(100);
    expect(mic[0]?.closed).toBe(true);
    expect(gateway.sessions.frames).toEqual({ accepted: 25, rejected: 30 });
  });

  it("keeps audio sent while the recogniser opens, and drops it on a stop before that", async () => {
    const { client, mic } = await setUp({ delayMs: 80 });
    client.send(START(["mic"]));
    play(client, FRAME_SOURCE.mic, tone(1000, 10), 0);
    await client.next("session.state");
    await eventually(() => expect(samples(mic)).toBe(10 * SAMPLES));

    const other = await setUp({ delayMs: 80 });
    other.client.send(START(["mic"]));
    play(other.client, FRAME_SOURCE.mic, tone(1000, 10), 0);
    other.client.send(STOP);
    await eventually(() => expect(other.mic[0]?.closed).toBe(true));
    expect(samples(other.mic)).toBe(0);
    expect(other.client.events.map((event) => event.type)).toEqual(["session.state"]);
  });

  it("keeps the sources apart, with one segment id per sentence", async () => {
    const { client, mic, system } = await setUp();
    await client.start();
    play(client, FRAME_SOURCE.mic, [...tone(440, 60), ...tone(0, 20)], 0);
    play(client, FRAME_SOURCE.system, [...tone(1500, 30), ...tone(0, 20)], 0);
    const lines = () =>
      client.events.flatMap((e) => (e.type === "transcript.line" ? [e.payload] : []));
    await eventually(() => expect(lines().filter((line) => line.final)).toHaveLength(2));

    expect(samples(mic)).toBe(80 * SAMPLES);
    expect(samples(system)).toBe(50 * SAMPLES);
    expect(Math.abs(pitch(mic[0]?.pcm.slice(0, 60) ?? []) - 440)).toBeLessThan(60);
    expect(Math.abs(pitch(system[0]?.pcm.slice(0, 30) ?? []) - 1500)).toBeLessThan(150);

    const own = lines().filter((line) => line.speaker.user_id === ANA);
    const others = lines().filter((line) => line.speaker.user_id === null);
    expect(others.map((line) => line.speaker.label)).toContain("Other speaker 1");
    expect(own.map((line) => line.final)).toEqual([false, false, true]);
    expect(others.map((line) => line.final)).toEqual([false, true]);
    expect(new Set(own.map((line) => line.segment_id)).size).toBe(1);
    expect(new Set(others.map((line) => line.segment_id)).size).toBe(1);
    expect(own[0]?.segment_id).not.toBe(others[0]?.segment_id);

    // The next sentence has a new id.
    play(client, FRAME_SOURCE.mic, [...tone(440, 30), ...tone(0, 20)], 80);
    await eventually(() => expect(lines().filter((line) => line.final)).toHaveLength(3));
    expect(lines().at(-1)?.segment_id).not.toBe(own[0]?.segment_id);
  });

  it("gives a second user nothing", async () => {
    const { gateway, client } = await setUp();
    const second = await Client.open((await gateway.createSession(ben)).stream_url, ben);
    await client.start(["mic"]);
    await second.start(["mic"]);
    play(client, FRAME_SOURCE.mic, [...tone(440, 40), ...tone(0, 20)], 0);
    await client.next("transcript.line");
    await second.settled();
    expect(second.events.map((event) => event.type)).toEqual(["session.state"]);
  });

  it("drops duplicates and older frames, also after a reconnect, and conceals gaps", async () => {
    const { gateway, session, client, mic } = await setUp();
    const packets = tone(440, 40);
    const send = (to: Client, i: number) =>
      to.socket.send(encodeFrame(FRAME_SOURCE.mic, i, packets[i] as Uint8Array));
    await client.start(["mic"]);
    for (const i of [0, 1, 2, 2, 1, 3]) send(client, i);
    // 4 and 5 are lost.
    send(client, 6);
    await client.settled();
    expect(samples(mic)).toBe(7 * SAMPLES);

    const again = await Client.open(session.stream_url, ana);
    await again.start(["mic"]);
    for (const i of [5, 6, 7]) send(again, i);
    await again.settled();
    expect(samples(mic.slice(1))).toBe(SAMPLES);
    expect(gateway.sessions.frames).toEqual({ accepted: 6, rejected: 4 });
    expect(gateway.logs.join("")).toContain('"frames_concealed"');
  });

  it("closes a silent recogniser stream, keeps the session and resumes on speech", async () => {
    const limits = { maxMs: 3_600_000, silencePauseMs: 60_000 };
    const { gateway, client, mic } = await setUp({ limits });
    await client.start(["mic"]);
    const packets = tone(440, 3);
    play(client, FRAME_SOURCE.mic, packets.slice(0, 1), 0);
    await client.settled();
    gateway.clock.now += 59_999;
    gateway.sessions.sweep();
    expect(mic[0]?.closed).toBe(false);
    gateway.clock.now += 1;
    gateway.sessions.sweep();
    expect(mic[0]?.closed).toBe(true);
    expect(client.events.map((event) => event.type)).toEqual(["session.state"]);

    client.send({ type: "vad", source: "mic", speaking: true, at_ms: 1 });
    play(client, FRAME_SOURCE.mic, packets.slice(1), 1);
    await eventually(() => expect(samples(mic.slice(1))).toBe(2 * SAMPLES));
    expect(mic).toHaveLength(2);
    expect(gateway.logs.join("")).toContain('"asr_resumed"');
  });

  it("stops a session at its maximum length", async () => {
    const limits = { maxMs: 60_000, silencePauseMs: 3_600_000 };
    const { gateway, client, mic } = await setUp({ limits });
    await client.start(["mic"]);
    gateway.clock.now += 60_000;
    gateway.sessions.sweep();
    expect((await client.next("session.state")).payload.status).toBe("stopped");
    expect(mic[0]?.closed).toBe(true);
    play(client, FRAME_SOURCE.mic, tone(440, 2), 0);
    await client.settled();
    expect(samples(mic)).toBe(0);
  });

  it("logs stage timings with segment ids and no text", async () => {
    const { gateway, client } = await setUp();
    await client.start(["mic"]);
    play(client, FRAME_SOURCE.mic, [...tone(440, 40), ...tone(0, 20)], 0);
    await eventually(() => expect(gateway.logs.join("")).toContain('"asr_final"'));
    const stages = gateway.logs
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .filter((entry) => String(entry.event).startsWith("asr_"));
    expect(stages.map((entry) => entry.event)).toEqual(["asr_partial", "asr_final"]);
    for (const entry of stages) {
      expect(entry).toMatchObject({ source: "mic" });
      expect(isUuid(entry.segment_id)).toBe(true);
      expect(typeof entry.ms).toBe("number");
    }
    expect(gateway.logs.join("")).not.toContain("fake audio");
  });

  it("reports a recogniser that cannot open", async () => {
    const asr: AsrAdapter = {
      open: async () => {
        throw new Error("no");
      },
    };
    const gateway = await startGateway("dev", async () => {}, { asr });
    closers.push(gateway.close);
    const client = await Client.open((await gateway.createSession(ana)).stream_url, ana);
    client.send(START(["mic"]));
    expect((await client.next("error")).payload.code).toBe("asr_unavailable");
  });
});

describe("decoder", () => {
  it("conceals a short gap frame by frame, not a long one, and survives a corrupt packet", async () => {
    const decoder = await SourceDecoder.create();
    const [packet] = tone(440, 1) as [Uint8Array];
    expect(decoder.decode(0, packet)?.concealed).toBe(0);
    const short = decoder.decode(3, packet);
    expect(short?.concealed).toBe(2);
    expect(short?.pcm.map((chunk) => chunk.length)).toEqual([640, 640, 640]);
    expect(decoder.decode(5 + MAX_CONCEALED_FRAMES, packet)?.concealed).toBe(0);
    // Not a valid Opus packet.
    expect(decoder.decode(20, new Uint8Array([0xff, 0xff, 0xff]))).toBeNull();
    expect(decoder.decode(21, packet)?.pcm.at(-1)?.length).toBe(640);
    decoder.free();
    expect(decoder.decode(22, packet)).toBeNull();
  });
});

describe("decoder output", () => {
  it("prints nothing for a corrupt packet", async () => {
    const decoder = await SourceDecoder.create();
    const printed = spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(decoder.decode(0, new Uint8Array([0xff, 0xff, 0xff]))).toBeNull();
      expect(printed).not.toHaveBeenCalled();
    } finally {
      printed.mockRestore();
      decoder.free();
    }
  });

  it("drops only the library's lines and always restores console.error", () => {
    const printed = spyOn(console, "error").mockImplementation(() => {});
    try {
      const spy = console.error;
      const other = new Error("something else");
      withoutLibopusLines(() => {
        console.error("libopus -4 OPUS_INVALID_PACKET");
        console.error("another problem", 1);
        console.error(other);
      });
      expect(printed.mock.calls).toEqual([["another problem", 1], [other]]);
      expect(() =>
        withoutLibopusLines(() => {
          throw other;
        }),
      ).toThrow(other);
      expect(console.error).toBe(spy);
    } finally {
      printed.mockRestore();
    }
  });
});
