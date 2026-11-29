// Runs the audio benchmark over a corpus and writes the report. Output holds engine names, ids,
// counts and money, never text.
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import type { AsrAdapter } from "../../../services/core/src/asr/types.ts";
import { loadCorpus, type Recording } from "./corpus.ts";
import {
  ACTIVE_ENGINES,
  ELEVENLABS_ENTRIES,
  ENGINES,
  liveAdapter,
  TIMEOUTS,
  vendorOf,
} from "./engines.ts";
import { BenchError } from "./errors.ts";
import { scriptedFake } from "./fake.ts";
import { lexicon, scoreFile } from "./metrics.ts";
import { RETENTION } from "./pricing.ts";
import { type CorpusFacts, type EngineRun, renderReport } from "./report.ts";
import { type Clock, realClock, runRecording, virtualClock } from "./runner.ts";
import { writeSample } from "./sample.ts";
import { DEFAULT_LIMIT_USD, estimateUsd, ledgerPath, reserve } from "./spend.ts";
import { BYTES_PER_MS } from "./wav.ts";

export const USAGE = `usage: scripts/bench.sh audio [folder] [options]
  folder                    corpus of <id>.wav and <id>.labels.json (default: synthetic sample)
  --engine a,b | all        fake (default), ${ACTIVE_ENGINES.join(", ")}
                            (soniox also supported if funded; elevenlabs uses scribe_v3_live)
  --location TEXT           where the run is made from; required for live engines
  --max-usd N               limit over all live runs so far (default ${DEFAULT_LIMIT_USD})
  --accept-retention a,b    engines without a retention opt-out that may receive the audio
  --out DIR                 where the report goes (default bench/reports)
  --validate                check the corpus and stop`;

export interface BenchOptions {
  env?: Record<string, string | undefined>;
  print?: (line: string) => void;
  adapter?: (engine: string, recording: Recording) => Promise<AsrAdapter>;
  clock?: () => Clock;
  ledger?: string;
}

const list = (value: string | undefined) =>
  (value ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

export function corpusFacts(recordings: Recording[], keyterms: string[]): CorpusFacts {
  const utterances = recordings.flatMap((r) => r.labels.utterances);
  return {
    synthetic: recordings.some((r) => r.labels.synthetic),
    recordings: recordings.length,
    hours: recordings.reduce((s, r) => s + r.pcm.byteLength, 0) / BYTES_PER_MS / 3_600_000,
    switchPoints: utterances.reduce(
      (s, u) => s + u.words.filter((w) => w.lang !== u.language).length,
      0,
    ),
    utterances: utterances.length,
    speakers: new Set(recordings.flatMap((r) => r.labels.speakers.map((p) => p.id))).size,
    keyterms: keyterms.length,
  };
}

function parse(argv: string[]) {
  try {
    return parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        engine: { type: "string" },
        location: { type: "string" },
        "max-usd": { type: "string" },
        "accept-retention": { type: "string" },
        out: { type: "string" },
        validate: { type: "boolean" },
      },
    });
  } catch {
    throw new BenchError(USAGE);
  }
}

/** Returns the path of the report, or null if only validating. */
export async function bench(argv: string[], options: BenchOptions = {}): Promise<string | null> {
  const { env = process.env, print = console.log } = options;
  const { values, positionals } = parse(argv);
  const named = values.engine === "all" ? ACTIVE_ENGINES : list(values.engine ?? "fake");
  const engines = [
    ...new Set(named.flatMap((e) => (e === "elevenlabs" ? ELEVENLABS_ENTRIES : [e]))),
  ];
  const known = ["fake", ...ENGINES];
  if (positionals.length > 1 || !engines.length || engines.some((e) => !known.includes(e)))
    throw new BenchError(USAGE);

  const temporary = positionals[0] ? null : mkdtempSync(join(tmpdir(), "ignis-bench-"));
  try {
    if (temporary) writeSample(temporary);
    const recordings = loadCorpus(positionals[0] ?? (temporary as string));
    const keyterms = [...new Set(recordings.flatMap((r) => r.labels.keyterms))];
    const corpus = corpusFacts(recordings, keyterms);
    print(
      `corpus: ${corpus.recordings} recordings, ${corpus.hours.toFixed(2)} h, ${corpus.switchPoints} switch points${corpus.synthetic ? " (synthetic)" : ""}`,
    );
    if (values.validate) return null;

    const keytermRuns = keyterms.length ? [false, true] : [false];
    const live = engines.filter((e) => e !== "fake");
    const makeAdapter =
      options.adapter ??
      (async (engine: string, recording: Recording) =>
        engine === "fake" ? scriptedFake(recording) : liveAdapter(engine, env));
    if (live.length) {
      if (!values.location) throw new BenchError("--location is required for a live run");
      const accepted =
        values["accept-retention"] === "all"
          ? live.map(vendorOf)
          : list(values["accept-retention"]).map(vendorOf);
      // Retention is the vendor's, whichever of its models is run.
      const exposed = [...new Set(live.map(vendorOf))].filter((e) => !RETENTION[e]?.optOut);
      for (const e of exposed) print(`retention: ${e}: ${RETENTION[e]?.note ?? "unknown"}`);
      const refused = exposed.filter((e) => !accepted.includes(e));
      if (refused.length)
        throw new BenchError(
          `these engines have no retention opt-out; to send them the audio: --accept-retention ${refused.join(",")}`,
        );
      // A missing key or adapter must stop the run before anything is counted as spent.
      for (const engine of live) await makeAdapter(engine, recordings[0] as Recording);
      // Each connection also stays open for up to 15 s after its audio.
      const connected = corpus.hours + (corpus.recordings * 15) / 3600;
      const estimate = estimateUsd(live, connected, keytermRuns);
      print(`estimated cost of this run: US$${estimate.toFixed(2)}`);
      const limit = values["max-usd"] === undefined ? DEFAULT_LIMIT_USD : Number(values["max-usd"]);
      const spent = reserve(estimate, live, limit, options.ledger ?? ledgerPath(env));
      print(`running total with this run: US$${spent.after.toFixed(2)} of US$${limit.toFixed(2)}`);
    }

    const words = lexicon(recordings.map((r) => r.labels));
    const runs: EngineRun[] = [];
    for (const engine of engines)
      for (const withTerms of keytermRuns) {
        const run: EngineRun = {
          engine,
          keyterms: withTerms,
          scores: [],
          connectMs: [],
          failures: [],
        };
        const label = `${engine}${withTerms ? " +keyterms" : ""}`;
        for (const recording of recordings) {
          const adapter = await makeAdapter(engine, recording);
          const clock = options.clock?.() ?? (engine === "fake" ? virtualClock() : realClock);
          const result = await runRecording(adapter, recording, withTerms ? keyterms : [], clock);
          if (result.failure) run.failures.push(result.failure);
          else {
            run.connectMs.push(result.connectMs);
            run.scores.push(scoreFile(recording.labels, result, words));
          }
          const state = result.failure ? `failed (${result.failure})` : "done";
          print(`${label} ${recording.labels.id}: ${state}`);
        }
        runs.push(run);
      }

    const date = new Date().toISOString().slice(0, 10);
    const report = renderReport({
      date,
      corpus,
      runs,
      // The fake runs on a clock that jumps: its timings are the script's.
      realTime: live.length === engines.length,
      location: values.location ?? "not stated (no live engine)",
      timeouts: TIMEOUTS,
    });
    const out = values.out ?? fileURLToPath(new URL("../../reports", import.meta.url));
    mkdirSync(out, { recursive: true });
    // A report may have cost money: never write over one.
    let path = join(out, `${date}-audio.md`);
    for (let n = 2; existsSync(path); n++) path = join(out, `${date}-audio-${n}.md`);
    writeFileSync(path, report);
    print(`report: ${path}`);
    return path;
  } finally {
    if (temporary) rmSync(temporary, { recursive: true, force: true });
  }
}
