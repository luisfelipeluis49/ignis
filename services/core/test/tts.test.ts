// Speech synthesis against local stand-ins. Only the last tests reach a vendor, each only with
// its own key and voice.

import { afterEach, describe, expect, it } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Language } from "@ignis/contracts";
import { OpusDecoder } from "opus-decoder";
import { run } from "../../../bench/tts/harness.ts";
import { loadTtsConfig } from "../src/config.ts";
import { createLog } from "../src/log.ts";
import { AskedWordAudio, askedWordText, commonWords } from "../src/tts/cache.ts";
import { CARTESIA_MODEL, CartesiaTts } from "../src/tts/cartesia.ts";
import { ElevenLabsTts } from "../src/tts/elevenlabs.ts";
import { FakeTts } from "../src/tts/fake.ts";
import { createTts } from "../src/tts/index.ts";
import { FRAME_BYTES, OpusFramer } from "../src/tts/opus.ts";
import type { TtsPort } from "../src/tts/types.ts";

const KEY = "test-key-zqxsecret";
const TEXT = "zqxtext umbrella";
const VOICE = "voice-zqx";
const never = new AbortController().signal;

const lines: string[] = [];
const log = createLog((line) => void lines.push(line));
const servers: { stop(force?: boolean): void }[] = [];
const folders: string[] = [];
afterEach(() => {
  lines.length = 0;
  for (const server of servers.splice(0)) server.stop(true);
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

/** A loud 440 Hz tone as PCM bytes. */
function tone(samples: number): Uint8Array {
  const pcm = new Int16Array(samples);
  for (let i = 0; i < samples; i++) pcm[i] = 8000 * Math.sin((2 * Math.PI * 440 * i) / 16000);
  return new Uint8Array(pcm.buffer);
}

function vendor(answer: (signal: AbortSignal) => Response) {
  const seen: { url: URL; headers: Headers; body: Record<string, unknown> }[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const body = (await request.json()) as Record<string, unknown>;
      seen.push({ url: new URL(request.url), headers: request.headers, body });
      return answer(request.signal);
    },
  });
  servers.push(server);
  return { url: `http://127.0.0.1:${server.port}`, seen };
}

/** The bytes in pieces that cut frames and samples apart. */
function chunked(bytes: Uint8Array, size: number, end = true): Response {
  let offset = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset < bytes.length) {
        controller.enqueue(bytes.slice(offset, offset + size));
        offset += size;
      } else if (end) controller.close();
      // Otherwise the answer stalls here.
      else return new Promise<void>(() => {});
    },
  });
  return new Response(body, { headers: { "Content-Type": "application/octet-stream" } });
}

async function collect(frames: AsyncIterable<Uint8Array>): Promise<Uint8Array[]> {
  const all: Uint8Array[] = [];
  for await (const frame of frames) all.push(frame);
  return all;
}

/** Fails unless every packet is 20 ms of 16 kHz Opus, and the whole is not silence. */
async function expectSpeech(frames: Uint8Array[]) {
  const decoder = new OpusDecoder({ sampleRate: 16000, channels: 1 });
  await decoder.ready;
  let peak = 0;
  for (const frame of frames) {
    const { samplesDecoded, channelData, errors } = decoder.decodeFrame(frame);
    expect(errors).toEqual([]);
    expect(samplesDecoded).toBe(320);
    for (const sample of channelData[0] ?? []) peak = Math.max(peak, Math.abs(sample));
  }
  decoder.free();
  expect(peak).toBeGreaterThan(0.1);
}

describe("Opus framing", () => {
  it("keeps what is left over between chunks and pads the last frame", async () => {
    const pcm = tone(320 * 10 + 50);
    const framer = await OpusFramer.create();
    const frames: Uint8Array[] = [];
    for (let i = 0; i < pcm.length; i += 333) frames.push(...framer.push(pcm.subarray(i, i + 333)));
    frames.push(...framer.flush());
    framer.close();
    expect(frames.length).toBe(11);
    await expectSpeech(frames.slice(0, 10));
  });

  /** Encodes 20 frames in each of `count` encoders, a frame at a time in each in turn. */
  async function interleaved(count: number): Promise<Uint8Array[][]> {
    const pcm = tone(320 * 20);
    const framers = await Promise.all(Array.from({ length: count }, () => OpusFramer.create()));
    const out = framers.map(() => [] as Uint8Array[]);
    for (let i = 0; i < pcm.length; i += FRAME_BYTES) {
      const part = pcm.subarray(i, i + FRAME_BYTES);
      framers.forEach((framer, n) => void out[n]?.push(...framer.push(part)));
    }
    for (const framer of framers) framer.close();
    return out;
  }

  it("gives the same packets with 300 encoders at once, and one after another", async () => {
    const [alone] = (await interleaved(1)) as [Uint8Array[]];
    for (const together of await interleaved(300)) expect(together).toEqual(alone);
    for (let n = 0; n < 1000; n++) expect((await interleaved(1))[0]).toEqual(alone);
    await expectSpeech(alone);
  }, 60_000);
});

describe("the fake", () => {
  it("produces real Opus, longer for longer text", async () => {
    const tts = new FakeTts(log);
    const short = await collect(tts.speak("hi", "en", "fake", never));
    const long = await collect(tts.speak("a much longer line", "en", "fake", never));
    expect(long.length).toBeGreaterThan(short.length);
    await expectSpeech(long);
  });

  it("stops when aborted", async () => {
    const abort = new AbortController();
    let count = 0;
    const speaking = (async () => {
      for await (const _ of new FakeTts(log).speak(TEXT, "en", "fake", abort.signal))
        if (++count === 2) abort.abort();
    })();
    await expect(speaking).rejects.toHaveProperty("name", "AbortError");
    expect(count).toBe(2);
    expect(lines.join("")).toContain("tts.aborted");
  });
});

describe("the vendors", () => {
  const pcm = () => tone(320 * 8);

  it("asks Cartesia for raw 16 kHz PCM and returns Opus", async () => {
    const { url, seen } = vendor(() => chunked(pcm(), 501));
    const tts = new CartesiaTts({ apiKey: KEY, url, log });
    const frames = await collect(tts.speak(TEXT, "pt-BR", VOICE, never));
    expect(frames.length).toBe(8);
    await expectSpeech(frames);
    expect(seen[0]?.url.pathname).toBe("/tts/bytes");
    expect(seen[0]?.headers.get("authorization")).toBe(`Bearer ${KEY}`);
    expect(seen[0]?.headers.get("cartesia-version")).toBe("2026-08-14");
    expect(seen[0]?.body).toEqual({
      model_id: CARTESIA_MODEL,
      transcript: TEXT,
      voice: VOICE,
      locale: "pt-BR",
      output_format: { container: "raw", encoding: "pcm_s16le", sample_rate: 16000 },
    });
  });

  it("asks ElevenLabs for 16 kHz PCM, with zero retention when set", async () => {
    const { url, seen } = vendor(() => chunked(pcm(), 501));
    const tts = new ElevenLabsTts({ apiKey: KEY, url, log, zeroRetention: true });
    await expectSpeech(await collect(tts.speak(TEXT, "pt-BR", VOICE, never)));
    await collect(new ElevenLabsTts({ apiKey: KEY, url, log }).speak(TEXT, "en", VOICE, never));
    expect(seen[0]?.url.pathname).toBe(`/v1/text-to-speech/${VOICE}/stream`);
    expect(seen[0]?.url.search).toBe("?output_format=pcm_16000&enable_logging=false");
    expect(seen[1]?.url.search).toBe("?output_format=pcm_16000");
    expect(seen[0]?.headers.get("xi-api-key")).toBe(KEY);
    expect(seen[0]?.body).toEqual({
      text: TEXT,
      model_id: "eleven_flash_v2_5",
      language_code: "pt",
    });
  });

  it("logs engine, characters and time, never text, voice or key", async () => {
    const { url } = vendor(() => chunked(pcm(), 640));
    await collect(new CartesiaTts({ apiKey: KEY, url, log }).speak(TEXT, "en", VOICE, never));
    const written = lines.join("");
    expect(written).toContain('"event":"tts.done","code":"cartesia","chars":16,"count":8,"ms":');
    for (const secret of ["zqx", "umbrella"]) expect(written).not.toContain(secret);
  });

  it("asks Cartesia and ElevenLabs for Spanish (es-419) using es", async () => {
    const cartesia = vendor(() => chunked(pcm(), 501));
    await expectSpeech(
      await collect(
        new CartesiaTts({ apiKey: KEY, url: cartesia.url, log }).speak(
          TEXT,
          "es-419",
          VOICE,
          never,
        ),
      ),
    );
    expect(cartesia.seen[0]?.body).toMatchObject({ locale: "es", transcript: TEXT });

    const eleven = vendor(() => chunked(pcm(), 501));
    await expectSpeech(
      await collect(
        new ElevenLabsTts({ apiKey: KEY, url: eleven.url, log }).speak(
          TEXT,
          "es-419",
          VOICE,
          never,
        ),
      ),
    );
    expect(eleven.seen[0]?.body).toMatchObject({ language_code: "es", text: TEXT });
  });

  it("throws a fixed code on a refusal, an empty answer or a stall", async () => {
    const speak = (answer: () => Response) => {
      const { url } = vendor(answer);
      const tts = new CartesiaTts({ apiKey: KEY, url, log, idleMs: 100 });
      return collect(tts.speak(TEXT, "en", VOICE, never));
    };
    const refusal = () => new Response(TEXT, { status: 401 });
    await expect(speak(refusal)).rejects.toMatchObject({ code: "refused", status: 401 });
    await expect(speak(() => Response.json({}))).rejects.toMatchObject({ code: "bad_audio" });
    const empty = () => chunked(new Uint8Array(), 1);
    await expect(speak(empty)).rejects.toMatchObject({ code: "bad_audio" });
    const stalling = () => chunked(pcm(), 640, false);
    await expect(speak(stalling)).rejects.toMatchObject({ code: "unreachable" });
    expect(lines.join("")).not.toContain("zqx");
    const tts = new CartesiaTts({ apiKey: KEY, log, url: "http://127.0.0.1:1" });
    await expect(collect(tts.speak(TEXT, "fr" as Language, VOICE, never))).rejects.toMatchObject({
      code: "unsupported_language",
    });
  });

  it("closes the request when aborted", async () => {
    let closed = false;
    const { url } = vendor((signal) => {
      signal.addEventListener("abort", () => {
        closed = true;
      });
      return chunked(pcm(), 640, false);
    });
    const abort = new AbortController();
    const speaking = (async () => {
      const tts = new ElevenLabsTts({ apiKey: KEY, url, log });
      for await (const _ of tts.speak(TEXT, "en", VOICE, abort.signal)) abort.abort();
    })();
    await expect(speaking).rejects.toHaveProperty("name", "AbortError");
    for (let i = 0; i < 100 && !closed; i++) await Bun.sleep(10);
    expect(closed).toBe(true);
  });
});

describe("asked words", () => {
  const counting = (fail = false) => {
    const said: string[] = [];
    const fake = new FakeTts(createLog(() => {}));
    const tts: TtsPort = {
      async *speak(text, language, voice, signal) {
        said.push(`${language} ${voice} ${text}`);
        if (fail) throw new Error("down");
        yield* fake.speak(text, language, voice, signal);
      },
    };
    return { tts, said };
  };

  it("says a word twice and a sentence once", () => {
    expect(askedWordText(" umbrella ")).toBe("umbrella. umbrella.");
    expect(askedWordText("linha do tempo")).toBe("linha do tempo. linha do tempo.");
    expect(askedWordText("Can we move it?")).toBe("Can we move it?");
  });

  it("synthesises once per text, language and voice, and never keeps a cut-off one", async () => {
    const { tts, said } = counting();
    const audio = new AskedWordAudio(tts, { en: "a", "pt-BR": "b" });
    for await (const _ of audio.speak("queue", "en", never)) break;
    const first = await collect(audio.speak("queue", "en", never));
    expect(await collect(audio.speak("queue", "en", never))).toEqual(first);
    await collect(audio.speak("queue", "pt-BR", never));
    expect(said).toEqual(["en a queue. queue.", "en a queue. queue.", "pt-BR b queue. queue."]);
  });

  it("is bounded", async () => {
    const { tts, said } = counting();
    const audio = new AskedWordAudio(tts, { en: "a" }, 1);
    for (const word of ["one", "two", "one"]) await collect(audio.speak(word, "en", never));
    expect(said.length).toBe(3);
  });

  it("pre-synthesises the common words, which then cost nothing", async () => {
    expect(commonWords("en")).toContain("postpone");
    expect(commonWords("en").some((word) => word.includes("|"))).toBe(false);
    const { tts, said } = counting();
    const audio = new AskedWordAudio(tts, { en: "a", "pt-BR": "b" });
    const words = (language: string) => (language === "en" ? ["postpone"] : ["adiar"]);
    expect(await audio.presynthesise(never, words)).toEqual({ done: 2, failed: 0 });
    await collect(audio.speak("adiar", "pt-BR", never));
    expect(said.length).toBe(2);
  });

  it("gives up pre-synthesis when the engine is down", async () => {
    const audio = new AskedWordAudio(counting(true).tts, { en: "a" });
    expect(await audio.presynthesise(never)).toEqual({ done: 0, failed: 3 });
  });
});

describe("configuration", () => {
  const real = {
    IGNIS_TTS_ENGINE: "cartesia",
    CARTESIA_API_KEY: "k",
    IGNIS_TTS_VOICE_EN: "v1",
    IGNIS_TTS_VOICE_PT_BR: "v2",
  };

  it("fakes in dev only", () => {
    expect(loadTtsConfig({}, "dev").engine).toBe("fake");
    expect(createTts(loadTtsConfig({}, "dev"))).toBeInstanceOf(FakeTts);
    for (const env of ["staging", "prod"] as const) {
      expect(() => loadTtsConfig({}, env)).toThrow("IGNIS_TTS_ENGINE");
      expect(() => loadTtsConfig({ IGNIS_TTS_ENGINE: "fake" }, env)).toThrow("fake");
    }
  });

  it("needs a key and one voice per language", () => {
    const confirmed = { ...real, IGNIS_CARTESIA_TRAINING_OFF: "confirmed" };
    expect(loadTtsConfig(confirmed, "prod")).toMatchObject({ voices: { en: "v1", "pt-BR": "v2" } });
    for (const name of ["CARTESIA_API_KEY", "IGNIS_TTS_VOICE_EN", "IGNIS_TTS_VOICE_PT_BR"])
      expect(() => loadTtsConfig({ ...real, [name]: "" }, "dev")).toThrow(name);
    expect(() => loadTtsConfig({ ...real, IGNIS_TTS_VOICE_EN: "../x" }, "dev")).toThrow("voice id");
    expect(() => loadTtsConfig({ IGNIS_TTS_ENGINE: "azure" }, "dev")).toThrow("one of");
  });

  it("uses Cartesia outside dev only once training is confirmed off", () => {
    expect(loadTtsConfig(real, "dev").engine).toBe("cartesia");
    for (const env of ["staging", "prod"] as const)
      expect(() => loadTtsConfig(real, env)).toThrow("IGNIS_CARTESIA_TRAINING_OFF");
  });

  it("uses ElevenLabs outside dev only with zero retention", () => {
    const env = { ...real, IGNIS_TTS_ENGINE: "elevenlabs", ELEVENLABS_API_KEY: "k" };
    expect(() => loadTtsConfig(env, "prod")).toThrow("ZERO_RETENTION");
    const set = { ...env, IGNIS_ELEVENLABS_ZERO_RETENTION: "true" };
    // Zero retention is not an opt-out from training.
    expect(() => loadTtsConfig(set, "prod")).toThrow("IGNIS_ELEVENLABS_TRAINING_OFF");
    const confirmed = { ...set, IGNIS_ELEVENLABS_TRAINING_OFF: "confirmed" };
    expect(loadTtsConfig(confirmed, "prod")).toMatchObject({ zeroRetention: true });
  });
});

describe("the listening-test harness", () => {
  const setup = () => {
    const out = mkdtempSync(join(tmpdir(), "ignis-tts-"));
    folders.push(out);
    const printed: string[] = [];
    const env = {
      IGNIS_BENCH_TTS_LEDGER: join(out, "ledger.json"),
      CARTESIA_API_KEY: "k",
      BENCH_TTS_CARTESIA_VOICE_EN: "v1",
      BENCH_TTS_CARTESIA_VOICE_PT_BR: "v2",
    };
    return { out, env, printed, print: (line: string) => void printed.push(line) };
  };
  const create = () => new FakeTts(createLog(() => {}));

  it("spends nothing without --live", async () => {
    const { out, env, print, printed } = setup();
    await run({ engines: ["cartesia"], live: false, out, env, print, create });
    expect(printed.at(-1)).toStartWith("dry run");
    expect(existsSync(env.IGNIS_BENCH_TTS_LEDGER)).toBe(false);
  });

  it("writes WAV files and stops at the character limit", async () => {
    const { out, env, print } = setup();
    const options = { engines: ["cartesia"], live: true, out, env, print, create, maxChars: 1000 };
    await run(options);
    const wav = new Uint8Array(await Bun.file(join(out, "cartesia", "en-word.wav")).arrayBuffer());
    expect(new TextDecoder().decode(wav.subarray(0, 4))).toBe("RIFF");
    expect(wav.length).toBeGreaterThan(1000);
    await expect(run(options)).rejects.toThrow("refused");
  });
});

for (const [engine, variable, Adapter] of [
  ["cartesia", "CARTESIA_API_KEY", CartesiaTts],
  ["elevenlabs", "ELEVENLABS_API_KEY", ElevenLabsTts],
] as const) {
  const apiKey = process.env[variable] ?? "";
  const voice = process.env[`BENCH_TTS_${engine.toUpperCase()}_VOICE_EN`] ?? "";
  describe.skipIf(!apiKey || !voice)(`live: ${engine}`, () => {
    it("speaks a word", async () => {
      const tts = new Adapter({ apiKey, log });
      const signal = AbortSignal.timeout(20_000);
      await expectSpeech(await collect(tts.speak("umbrella.", "en", voice, signal)));
    }, 30_000);
  });
}
