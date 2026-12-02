// ElevenLabs and AssemblyAI adapters against a local stand-in, plus optional live vendor tests.
import { afterEach, describe, expect, it } from "bun:test";
import { AssemblyAiAsr } from "../src/asr/assemblyai.ts";
import { ElevenLabsAsr } from "../src/asr/elevenlabs.ts";
import { ASR_KEY_VARIABLES } from "../src/asr/engines.ts";
import { createAsrAdapter } from "../src/asr/index.ts";
import { eventually } from "./helpers.ts";
import {
  base,
  brief,
  type Connection,
  chunk,
  cleanupVendors,
  collect,
  expectNoSecrets,
  KEY,
  logged,
  open,
  PAIR,
  SENTINEL,
  until,
  vendor,
} from "./vendors-helpers.ts";

afterEach(cleanupVendors);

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
