// ASR factory, Soniox, and Gladia adapters against a local stand-in.
import { afterEach, describe, expect, it } from "bun:test";
import { ASR_KEY_VARIABLES } from "../src/asr/engines.ts";
import { GladiaAsr } from "../src/asr/gladia.ts";
import { ASR_ENGINES, createAsrAdapter } from "../src/asr/index.ts";
import type { SocketOptions } from "../src/asr/socket.ts";
import { SonioxAsr } from "../src/asr/soniox.ts";
import { eventually } from "./helpers.ts";
import {
  base,
  brief,
  chunk,
  cleanupVendors,
  collect,
  expectNoSecrets,
  KEY,
  logged,
  open,
  SENTINEL,
  TOKEN,
  until,
  vendor,
} from "./vendors-helpers.ts";

afterEach(cleanupVendors);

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
