// Measures whether the wake name "Ignis" survives speech recognition across en, pt-BR, and
// es-419 (#90), bare and with keyterms: ["Ignis"]. Output holds counts and timings, never text.
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import type { AsrAdapter } from "../../../services/core/src/asr/types.ts";
import { type Labels, type Language, loadCorpus, type Recording, type Word } from "./corpus.ts";
import { ACTIVE_ENGINES, ELEVENLABS_ENTRIES, ENGINES, liveAdapter, vendorOf } from "./engines.ts";
import { BenchError } from "./errors.ts";
import { scriptedFake } from "./fake.ts";
import { RETENTION } from "./pricing.ts";
import { type Clock, realClock, runRecording, virtualClock } from "./runner.ts";
import { tonePcm } from "./sample.ts";
import { DEFAULT_LIMIT_USD, estimateUsd, ledgerPath, reserve } from "./spend.ts";
import { fold, tokens } from "./text.ts";
import {
  loadNameVariants,
  renderWakewordReport,
  scoreWakeword,
  type WakewordEngineRun,
} from "./wakeword-report.ts";
import { BYTES_PER_MS, writeWav } from "./wav.ts";

export {
  classifyUtterance,
  loadNameVariants,
  renderWakewordReport,
  scoreWakeword,
  type WakewordCounts,
  type WakewordEngineRun,
  type WakewordFileScore,
  type WakewordOutcome,
} from "./wakeword-report.ts";

export const WAKEWORD_USAGE = `usage: scripts/bench.sh wakeword [folder] [options]
  folder                    corpus of <id>.wav and <id>.labels.json (default: synthetic 3-language sample)
  --engine a,b | all        fake (default), ${ACTIVE_ENGINES.join(", ")}
                            (soniox also supported if funded; elevenlabs uses scribe_v3_live)
  --location TEXT           where the run is made from; required for live engines
  --max-usd N               limit over all live runs so far (default ${DEFAULT_LIMIT_USD})
  --accept-retention a,b    engines without a retention opt-out that may receive the audio
  --out DIR                 where the report goes (default bench/reports)
  --validate                check the corpus and stop`;

export interface WakewordOptions {
  env?: Record<string, string | undefined>;
  print?: (line: string) => void;
  adapter?: (engine: string, recording: Recording, keyterms: string[]) => Promise<AsrAdapter>;
  clock?: () => Clock;
  ledger?: string;
}

const list = (value: string | undefined) =>
  (value ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

function buildSentence(id: string, language: Language, text: string, startSec: number) {
  const raw = text.split(/\s+/);
  let cursor = startSec;
  const words: Word[] = raw.map((w) => {
    const start = Number(cursor.toFixed(2));
    const end = Number((cursor + 0.3).toFixed(2));
    cursor += 0.35;
    return { w, start, end, lang: language };
  });
  return { id, speaker: "spk-01", language, words, nextStart: cursor + 1.0 };
}

/** Writes a synthetic 3-language wake-word sample folder (generated tones only, zero real speech). */
export function writeSyntheticWakewordCorpus(folder: string): void {
  const defs: { id: string; language: Language; pair: string; lines: string[] }[] = [
    {
      id: "wake_en",
      language: "en",
      pair: "en__pt-BR",
      lines: [
        "Hey Ignis, translate for us",
        "Ignis, can you translate queue?",
        "Stop, Ignis",
        "We should not ignore the release checklist",
      ],
    },
    {
      id: "wake_pt",
      language: "pt-BR",
      pair: "en__pt-BR",
      lines: [
        "Oi Ignis, traduz pra gente",
        "Ignis, pode parar",
        "Ignis, você pode traduzir deadline?",
        "Esse início da reunião não ignora o prazo",
      ],
    },
    {
      id: "wake_es",
      language: "es-419",
      pair: "en__es-419",
      lines: [
        "Hola Ignis, traduce para nosotros",
        "Ignis, para por favor",
        "Ignis, puedes traducir sprint?",
        "El inicio en la iglesia no ignora el plan",
      ],
    },
  ];

  for (const def of defs) {
    let t = 0.5;
    const utterances = def.lines.map((line, i) => {
      const built = buildSentence(`${def.id}_${i}`, def.language, line, t);
      t = built.nextStart;
      return { speaker: built.speaker, language: built.language, words: built.words };
    });
    const labels: Labels = {
      format: "ignis-audio-labels/1",
      id: def.id,
      synthetic: true,
      languagePair: def.pair,
      keyterms: ["Ignis"],
      speakers: [{ id: "spk-01" }],
      utterances,
    };
    writeFileSync(join(folder, `${def.id}.labels.json`), JSON.stringify(labels, null, 2));
    writeFileSync(join(folder, `${def.id}.wav`), writeWav(tonePcm(labels)));
  }
}

const FAKE_BARE_VARIANTS = ["Agnes", "Inês", "ignis"];

function fakeWakewordAdapter(recording: Recording, withKeyterms: boolean): AsrAdapter {
  let seen = 0;
  return scriptedFake(recording, {
    render: (word) => {
      if (!tokens(word.w).some((token) => fold(token) === "ignis")) return word.w;
      if (withKeyterms) return word.w;
      const replacement = FAKE_BARE_VARIANTS[seen % FAKE_BARE_VARIANTS.length] as string;
      seen++;
      return word.w.replace(/ignis/i, replacement);
    },
  });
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
    throw new BenchError(WAKEWORD_USAGE);
  }
}

/** Runs the #90 wake-word survival benchmark and returns the written report path (or null for --validate). */
export async function wakewordBench(
  argv: string[],
  options: WakewordOptions = {},
): Promise<string | null> {
  const { env = process.env, print = console.log } = options;
  const { values, positionals } = parse(argv);
  const named = values.engine === "all" ? ACTIVE_ENGINES : list(values.engine ?? "fake");
  const engines = [
    ...new Set(named.flatMap((e) => (e === "elevenlabs" ? ELEVENLABS_ENTRIES : [e]))),
  ];
  const known = ["fake", ...ENGINES];
  if (positionals.length > 1 || !engines.length || engines.some((e) => !known.includes(e)))
    throw new BenchError(WAKEWORD_USAGE);

  const temporary = positionals[0] ? null : mkdtempSync(join(tmpdir(), "ignis-wake-"));
  try {
    if (temporary) writeSyntheticWakewordCorpus(temporary);
    const recordings = loadCorpus(positionals[0] ?? (temporary as string));
    const hours =
      recordings.reduce((sum, r) => sum + r.pcm.byteLength, 0) / BYTES_PER_MS / 3_600_000;
    const variants = loadNameVariants();
    print(
      `wakeword corpus: ${recordings.length} recordings, ${hours.toFixed(2)} h${recordings.some((r) => r.labels.synthetic) ? " (synthetic)" : ""}`,
    );
    if (values.validate) return null;

    const keytermRuns = [false, true];
    const live = engines.filter((e) => e !== "fake");
    const makeAdapter =
      options.adapter ??
      (async (engine: string, recording: Recording, keyterms: string[]) =>
        engine === "fake"
          ? fakeWakewordAdapter(recording, keyterms.length > 0)
          : liveAdapter(engine, env));

    if (live.length) {
      if (!values.location) throw new BenchError("--location is required for a live run");
      const accepted =
        values["accept-retention"] === "all"
          ? live.map(vendorOf)
          : list(values["accept-retention"]).map(vendorOf);
      const exposed = [...new Set(live.map(vendorOf))].filter((e) => !RETENTION[e]?.optOut);
      for (const e of exposed) print(`retention: ${e}: ${RETENTION[e]?.note ?? "unknown"}`);
      const refused = exposed.filter((e) => !accepted.includes(e));
      if (refused.length) {
        throw new BenchError(
          `these engines have no retention opt-out; to send them the audio: --accept-retention ${refused.join(",")}`,
        );
      }
      for (const engine of live) await makeAdapter(engine, recordings[0] as Recording, []);
      const connected = hours + (recordings.length * 15) / 3600;
      const estimate = estimateUsd(live, connected, keytermRuns);
      print(`estimated cost of this run: US$${estimate.toFixed(2)}`);
      const limit = values["max-usd"] === undefined ? DEFAULT_LIMIT_USD : Number(values["max-usd"]);
      const spent = reserve(estimate, live, limit, options.ledger ?? ledgerPath(env));
      print(`running total with this run: US$${spent.after.toFixed(2)} of US$${limit.toFixed(2)}`);
    }

    const runs: WakewordEngineRun[] = [];
    for (const engine of engines) {
      for (const withTerms of keytermRuns) {
        const terms = withTerms ? ["Ignis"] : [];
        const run: WakewordEngineRun = {
          engine,
          keyterms: withTerms,
          scores: [],
          connectMs: [],
          failures: [],
        };
        const label = `${engine}${withTerms ? " +keyterms" : ""}`;
        for (const recording of recordings) {
          const adapter = await makeAdapter(engine, recording, terms);
          const clock = options.clock?.() ?? (engine === "fake" ? virtualClock() : realClock);
          const result = await runRecording(adapter, recording, terms, clock);
          if (result.failure) run.failures.push(result.failure);
          else {
            run.connectMs.push(result.connectMs);
            run.scores.push(scoreWakeword(recording, result, variants));
          }
          print(
            `${label} ${recording.labels.id}: ${result.failure ? `failed (${result.failure})` : "done"}`,
          );
        }
        runs.push(run);
      }
    }

    const date = new Date().toISOString().slice(0, 10);
    const report = renderWakewordReport({
      date,
      hours,
      recordings: recordings.length,
      synthetic: recordings.some((r) => r.labels.synthetic),
      runs,
      realTime: live.length === engines.length,
      location: values.location ?? "not stated (no live engine)",
    });
    const out = values.out ?? fileURLToPath(new URL("../../reports", import.meta.url));
    mkdirSync(out, { recursive: true });
    let path = join(out, `${date}-wakeword.md`);
    for (let n = 2; existsSync(path); n++) path = join(out, `${date}-wakeword-${n}.md`);
    writeFileSync(path, report);
    print(`report: ${path}`);
    return path;
  } finally {
    if (temporary) rmSync(temporary, { recursive: true, force: true });
  }
}
