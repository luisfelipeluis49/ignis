// Listening-test harness (7.11): speaks the fixed script with each engine into WAV files, and
// notes the time to the first audio. A dry run unless `live`. The spend guard counts characters,
// the unit vendors bill, into a file outside the checkout that every clone adds to.
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { loadTtsConfig, type TtsConfig } from "../../services/core/src/config.ts";
import { createLog } from "../../services/core/src/log.ts";
import { TTS_ENGINES, type TtsEngine } from "../../services/core/src/tts/engines.ts";
import { createTts } from "../../services/core/src/tts/index.ts";
import type { TtsPort } from "../../services/core/src/tts/types.ts";
import { wavFromOpus } from "../../services/core/src/tts/wav.ts";
import { SCRIPT } from "./script.ts";

export const DEFAULT_LIMIT_CHARS = 10_000;
/** All live runs together. At the list prices of 7.11, about US$5. */
export const BUILD_CAP_CHARS = 100_000;

type Env = Record<string, string | undefined>;

export function ledgerPath(env: Env): string {
  return env.IGNIS_BENCH_TTS_LEDGER
    ? resolve(env.IGNIS_BENCH_TTS_LEDGER)
    : join(homedir(), ".ignis", "bench-tts-spend.json");
}

/** Records the characters as spent, or throws. Call before any request is made. */
export function reserve(chars: number, limit: number, path: string): void {
  if (!Number.isInteger(limit) || limit < 0 || limit > BUILD_CAP_CHARS)
    throw new Error(`--max-chars must be a whole number up to ${BUILD_CAP_CHARS}`);
  mkdirSync(dirname(path), { recursive: true });
  const lock = `${path}.lock`;
  try {
    closeSync(openSync(lock, "wx"));
  } catch {
    throw new Error(`the spend file cannot be locked (if no run is going, delete ${lock})`);
  }
  try {
    let spent = 0;
    if (existsSync(path)) {
      spent = (JSON.parse(readFileSync(path, "utf8")) as { chars: number }).chars;
      // Counting an unreadable total as zero would defeat the guard.
      if (!Number.isInteger(spent) || spent < 0) throw new Error("the spend file is unreadable");
    }
    if (spent + chars > limit)
      throw new Error(
        `refused: ${chars} characters plus ${spent} already spent is over ${limit} (--max-chars)`,
      );
    writeFileSync(path, `${JSON.stringify({ chars: spent + chars })}\n`);
  } finally {
    rmSync(lock, { force: true });
  }
}

/**
 * Each engine's own voices: BENCH_TTS_<ENGINE>_VOICE_EN and _PT_BR (library voices only), with
 * the engine's usual key variable. Throws before anything is spent.
 */
export function engineConfig(engine: TtsEngine, env: Env): TtsConfig {
  const prefix = `BENCH_TTS_${engine.toUpperCase()}_VOICE`;
  return loadTtsConfig(
    {
      ...env,
      IGNIS_TTS_ENGINE: engine,
      IGNIS_TTS_VOICE_EN: env[`${prefix}_EN`],
      IGNIS_TTS_VOICE_PT_BR: env[`${prefix}_PT_BR`],
      IGNIS_TTS_VOICE_ES_419: undefined,
    },
    "dev",
  );
}

export interface RunOptions {
  engines: string[];
  live: boolean;
  maxChars?: number;
  out: string;
  env: Env;
  print: (line: string) => void;
  /** Tests pass their own. */
  create?: (config: TtsConfig) => TtsPort;
}

export async function run(options: RunOptions): Promise<void> {
  const { live, out, env, print } = options;
  const engines = options.engines.map((name) => {
    const engine = TTS_ENGINES.find((entry) => entry === name);
    if (!engine) throw new Error(`engines are ${TTS_ENGINES.join(", ")}`);
    return engine;
  });
  const perEngine = SCRIPT.reduce((sum, line) => sum + line.text.length, 0);
  // The fake costs nothing and needs no --live.
  const paid = engines.filter((engine) => engine !== "fake").length;
  print(`script: ${SCRIPT.length} lines, ${perEngine} characters per engine`);
  if (paid > 0 && !live) {
    print(`dry run: add --live to spend ${perEngine * paid} characters`);
    return;
  }
  const chosen = engines.map((engine) => ({ engine, config: engineConfig(engine, env) }));
  if (paid > 0) reserve(perEngine * paid, options.maxChars ?? DEFAULT_LIMIT_CHARS, ledgerPath(env));
  const create =
    options.create ??
    ((config) =>
      createTts(
        config,
        createLog(() => {}),
      ));
  for (const { engine, config } of chosen) {
    const tts = create(config);
    mkdirSync(join(out, engine), { recursive: true });
    for (const { id, language, text } of SCRIPT) {
      const voice = config.voices[language] ?? "";
      const started = performance.now();
      let first = 0;
      const frames: Uint8Array[] = [];
      try {
        for await (const frame of tts.speak(text, language, voice, AbortSignal.timeout(30_000))) {
          first ||= performance.now() - started;
          frames.push(frame);
        }
      } catch (error) {
        const code = (error as { code?: unknown }).code;
        print(`${engine} ${id}: failed (${typeof code === "string" ? code : "aborted"})`);
        continue;
      }
      writeFileSync(join(out, engine, `${id}.wav`), await wavFromOpus(frames));
      print(`${engine} ${id}: first audio ${Math.round(first)} ms, ${frames.length * 20} ms long`);
    }
  }
}
