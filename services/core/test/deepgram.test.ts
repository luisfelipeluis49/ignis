// The Deepgram adapter against a local stand-in. Only the last test reaches Deepgram, and only
// with a key.
import { afterEach, describe, expect, it } from "bun:test";
import { DeepgramAsr, type DeepgramOptions } from "../src/asr/deepgram.ts";
import type { AsrResult, AsrStream } from "../src/asr/types.ts";
import { createLog } from "../src/log.ts";
import { eventually } from "./helpers.ts";

const KEY = "test-key-zqxsecret";
const SENTINEL = "zqxterm";

interface Connection {
  url: URL;
  authorization: string | null;
  audio: Uint8Array[];
  text: string[];
  closed: boolean;
  send(message: object | string): void;
  drop(): void;
}

function fakeDeepgram(refuse: (url: URL) => boolean = () => false) {
  const connections: Connection[] = [];
  const server = Bun.serve<{ connection: Connection }>({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request, bun) {
      const url = new URL(request.url);
      if (refuse(url)) return new Response("no", { status: 400 });
      const connection: Connection = {
        url,
        authorization: request.headers.get("authorization"),
        audio: [],
        text: [],
        closed: false,
        send: () => {},
        drop: () => {},
      };
      return bun.upgrade(request, { data: { connection } }) ? undefined : new Response("no");
    },
    websocket: {
      open(socket) {
        const { connection } = socket.data;
        connection.send = (message) =>
          void socket.send(typeof message === "string" ? message : JSON.stringify(message));
        connection.drop = () => socket.terminate();
        connections.push(connection);
      },
      message(socket, data) {
        const { connection } = socket.data;
        if (typeof data === "string") connection.text.push(data);
        else connection.audio.push(new Uint8Array(data));
      },
      close(socket) {
        socket.data.connection.closed = true;
      },
    },
  });
  closers.push(() => server.stop(true));
  return { url: `ws://127.0.0.1:${server.port}/v1/listen`, connections };
}

const closers: (() => unknown)[] = [];
afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close();
});

const logs: string[] = [];

async function open(url: string, options: Partial<DeepgramOptions> = {}) {
  const log = createLog((line) => logs.push(line));
  const asr = new DeepgramAsr({ apiKey: KEY, log, url, retryDelaysMs: [20, 20], ...options });
  const stream = await asr.open("en__pt-BR", ["Ignis", SENTINEL]);
  closers.push(() => stream.close());
  return stream;
}

/** Collects results as they come; `error` is what ended them, if anything did. */
function collect(stream: AsrStream) {
  const seen: { results: AsrResult[]; ended: boolean; error?: unknown } = {
    results: [],
    ended: false,
  };
  void (async () => {
    try {
      for await (const result of stream.results()) seen.results.push(result);
    } catch (error) {
      seen.error = error;
    }
    seen.ended = true;
  })();
  return seen;
}

const word = (text: string, start: number, extra: object = {}) => ({
  word: text.toLowerCase(),
  punctuated_word: text,
  start,
  end: start + 0.3,
  confidence: 0.9,
  language: "en",
  ...extra,
});

const results = (words: object[], flags: object = {}) => ({
  type: "Results",
  is_final: false,
  speech_final: false,
  channel: { alternatives: [{ transcript: "x", languages: ["en"], words }] },
  ...flags,
});

const nth = async (connections: Connection[], n: number) => {
  await eventually(() => expect(connections.length).toBeGreaterThan(n));
  return connections[n] as Connection;
};

const chunk = () => new Uint8Array(640).fill(1);

describe("deepgram adapter", () => {
  it("asks for what it needs, with the key in the header only", async () => {
    const server = fakeDeepgram();
    await open(server.url);
    const { url, authorization } = await nth(server.connections, 0);
    expect(authorization).toBe(`Token ${KEY}`);
    expect(url.href).not.toContain(KEY);
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      model: "nova-3",
      language: "multi",
      encoding: "linear16",
      sample_rate: "16000",
      channels: "1",
      interim_results: "true",
      endpointing: "100",
      utterance_end_ms: "1000",
      mip_opt_out: "true",
      redact_usage: "true",
    });
    expect(url.searchParams.getAll("keyterm")).toEqual(["Ignis", SENTINEL]);
    expect(url.searchParams.has("diarize")).toBe(false);
    await open(server.url, { diarize: true });
    expect((await nth(server.connections, 1)).url.searchParams.get("diarize")).toBe("true");
  });

  it("turns results into partials and one final, with contract languages and speakers", async () => {
    const server = fakeDeepgram();
    const stream = await open(server.url);
    const seen = collect(stream);
    await stream.send(chunk());
    const connection = await nth(server.connections, 0);
    await eventually(() => expect(connection.audio).toEqual([chunk()]));

    connection.send({ type: "Metadata" });
    connection.send(results([word("I", 0)]));
    connection.send(results([word("I", 0), word("need", 0.4)], { is_final: true }));
    connection.send(results([word("adiar", 0.8, { language: "pt", speaker: 1 })]));
    connection.send(
      results([word("adiar.", 0.8, { language: "pt" })], { is_final: true, speech_final: true }),
    );
    await eventually(() => expect(seen.results).toHaveLength(4));
    expect(seen.results.map((r) => [r.kind, r.text])).toEqual([
      ["partial", "I"],
      ["partial", "I need"],
      ["partial", "I need adiar"],
      ["final", "I need adiar."],
    ]);
    expect(seen.results[3]?.language).toBe("en");
    expect(seen.results[3]?.words.map((w) => w.language)).toEqual(["en", "en", "pt-BR"]);
    expect(seen.results[2]?.words[2]).toMatchObject({ speaker: 1, startMs: 800 });
    // An empty result says nothing.
    connection.send(results([], { is_final: true, speech_final: true }));

    // UtteranceEnd ends a sentence that no endpoint ended; -1 is ignored.
    connection.send(results([word("so", 2, { language: "es" })], { is_final: true }));
    connection.send({ type: "UtteranceEnd", last_word_end: -1 });
    connection.send({ type: "UtteranceEnd", last_word_end: 2.3 });
    await eventually(() => expect(seen.results).toHaveLength(6));
    expect(seen.results.slice(4).map((r) => [r.kind, r.text, r.language])).toEqual([
      ["partial", "so", "es-419"],
      ["final", "so", "es-419"],
    ]);

    // A final chunk with sentence-ending punctuation splits cleanly even when speech_final is false,
    // while abbreviations and mid-sentence chunks wait for speech_final.
    connection.send(
      results([word("At", 3), word("the", 3.2), word("office.", 3.5)], { is_final: true }),
    );
    connection.send(results([word("Dr.", 4)], { is_final: true }));
    connection.send(
      results([word("Smith", 4.3), word("called.", 4.6)], { is_final: true, speech_final: true }),
    );
    await eventually(() => expect(seen.results).toHaveLength(9));
    expect(seen.results.slice(6).map((r) => [r.kind, r.text])).toEqual([
      ["final", "At the office."],
      ["partial", "Dr."],
      ["final", "Dr. Smith called."],
    ]);
  });

  it("sends KeepAlive while no audio goes, and CloseStream on close", async () => {
    const server = fakeDeepgram();
    const stream = await open(server.url, { keepAliveMs: 40 });
    const seen = collect(stream);
    const connection = await nth(server.connections, 0);
    await eventually(() => expect(connection.text.length).toBeGreaterThan(1));
    expect(new Set(connection.text)).toEqual(new Set(['{"type":"KeepAlive"}']));
    await stream.close();
    await eventually(() => expect(connection.text.at(-1)).toBe('{"type":"CloseStream"}'));
    await eventually(() => expect(connection.closed).toBe(true));
    await stream.send(chunk());
    await Bun.sleep(40);
    expect(connection.audio).toHaveLength(0);
    expect(seen.ended).toBe(true);
    expect(seen.error).toBeUndefined();
    expect(server.connections).toHaveLength(1);
  });

  it("finalises when the audio stops, and closes the sentence if no answer says so", async () => {
    const server = fakeDeepgram();
    const stream = await open(server.url, { finalizeIdleMs: 30 });
    const seen = collect(stream);
    const connection = await nth(server.connections, 0);
    await stream.send(chunk());
    connection.send(results([word("hello", 0)], { is_final: true }));
    await eventually(() => expect(connection.text).toEqual(['{"type":"Finalize"}']));
    await eventually(() => expect(seen.results.at(-1)?.kind).toBe("final"));
    expect(seen.results.at(-1)?.abandoned).toBe(true);

    // An answer marked from_finalize closes it at once.
    await stream.send(chunk());
    connection.send(results([word("again", 1)], { is_final: true, from_finalize: true }));
    await eventually(() => expect(seen.results).toHaveLength(3));
    expect(seen.results.at(-1)).toMatchObject({ kind: "final", text: "again" });
    expect(seen.results.at(-1)?.abandoned).toBeUndefined();
  });

  it("waits as long as told for the final before abandoning the sentence", async () => {
    const server = fakeDeepgram();
    const stream = await open(server.url, { finalizeIdleMs: 20, abandonMs: 60_000 });
    const seen = collect(stream);
    const connection = await nth(server.connections, 0);
    await stream.send(chunk());
    connection.send(results([word("hello", 0)]));
    await eventually(() => expect(connection.text).toEqual(['{"type":"Finalize"}']));
    await Bun.sleep(80);
    expect(seen.results.map((r) => r.kind)).toEqual(["partial"]);
  });

  it("reconnects, closing the sentence and keeping the audio's clock", async () => {
    const server = fakeDeepgram();
    const stream = await open(server.url);
    const seen = collect(stream);
    const first = await nth(server.connections, 0);
    for (let i = 0; i < 50; i++) await stream.send(chunk()); // 1 s
    first.send(results([word("before", 0)], { is_final: true }));
    await eventually(() => expect(seen.results).toHaveLength(1));
    first.drop();
    await eventually(() => expect(seen.results.at(-1)?.kind).toBe("final"));
    await stream.send(chunk());
    const second = await nth(server.connections, 1);
    await stream.send(chunk());
    await eventually(() => expect(second.audio.length).toBe(2));
    second.send(results([word("after", 0)], { is_final: true, speech_final: true }));
    await eventually(() => expect(seen.results.at(-1)?.text).toBe("after"));
    expect(seen.results.at(-1)?.words[0]?.startMs).toBe(1000);
  });

  it("ends a sentence that was only ever partial, on a drop and on silence", async () => {
    const server = fakeDeepgram();
    const stream = await open(server.url, { finalizeIdleMs: 30 });
    const seen = collect(stream);
    const first = await nth(server.connections, 0);
    first.send(results([word("dropped", 0)]));
    await eventually(() => expect(seen.results).toHaveLength(1));
    first.drop();
    await eventually(() => expect(seen.results).toHaveLength(2));
    expect(seen.results[1]).toMatchObject({ kind: "final", text: "dropped" });

    await stream.send(chunk());
    const second = await nth(server.connections, 1);
    await eventually(() => expect(second.audio).toHaveLength(1));
    second.send(results([word("unanswered", 0)]));
    await eventually(() => expect(seen.results).toHaveLength(4));
    expect(seen.results[3]).toMatchObject({ kind: "final", text: "unanswered" });
  });

  it("waits for speech to reconnect when dropped while quiet", async () => {
    const server = fakeDeepgram();
    const stream = await open(server.url, { keepAliveMs: 40 });
    (await nth(server.connections, 0)).drop();
    await Bun.sleep(100);
    expect(server.connections).toHaveLength(1);
    await stream.send(chunk());
    const second = await nth(server.connections, 1);
    await eventually(() => expect(second.audio).toHaveLength(1));
  });

  it("fails the stream when reconnecting does not work", async () => {
    let down = false;
    const server = fakeDeepgram(() => down);
    const stream = await open(server.url);
    const seen = collect(stream);
    down = true;
    (await nth(server.connections, 0)).drop();
    await Bun.sleep(20);
    await stream.send(chunk());
    await eventually(() => expect(seen.ended).toBe(true));
    expect(seen.error).toMatchObject({ code: "reconnect_failed" });
  });

  it("refuses to open without a connection, and does without diarisation if only that fails", async () => {
    const down = fakeDeepgram(() => true);
    await expect(open(down.url)).rejects.toMatchObject({ code: "connect_failed" });
    const picky = fakeDeepgram((url) => url.searchParams.has("diarize"));
    await open(picky.url, { diarize: true });
    expect((await nth(picky.connections, 0)).url.searchParams.has("diarize")).toBe(false);
  });

  it("logs codes only, whatever Deepgram sends", async () => {
    logs.length = 0;
    const server = fakeDeepgram();
    const stream = await open(server.url);
    const seen = collect(stream);
    const connection = await nth(server.connections, 0);
    connection.send({ type: "Error", description: SENTINEL, message: SENTINEL });
    connection.send(`{"type": "Results", "${SENTINEL}`);
    connection.send({ type: "Results", is_final: true, channel: { alternatives: SENTINEL } });
    connection.send(results([word(SENTINEL, 0)], { is_final: true, speech_final: true }));
    await eventually(() => expect(seen.results).toHaveLength(1));
    connection.drop();
    await eventually(() => expect(logs.join("")).toContain("asr_disconnected"));
    expect(logs.join("")).toContain("recogniser_error");
    expect(logs.join("")).toContain("bad_message");
    expect(logs.join("")).not.toContain(SENTINEL);
    expect(logs.join("")).not.toContain(KEY);
  });
});

// Costs money: only with a key in the environment. It sends one second of silence.
describe("deepgram live", () => {
  const key = process.env.DEEPGRAM_API_KEY;
  it.skipIf(!key)(
    "accepts our parameters, with diarisation, and keeps a quiet stream",
    async () => {
      const lines: string[] = [];
      const asr = new DeepgramAsr({
        apiKey: key as string,
        log: createLog((line) => lines.push(line)),
        diarize: true,
      });
      const stream = await asr.open("en__pt-BR", ["Ignis"]);
      const seen = collect(stream);
      for (let i = 0; i < 50; i++) {
        await stream.send(new Uint8Array(640));
        await Bun.sleep(20);
      }
      await Bun.sleep(12_000);
      await stream.close();
      expect(seen.error).toBeUndefined();
      expect(lines.join("")).not.toContain("asr_diarize_off");
      expect(lines.join("")).not.toContain("asr_disconnected");
    },
    30_000,
  );
});
