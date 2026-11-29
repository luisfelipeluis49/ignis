// The Soniox, Gladia, ElevenLabs and AssemblyAI adapters against a local stand-in. Only the last
// tests reach a vendor, each only with its own key.
import { afterEach, describe, expect, it } from "bun:test";
import { AssemblyAiAsr } from "../src/asr/assemblyai.ts";
import { ElevenLabsAsr } from "../src/asr/elevenlabs.ts";
import { ASR_KEY_VARIABLES } from "../src/asr/engines.ts";
import { GladiaAsr } from "../src/asr/gladia.ts";
import { ASR_ENGINES, createAsrAdapter } from "../src/asr/index.ts";
import type { SocketOptions } from "../src/asr/socket.ts";
import { SonioxAsr } from "../src/asr/soniox.ts";
import type { AsrAdapter, AsrResult, AsrStream } from "../src/asr/types.ts";
import { createLog } from "../src/log.ts";
import { eventually } from "./helpers.ts";

const KEY = "test-key-zqxsecret";
const SENTINEL = "zqxterm";
const TOKEN = "zqxtoken";
const PAIR = "en__pt-BR";

interface Connection {
  url: URL;
  headers: Headers;
  audio: Uint8Array[];
  text: string[];
  closed: boolean;
  send(message: object | string): void;
  drop(): void;
}

interface Request_ {
  method: string;
  path: string;
  key: string | null;
  body: string;
}

/** A WebSocket server, which also answers the two HTTP requests Gladia has. */
function vendor(refuse: () => boolean = () => false) {
  const connections: Connection[] = [];
  const requests: Request_[] = [];
  const deletions: number[] = [];
  const server = Bun.serve<{ connection: Connection }>({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request, bun) {
      const url = new URL(request.url);
      if (refuse()) return new Response(`no ${SENTINEL}`, { status: 401 });
      if (request.headers.get("upgrade") !== "websocket") {
        requests.push({
          method: request.method,
          path: url.pathname,
          key: request.headers.get("x-gladia-key"),
          body: await request.text(),
        });
        if (request.method === "DELETE")
          return new Response(null, { status: deletions.shift() ?? 202 });
        return Response.json(
          { id: `job-${requests.length}`, url: `ws://127.0.0.1:${bun.port}/live?token=${TOKEN}` },
          { status: 201 },
        );
      }
      const connection: Connection = {
        url,
        headers: request.headers,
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
  const nth = async (n: number) => {
    await eventually(() => expect(connections.length).toBeGreaterThan(n));
    return connections[n] as Connection;
  };
  return {
    ws: `ws://127.0.0.1:${server.port}/ws`,
    http: `http://127.0.0.1:${server.port}/v2/live`,
    connections,
    requests,
    deletions,
    nth,
  };
}

const closers: (() => unknown)[] = [];
afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close();
});

function logged() {
  const lines: string[] = [];
  return { log: createLog((line) => lines.push(line)), all: () => lines.join("") };
}

/** Quiet timers are long unless a test is about them. */
function base(url: string, log = logged().log, extra: Partial<SocketOptions> = {}) {
  return {
    apiKey: KEY,
    log,
    url,
    retryDelaysMs: [20, 20],
    finalizeIdleMs: 5000,
    ...extra,
  };
}

async function open(adapter: AsrAdapter, keyterms: string[] = ["Ignis", SENTINEL]) {
  const stream = await adapter.open(PAIR, keyterms);
  closers.push(() => stream.close());
  return stream;
}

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

const until = (count: number, seen: { results: AsrResult[] }) =>
  eventually(() => expect(seen.results.length).toBeGreaterThanOrEqual(count));

const brief = (results: AsrResult[]) => results.map((r) => [r.kind, r.text, r.language]);

/** 20 ms of audio. */
const chunk = () => new Uint8Array(640).fill(1);

function expectNoSecrets(text: string) {
  expect(text).not.toContain(KEY);
  expect(text).not.toContain(SENTINEL);
  expect(text).not.toContain(TOKEN);
}

describe("createAsrAdapter", () => {
  it("builds every engine from its own key alone, and names what is missing", () => {
    expect(ASR_ENGINES).toContain("fake");
    expect(() => createAsrAdapter("fake", {})).not.toThrow();
    for (const [engine, variable] of Object.entries(ASR_KEY_VARIABLES)) {
      const asked: string[] = [];
      const env = new Proxy({ [variable]: KEY } as Record<string, string>, {
        get(target, name: string) {
          asked.push(name);
          return target[name];
        },
      });
      expect(createAsrAdapter(engine, env).open).toBeFunction();
      expect(asked.filter((name) => name.endsWith("_API_KEY"))).toEqual([variable]);
      expect(() => createAsrAdapter(engine, {})).toThrow(`${variable} is not set`);
    }
    expect(() => createAsrAdapter(SENTINEL, {})).toThrow("IGNIS_ASR_ENGINE must be one of");
    for (const [engine, name] of [
      ["elevenlabs", "IGNIS_ELEVENLABS_MODEL"],
      ["elevenlabs", "IGNIS_ELEVENLABS_ZERO_RETENTION"],
      ["assemblyai", "IGNIS_ASSEMBLYAI_MODEL"],
    ] as const) {
      const env = { [ASR_KEY_VARIABLES[engine]]: KEY, [name]: SENTINEL };
      expect(() => createAsrAdapter(engine, env)).toThrow(`${name} must be one of`);
    }
    expect(() =>
      createAsrAdapter("deepgram", {
        DEEPGRAM_API_KEY: KEY,
        IGNIS_ENV: "dev",
        IGNIS_DEEPGRAM_URL: "wss://127.0.0.1:8443/v1/listen",
      }),
    ).not.toThrow();
    expect(() =>
      createAsrAdapter("deepgram", {
        DEEPGRAM_API_KEY: KEY,
        IGNIS_ENV: "prod",
        IGNIS_DEEPGRAM_URL: "wss://127.0.0.1:8443/v1/listen",
      }),
    ).toThrow("allowed in dev only");
    expect(() =>
      createAsrAdapter("deepgram", {
        DEEPGRAM_API_KEY: KEY,
        IGNIS_ENV: "dev",
        IGNIS_DEEPGRAM_URL: "https://not-ws.example.test",
      }),
    ).toThrow("must be ws:// or wss://");
  });
});

describe("soniox adapter", () => {
  const token = (text: string, start: number, extra: object = {}) => ({
    text,
    start_ms: start,
    end_ms: start + 100,
    confidence: 0.9,
    is_final: false,
    language: "en",
    ...extra,
  });

  it("starts with code-switching hints and keyterms, the key in the header only", async () => {
    const server = vendor();
    await open(new SonioxAsr(base(server.ws)));
    const connection = await server.nth(0);
    expect(connection.headers.get("authorization")).toBe(`Bearer ${KEY}`);
    await eventually(() => expect(connection.text).toHaveLength(1));
    expect(connection.text[0]).not.toContain(KEY);
    expect(JSON.parse(connection.text[0] as string)).toEqual({
      model: "stt-rt-v6",
      audio_format: "pcm_s16le",
      sample_rate: 16000,
      num_channels: 1,
      language_hints: ["en", "pt"],
      enable_language_identification: true,
      enable_endpoint_detection: true,
      context: { terms: ["Ignis", SENTINEL] },
    });
    await open(new SonioxAsr({ ...base(server.ws), diarize: true }), []);
    const second = await server.nth(1);
    await eventually(() => expect(second.text).toHaveLength(1));
    const start = JSON.parse(second.text[0] as string);
    expect(start.enable_speaker_diarization).toBe(true);
    expect(start).not.toHaveProperty("context");
  });

  it("merges tokens into words, one final per end marker", async () => {
    const server = vendor();
    const stream = await open(new SonioxAsr(base(server.ws)));
    const seen = collect(stream);
    const connection = await server.nth(0);
    await stream.send(chunk());
    await eventually(() => expect(connection.audio).toEqual([chunk()]));

    connection.send({ tokens: [token("I", 0), token(" ne", 200)] });
    connection.send({
      tokens: [
        token("I", 0, { is_final: true }),
        token(" need", 200, { is_final: true }),
        token(" adi", 400, { language: "pt", speaker: "2" }),
        token("ar", 500, { language: "pt", confidence: 0.4 }),
      ],
    });
    connection.send({
      tokens: [
        token(" adiar", 400, { language: "pt", is_final: true }),
        token(".", 600, { is_final: true }),
        { text: "<end>", is_final: true },
      ],
    });
    await until(3, seen);
    expect(brief(seen.results)).toEqual([
      ["partial", "I ne", "en"],
      ["partial", "I need adiar", "en"],
      ["final", "I need adiar.", "en"],
    ]);
    expect(seen.results[1]?.words[2]).toEqual({
      text: "adiar",
      language: "pt-BR",
      confidence: 0.4,
      startMs: 400,
      endMs: 600,
      speaker: 1,
    });
    expect(seen.results[2]?.words.map((w) => w.language)).toEqual(["en", "en", "pt-BR"]);
    // A marker with nothing before it says nothing.
    connection.send({ tokens: [{ text: "<fin>", is_final: true }] });
    connection.send({ tokens: [token("ok", 700, { language: "de" })] });
    await until(4, seen);
    // An unknown language is left unknown; the sentence takes the last one.
    expect(seen.results[3]?.words[0]).not.toHaveProperty("language");
    expect(seen.results[3]?.language).toBe("en");
  });

  it("finalises when the audio stops, keeping the inserted silence out of the clock", async () => {
    const server = vendor();
    const stream = await open(new SonioxAsr(base(server.ws, undefined, { finalizeIdleMs: 30 })));
    const seen = collect(stream);
    const connection = await server.nth(0);
    await stream.send(chunk());
    await eventually(() => expect(connection.text.at(-1)).toBe('{"type":"finalize"}'));
    await eventually(() => expect(connection.audio.at(-1)).toEqual(new Uint8Array(6400)));
    connection.send({
      tokens: [token("hi", 0, { is_final: true }), { text: "<fin>", is_final: true }],
    });
    await until(1, seen);
    await stream.send(chunk());
    await eventually(() => expect(connection.audio).toHaveLength(3));
    // 220 ms on the vendor's clock is the start of the second chunk of ours.
    connection.send({ tokens: [token("again", 220)] });
    await until(2, seen);
    expect(seen.results[1]?.words[0]?.startMs).toBe(20);
  });

  it("ends the sentence itself when no final answers, and does not repeat it", async () => {
    const server = vendor();
    const stream = await open(
      new SonioxAsr(base(server.ws, undefined, { finalizeIdleMs: 20, abandonMs: 40 })),
    );
    const seen = collect(stream);
    const connection = await server.nth(0);
    for (let i = 0; i < 10; i++) await stream.send(chunk());
    connection.send({ tokens: [token("unanswered", 0)] });
    await until(2, seen);
    expect(seen.results[1]).toMatchObject({
      kind: "final",
      text: "unanswered",
      abandoned: true,
    });
    connection.send({
      tokens: [token("unanswered", 0, { is_final: true }), { text: "<fin>", is_final: true }],
    });
    await Bun.sleep(60);
    expect(seen.results).toHaveLength(2);
  });

  it("keeps a quiet stream alive and ends it with an empty frame", async () => {
    const server = vendor();
    const stream = await open(new SonioxAsr(base(server.ws, undefined, { keepAliveMs: 40 })));
    const seen = collect(stream);
    const connection = await server.nth(0);
    await eventually(() => expect(connection.text).toContain('{"type":"keepalive"}'));
    await stream.close();
    await eventually(() => expect(connection.text.at(-1)).toBe(""));
    await eventually(() => expect(connection.closed).toBe(true));
    await stream.send(chunk());
    await Bun.sleep(30);
    expect(connection.audio).toHaveLength(0);
    expect(seen).toMatchObject({ ended: true, results: [] });
    expect(seen.error).toBeUndefined();
    expect(server.connections).toHaveLength(1);
  });

  it("fails on a refused key and logs codes only", async () => {
    const server = vendor();
    const logs = logged();
    const stream = await open(new SonioxAsr(base(server.ws, logs.log)));
    const seen = collect(stream);
    const connection = await server.nth(0);
    connection.send(`{"tokens": "${SENTINEL}`);
    connection.send({ error_code: 503, error_message: `${SENTINEL} ${KEY}` });
    connection.send({ error_code: 401, error_message: `${SENTINEL} ${KEY}` });
    await eventually(() => expect(seen.ended).toBe(true));
    expect(seen.error).toMatchObject({ code: "recogniser_refused" });
    expect(logs.all()).toContain("bad_message");
    expect(logs.all()).toContain('"status":401');
    expectNoSecrets(logs.all());
  });

  it("reconnects, ending the sentence and keeping the audio's clock", async () => {
    const server = vendor();
    const stream = await open(new SonioxAsr(base(server.ws)));
    const seen = collect(stream);
    const first = await server.nth(0);
    for (let i = 0; i < 50; i++) await stream.send(chunk()); // 1 s
    first.send({ tokens: [token("before", 0)] });
    await until(1, seen);
    first.drop();
    await until(2, seen);
    expect(seen.results[1]).toMatchObject({ kind: "final", text: "before" });
    const second = await server.nth(1);
    await stream.send(chunk());
    await eventually(() => expect(second.audio.length).toBeGreaterThan(0));
    second.send({ tokens: [token("after", 0)] });
    await until(3, seen);
    expect(seen.results[2]?.words[0]?.startMs).toBe(1000);
  });

  it("refuses to open without a connection, and gives up when reconnecting fails", async () => {
    let down = true;
    const server = vendor(() => down);
    await expect(open(new SonioxAsr(base(server.ws)))).rejects.toMatchObject({
      code: "connect_failed",
    });
    down = false;
    const stream = await open(new SonioxAsr(base(server.ws)));
    const seen = collect(stream);
    down = true;
    (await server.nth(0)).drop();
    await Bun.sleep(20);
    await stream.send(chunk());
    await eventually(() => expect(seen.ended).toBe(true));
    expect(seen.error).toMatchObject({ code: "reconnect_failed" });
  });
});

describe("gladia adapter", () => {
  const adapter = (url: string, extra: Partial<SocketOptions> = {}, log = logged().log) =>
    new GladiaAsr({ ...base(url, log, extra), deleteDelaysMs: [10, 10] });

  const transcript = (text: string, isFinal: boolean, language = "pt") => ({
    type: "transcript",
    data: {
      id: "00-1",
      is_final: isFinal,
      utterance: {
        text: ` ${text}`,
        language,
        words: text.split(" ").map((word, i) => ({
          word: ` ${word}`,
          start: i * 0.1,
          end: i * 0.1 + 0.1,
          confidence: 0.8,
        })),
      },
    },
  });

  it("initiates a code-switching session with keyterms, then deletes it", async () => {
    const server = vendor();
    // Not yet deletable the first time.
    server.deletions.push(403);
    const stream = await open(adapter(server.http));
    const connection = await server.nth(0);
    expect(server.requests[0]).toMatchObject({ method: "POST", path: "/v2/live", key: KEY });
    const body = JSON.parse(server.requests[0]?.body as string);
    expect(body).toMatchObject({
      model: "solaria-1",
      encoding: "wav/pcm",
      sample_rate: 16000,
      language_config: { languages: ["en", "pt"], code_switching: true },
      realtime_processing: {
        custom_vocabulary: true,
        custom_vocabulary_config: { vocabulary: ["Ignis", SENTINEL] },
      },
      messages_config: { receive_partial_transcripts: true },
    });
    expect(server.requests[0]?.body).not.toContain(KEY);
    expect(connection.url.searchParams.get("token")).toBe(TOKEN);
    expect(connection.headers.get("x-gladia-key")).toBeNull();

    await stream.close();
    await eventually(() => expect(connection.text).toEqual(['{"type":"stop_recording"}']));
    await eventually(() => expect(server.requests).toHaveLength(3));
    expect(server.requests.slice(1)).toMatchObject([
      { method: "DELETE", path: "/v2/live/job-1", key: KEY },
      { method: "DELETE", path: "/v2/live/job-1", key: KEY },
    ]);

    await open(adapter(server.http), []);
    const post = server.requests.findLast((r) => r.method === "POST");
    expect(JSON.parse(post?.body as string)).not.toHaveProperty("realtime_processing");
  });

  it("maps partials and finals, leaving word language unknown unless given", async () => {
    const server = vendor();
    const stream = await open(adapter(server.http));
    const seen = collect(stream);
    const connection = await server.nth(0);
    await stream.send(chunk());
    await eventually(() => expect(connection.audio).toEqual([chunk()]));
    connection.send(transcript("eu preciso", false));
    connection.send(transcript("Eu preciso reschedule.", true));
    await until(2, seen);
    expect(brief(seen.results)).toEqual([
      ["partial", "eu preciso", "pt-BR"],
      ["final", "Eu preciso reschedule.", "pt-BR"],
    ]);
    expect(seen.results[1]?.words[2]).toEqual({
      text: "reschedule.",
      confidence: 0.8,
      startMs: 200,
      endMs: 300,
    });
  });

  it("sends silence to end an utterance when the audio stops", async () => {
    const server = vendor();
    const stream = await open(adapter(server.http, { finalizeIdleMs: 30 }));
    const connection = await server.nth(0);
    await stream.send(chunk());
    await eventually(() => expect(connection.audio).toEqual([chunk(), new Uint8Array(19200)]));
  });

  it("logs codes only, and says when a session could not be deleted", async () => {
    const server = vendor();
    server.deletions.push(500, 500);
    const logs = logged();
    const stream = await open(adapter(server.http, {}, logs.log));
    const connection = await server.nth(0);
    connection.send({ type: "error", error: { status_code: 429, message: `${SENTINEL} ${KEY}` } });
    connection.send({ type: "transcript", data: SENTINEL });
    await eventually(() => expect(logs.all()).toContain('"status":429'));
    await stream.close();
    await eventually(() => expect(logs.all()).toContain("delete_failed"));
    expectNoSecrets(logs.all());
  });

  it("fails to open when the session is refused", async () => {
    const server = vendor(() => true);
    const logs = logged();
    await expect(open(adapter(server.http, {}, logs.log))).rejects.toMatchObject({
      code: "connect_failed",
    });
    expect(logs.all()).toContain('"status":401');
    expectNoSecrets(logs.all());
  });
});

describe("elevenlabs adapter", () => {
  const sent = (connection: Connection) => connection.text.map((text) => JSON.parse(text));

  it("asks for what it needs, and for code switching only where the model has it", async () => {
    const server = vendor();
    await open(new ElevenLabsAsr(base(server.ws)));
    const { url, headers } = await server.nth(0);
    expect(headers.get("xi-api-key")).toBe(KEY);
    expect(url.href).not.toContain(KEY);
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      model_id: "scribe_v2_realtime",
      audio_format: "pcm_16000",
      include_timestamps: "true",
      include_language_detection: "true",
      commit_strategy: "manual",
    });
    expect(url.searchParams.getAll("keyterms")).toEqual(["Ignis", SENTINEL]);
    for (const absent of ["language_code", "multilang_mode", "enable_logging"])
      expect(url.searchParams.has(absent)).toBe(false);

    const live = { ...base(server.ws), model: "scribe_v3_live", zeroRetention: true } as const;
    const many = Array.from({ length: 60 }, (_, i) => `term${i}`);
    await open(new ElevenLabsAsr(live), many);
    const query = (await server.nth(1)).url.searchParams;
    expect(query.has("vad_silence_threshold_secs")).toBe(false);
    expect(query.get("multilang_mode")).toBe("true");
    expect(query.get("enable_logging")).toBe("false");
    expect(query.get("commit_strategy")).toBe("manual");
    expect(query.getAll("keyterms")).toHaveLength(50);
    expect(query.has("language_code")).toBe(false);

    await open(new ElevenLabsAsr({ ...live, commitStrategy: "turn_prediction" }), ["Ignis"]);
    expect((await server.nth(2)).url.searchParams.get("commit_strategy")).toBe("turn_prediction");
  });

  it("sends audio as JSON and takes the final from the timestamped message only", async () => {
    const server = vendor();
    const stream = await open(new ElevenLabsAsr(base(server.ws)));
    const seen = collect(stream);
    const connection = await server.nth(0);
    await stream.send(chunk());
    await eventually(() => expect(connection.text).toHaveLength(1));
    expect(sent(connection)[0]).toEqual({
      message_type: "input_audio_chunk",
      audio_base_64: Buffer.from(chunk()).toString("base64"),
      commit: false,
      sample_rate: 16000,
    });
    connection.send({ message_type: "session_started" });
    connection.send({ message_type: "partial_transcript", text: "I need", language_code: null });
    connection.send({ message_type: "committed_transcript", text: "I need adiar." });
    connection.send({
      message_type: "committed_transcript_with_timestamps",
      text: "I need adiar.",
      language_code: "por",
      words: [
        { text: "I", start: 0, end: 0.1, type: "word", logprob: 0 },
        { text: " ", start: 0.1, end: 0.2, type: "spacing" },
        { text: "adiar.", start: 0.2, end: 0.3, type: "word", logprob: Math.log(0.5) },
      ],
    });
    await until(2, seen);
    await Bun.sleep(30);
    expect(brief(seen.results)).toEqual([
      ["partial", "I need", "en"],
      ["final", "I need adiar.", "pt-BR"],
    ]);
    expect(seen.results[0]?.words).toEqual([]);
    expect(seen.results[1]?.words).toEqual([
      { text: "I", confidence: 1, startMs: 0, endMs: 100 },
      { text: "adiar.", confidence: 0.5, startMs: 200, endMs: 300 },
    ]);
  });

  it("commits when the audio stops, and ignores a commit too late to use", async () => {
    const server = vendor();
    const stream = await open(
      new ElevenLabsAsr(base(server.ws, undefined, { finalizeIdleMs: 20, abandonMs: 40 })),
    );
    const seen = collect(stream);
    const connection = await server.nth(0);
    await stream.send(chunk());
    await eventually(() => expect(connection.text).toHaveLength(2));
    expect(sent(connection)[1]).toMatchObject({ commit: true, sample_rate: 16000 });
    connection.send({ message_type: "partial_transcript", text: "slow" });
    await until(2, seen);
    expect(seen.results[1]).toMatchObject({ kind: "final", text: "slow" });
    const late = { message_type: "committed_transcript_with_timestamps", text: "slow", words: [] };
    connection.send(late);
    await Bun.sleep(40);
    expect(seen.results).toHaveLength(2);
    // After new audio a commit is a sentence again.
    await stream.send(chunk());
    await eventually(() => expect(connection.text.length).toBeGreaterThan(2));
    connection.send({ ...late, text: "next" });
    await until(3, seen);
    expect(seen.results[2]).toMatchObject({ kind: "final", text: "next" });
  });

  it("closes, fails on a refusal and logs codes only", async () => {
    const server = vendor();
    const logs = logged();
    const stream = await open(new ElevenLabsAsr(base(server.ws, logs.log)));
    const seen = collect(stream);
    const connection = await server.nth(0);
    connection.send({ message_type: "commit_throttled", error: `${SENTINEL} ${KEY}` });
    connection.send({ message_type: "auth_error", error: `${SENTINEL} ${KEY}` });
    await eventually(() => expect(seen.ended).toBe(true));
    expect(seen.error).toMatchObject({ code: "recogniser_refused" });
    await eventually(() => expect(connection.closed).toBe(true));
    expect(logs.all()).toContain("commit_throttled");
    expect(logs.all()).toContain("auth_error");
    expectNoSecrets(logs.all());

    const quiet = await open(new ElevenLabsAsr(base(server.ws)));
    const done = collect(quiet);
    await quiet.close();
    await eventually(async () => expect((await server.nth(1)).closed).toBe(true));
    await eventually(() => expect(done.ended).toBe(true));
    expect(done.error).toBeUndefined();
  });
});

describe("assemblyai adapter", () => {
  const word = (text: string, start: number, extra: object = {}) => ({
    text,
    start,
    end: start + 100,
    confidence: 0.9,
    word_is_final: true,
    ...extra,
  });
  const turn = (order: number, words: object[], extra: object = {}) => ({
    type: "Turn",
    turn_order: order,
    end_of_turn: false,
    turn_is_formatted: false,
    transcript: "",
    words,
    ...extra,
  });
  const ending = (transcript: string, language = "en") => ({
    end_of_turn: true,
    turn_is_formatted: true,
    transcript,
    language_code: language,
  });

  it("steers to the pair with keyterms, the key in the header only", async () => {
    const server = vendor();
    const long = "x".repeat(51);
    await open(new AssemblyAiAsr(base(server.ws)), ["Ignis", SENTINEL, long]);
    const { url, headers } = await server.nth(0);
    expect(headers.get("authorization")).toBe(KEY);
    expect(url.href).not.toContain(KEY);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      speech_model: "universal-3-6-pro",
      encoding: "pcm_s16le",
      sample_rate: "16000",
      language_codes: '["en","pt"]',
      language_detection: "true",
      keyterms_prompt: JSON.stringify(["Ignis", SENTINEL]),
    });
    await open(new AssemblyAiAsr({ ...base(server.ws), diarize: true }), []);
    const query = (await server.nth(1)).url.searchParams;
    expect(query.get("speaker_labels")).toBe("true");
    expect(query.has("keyterms_prompt")).toBe(false);
  });

  it("sends chunks of 50 ms or more, and forces the end when the audio stops", async () => {
    const server = vendor();
    const stream = await open(
      new AssemblyAiAsr(base(server.ws, undefined, { finalizeIdleMs: 40 })),
    );
    const connection = await server.nth(0);
    for (let i = 0; i < 4; i++) await stream.send(chunk());
    await eventually(() => expect(connection.text).toEqual(['{"type":"ForceEndpoint"}']));
    // 60 ms, then the 20 ms left over made up to 50.
    expect(connection.audio.map((a) => a.byteLength)).toEqual([1920, 1600]);
  });

  it("maps turns to partials and one final each, with speakers", async () => {
    const server = vendor();
    const stream = await open(new AssemblyAiAsr(base(server.ws)));
    const seen = collect(stream);
    const connection = await server.nth(0);
    connection.send({ type: "Begin", configuration: { model: "universal-3-6-pro" } });
    connection.send(turn(0, [word("I", 0, { word_is_final: false })]));
    const words = [word("I", 0, { speaker: "B" }), word("adiar.", 200, { speaker: "UNKNOWN" })];
    connection.send(turn(0, words, ending("I adiar.")));
    connection.send(turn(0, words, ending("I adiar.")));
    // A forced end with nothing said.
    connection.send(turn(1, [], ending("")));
    connection.send(turn(1, [word("Sim.", 400)], ending("Sim.", "pt")));
    await until(3, seen);
    await Bun.sleep(30);
    expect(brief(seen.results)).toEqual([
      ["partial", "I", "en"],
      ["final", "I adiar.", "en"],
      ["final", "Sim.", "pt-BR"],
    ]);
    expect(seen.results[1]?.words).toEqual([
      { text: "I", confidence: 0.9, startMs: 0, endMs: 100, speaker: 1 },
      { text: "adiar.", confidence: 0.9, startMs: 200, endMs: 300 },
    ]);
  });

  it("takes an unformatted end of turn as the final, and only once", async () => {
    const server = vendor();
    // Far too long to be what ends the sentence here.
    const stream = await open(new AssemblyAiAsr(base(server.ws, undefined, { abandonMs: 60_000 })));
    const seen = collect(stream);
    const connection = await server.nth(0);
    const words = [word("so", 0), word("adiar", 200)];
    connection.send(turn(0, words));
    connection.send(turn(0, words, { ...ending("so adiar"), turn_is_formatted: false }));
    connection.send(turn(0, words, ending("So, adiar.")));
    await until(2, seen);
    await Bun.sleep(30);
    expect(seen.results.map((r) => [r.kind, r.text, r.abandoned])).toEqual([
      ["partial", "so adiar", undefined],
      ["final", "so adiar", undefined],
    ]);
  });

  it("terminates on close and logs codes only", async () => {
    const server = vendor();
    const logs = logged();
    const stream = await open(new AssemblyAiAsr(base(server.ws, logs.log)));
    const seen = collect(stream);
    const connection = await server.nth(0);
    connection.send({ type: "Begin", configuration: { model: SENTINEL } });
    connection.send({ type: "Error", error_code: 3006, error: `${SENTINEL} ${KEY}` });
    connection.send(`{"type": "Turn", "${SENTINEL}`);
    await eventually(() => expect(logs.all()).toContain("bad_message"));
    expect(logs.all()).toContain("model_mismatch");
    expect(logs.all()).toContain('"status":3006');
    expectNoSecrets(logs.all());
    await stream.close();
    await eventually(() => expect(connection.text).toEqual(['{"type":"Terminate"}']));
    await eventually(() => expect(connection.closed).toBe(true));
    expect(seen.error).toBeUndefined();
  });
});

// These cost money: each runs only with its key in the environment, and sends about a second of
// silence, to see that the vendor accepts our parameters.
describe("vendors live", () => {
  for (const engine of ["soniox", "gladia", "elevenlabs", "assemblyai"] as const) {
    it.skipIf(!process.env[ASR_KEY_VARIABLES[engine]])(
      `${engine} accepts our parameters`,
      async () => {
        const logs = logged();
        const asr = createAsrAdapter(engine, process.env, { log: logs.log });
        const stream = await asr.open(PAIR, ["Ignis"]);
        const seen = collect(stream);
        for (let i = 0; i < 50; i++) {
          await stream.send(new Uint8Array(640));
          await Bun.sleep(20);
        }
        await Bun.sleep(3000);
        await stream.close();
        // Gladia's session is deleted after the close.
        if (engine === "gladia") await Bun.sleep(8000);
        expect(seen.error).toBeUndefined();
        for (const event of ["asr_error", "asr_disconnected"])
          expect(logs.all()).not.toContain(event);
      },
      30_000,
    );
  }
});
