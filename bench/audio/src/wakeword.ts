// Measures whether the wake name "Ignis" survives speech recognition across en, pt-BR, and
// es-419 (#90), bare and with keyterms: ["Ignis"]. Output holds counts and timings, never text.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import type { AsrAdapter } from "../../../services/core/src/asr/types.ts";
import { align } from "./align.ts";
import {
  LANGUAGES,
  type Labels,
  type Language,
  loadCorpus,
  type Recording,
  type Word,
} from "./corpus.ts";
import { ACTIVE_ENGINES, ELEVENLABS_ENTRIES, ENGINES, liveAdapter, vendorOf } from "./engines.ts";
import { BenchError } from "./errors.ts";
import { scriptedFake } from "./fake.ts";
import { PRICES, RETENTION } from "./pricing.ts";
import {
  type Clock,
  endFrame,
  type FileRun,
  type Heard,
  realClock,
  runRecording,
  virtualClock,
} from "./runner.ts";
import { tonePcm } from "./sample.ts";
import { DEFAULT_LIMIT_USD, estimateUsd, ledgerPath, reserve } from "./spend.ts";
import { percentile } from "./stats.ts";
import { fold, tokens } from "./text.ts";
import { BYTES_PER_MS, writeWav } from "./wav.ts";

export const WAKEWORD_USAGE = `usage: scripts/bench.sh wakeword [folder] [options]
  folder                    corpus of <id>.wav and <id>.labels.json (default: synthetic 3-language sample)
  --engine a,b | all        fake (default), ${ACTIVE_ENGINES.join(", ")}
                            (soniox also supported if funded; elevenlabs uses scribe_v3_live)
  --location TEXT           where the run is made from; required for live engines
  --max-usd N               limit over all live runs so far (default ${DEFAULT_LIMIT_USD})
  --accept-retention a,b    engines without a retention opt-out that may receive the audio
  --out DIR                 where the report goes (default bench/reports)
  --validate                check the corpus and stop`;

export type WakewordOutcome = "exact" | "variant" | "missed";

export interface WakewordCounts {
  trials: number;
  exact: number;
  variant: number;
  missed: number;
  negatives: number;
  falseTriggers: number;
}

export interface WakewordFileScore extends WakewordCounts {
  finalMs: number[];
  byLanguage: Partial<Record<Language, WakewordCounts>>;
}

export interface WakewordEngineRun {
  engine: string;
  keyterms: boolean;
  scores: WakewordFileScore[];
  connectMs: number[];
  failures: string[];
}

export interface WakewordOptions {
  env?: Record<string, string | undefined>;
  print?: (line: string) => void;
  adapter?: (engine: string, recording: Recording, keyterms: string[]) => Promise<AsrAdapter>;
  clock?: () => Clock;
  ledger?: string;
}

const NAME_VARIANTS_PATH = new URL(
  "../../../services/core/src/intelligence/data/name_variants.json",
  import.meta.url,
);

const emptyCounts = (): WakewordCounts => ({
  trials: 0,
  exact: 0,
  variant: 0,
  missed: 0,
  negatives: 0,
  falseTriggers: 0,
});

const list = (value: string | undefined) =>
  (value ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

/** Normalized set of accepted wake-word spellings ("ignis" plus variants from name_variants.json). */
export function loadNameVariants(): Set<string> {
  const parsed = JSON.parse(readFileSync(NAME_VARIANTS_PATH, "utf8")) as { variants: string[] };
  const set = new Set<string>(["ignis"]);
  for (const variant of parsed.variants) {
    for (const token of tokens(variant)) set.add(fold(token));
  }
  return set;
}

/** Classifies recognised text as exact "ignis", an accepted variant, or missed. */
export function classifyUtterance(text: string, variants: ReadonlySet<string>): WakewordOutcome {
  const words = tokens(text).map(fold);
  if (words.includes("ignis")) return "exact";
  if (words.some((word) => variants.has(word))) return "variant";
  return "missed";
}

function addCounts(into: WakewordCounts, from: WakewordCounts): void {
  into.trials += from.trials;
  into.exact += from.exact;
  into.variant += from.variant;
  into.missed += from.missed;
  into.negatives += from.negatives;
  into.falseTriggers += from.falseTriggers;
}

/** Scores one recording's recognised finals against labelled wake-word trials and negative controls. */
export function scoreWakeword(
  recording: Recording,
  run: FileRun,
  variants: ReadonlySet<string>,
): WakewordFileScore {
  const { labels } = recording;
  const reference: string[] = [];
  const ranges: { from: number; to: number; language: Language; isTrial: boolean }[] = [];
  for (const utterance of labels.utterances) {
    const from = reference.length;
    for (const word of utterance.words) reference.push(...tokens(word.w));
    const to = reference.length;
    const isTrial = reference.slice(from, to).some((t) => fold(t) === "ignis");
    ranges.push({ from, to, language: utterance.language, isTrial });
  }

  const hypothesis: string[] = [];
  const held: Heard[] = [];
  for (const result of run.results) {
    if (result.kind !== "final") continue;
    for (const token of tokens(result.text)) {
      hypothesis.push(token);
      held.push(result);
    }
  }

  const { pairs } = align(reference, hypothesis);
  const total: WakewordCounts = emptyCounts();
  const byLanguage: Partial<Record<Language, WakewordCounts>> = {};
  const finalMs: number[] = [];

  labels.utterances.forEach((utterance, u) => {
    const range = ranges[u];
    if (!range) return;
    let low = -1;
    for (let i = range.from - 1; i >= 0; i--) {
      const mapped = pairs[i];
      if (typeof mapped === "number") {
        low = mapped;
        break;
      }
    }
    let high = hypothesis.length;
    for (let i = range.to; i < reference.length; i++) {
      const mapped = pairs[i];
      if (typeof mapped === "number") {
        high = mapped;
        break;
      }
    }
    const slice = low + 1 < high ? hypothesis.slice(low + 1, high).join(" ") : "";
    const outcome = classifyUtterance(slice, variants);

    let bucket = byLanguage[range.language];
    if (!bucket) {
      bucket = emptyCounts();
      byLanguage[range.language] = bucket;
    }

    if (range.isTrial) {
      total.trials++;
      total[outcome]++;
      bucket.trials++;
      bucket[outcome]++;
    } else {
      total.negatives++;
      bucket.negatives++;
      if (outcome !== "missed") {
        total.falseTriggers++;
        bucket.falseTriggers++;
      }
    }

    const lastWord = utterance.words.at(-1) as Word;
    const sent = run.sentAt.get(endFrame(lastWord.end));
    let holding: Heard | undefined;
    for (let i = range.from; i < range.to; i++) {
      const mapped = pairs[i];
      if (typeof mapped === "number") holding = held[mapped];
    }
    if (sent !== undefined && holding && !holding.abandoned && holding.atMs >= sent) {
      finalMs.push(holding.atMs - sent);
    }
  });

  return { ...total, finalMs, byLanguage };
}

function pct(hit: number, total: number): string {
  return total ? `${((100 * hit) / total).toFixed(1)}%` : "-";
}

function msValue(value: number | null): string {
  return value === null ? "-" : String(Math.round(value));
}

function renderRow(label: string, counts: WakewordCounts): string {
  const survived = counts.exact + counts.variant;
  return `| ${label} | ${counts.trials} | ${counts.exact} (${pct(counts.exact, counts.trials)}) | ${counts.variant} | ${survived} (${pct(survived, counts.trials)}) | ${counts.missed} | ${counts.negatives} | ${counts.falseTriggers} |`;
}

/** Renders a privacy-safe markdown report (counts, rates, timings, price; never user text). */
export function renderWakewordReport(input: {
  date: string;
  hours: number;
  recordings: number;
  synthetic: boolean;
  runs: WakewordEngineRun[];
  realTime: boolean;
  location: string;
}): string {
  const lines: string[] = [
    `# Wake-word survival benchmark (#90), ${input.date}`,
    "",
    "## Conditions",
    "",
    `- Recordings: ${input.recordings}, ${input.hours.toFixed(2)} h${input.synthetic ? " (synthetic tones)" : ""}`,
    `- Network location: ${input.location}`,
    `- Timing: ${input.realTime ? "real-time 20 ms chunks" : "virtual clock (fake)"}`,
    "- Survival counts exact `Ignis` hits plus listed `name_variants.json` variants.",
    "",
    "## Overall by engine",
    "",
    "| engine | trials | exact | variant | survived | missed | negatives | false triggers | final p50 ms | final p95 ms | US$/audio hour |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
  ];

  for (const run of input.runs) {
    const label = `${run.engine}${run.keyterms ? " +keyterms" : ""}`;
    if (!run.scores.length && run.failures.length) {
      lines.push(`| ${label} | - | - | - | - | - | - | - | - | - | - |`);
      continue;
    }
    const overall = emptyCounts();
    const finals: number[] = [];
    for (const score of run.scores) {
      addCounts(overall, score);
      finals.push(...score.finalMs);
    }
    const survived = overall.exact + overall.variant;
    const price = PRICES[vendorOf(run.engine)];
    const hourly = price
      ? (price.usdPerHour + (run.keyterms ? price.keytermsUsdPerHour : 0)).toFixed(3)
      : "0.000";
    lines.push(
      `| ${label} | ${overall.trials} | ${overall.exact} (${pct(overall.exact, overall.trials)}) | ${overall.variant} | ${survived} (${pct(survived, overall.trials)}) | ${overall.missed} | ${overall.negatives} | ${overall.falseTriggers} | ${msValue(percentile(finals, 50))} | ${msValue(percentile(finals, 95))} | ${hourly} |`,
    );
  }

  lines.push("", "## By language", "");
  lines.push(
    "| engine | language | trials | exact | variant | survived | missed | negatives | false triggers |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
  );
  for (const run of input.runs) {
    const label = `${run.engine}${run.keyterms ? " +keyterms" : ""}`;
    for (const lang of LANGUAGES) {
      const counts = emptyCounts();
      for (const score of run.scores) {
        const entry = score.byLanguage[lang];
        if (entry) addCounts(counts, entry);
      }
      if (!counts.trials && !counts.negatives) continue;
      const row = renderRow(`${label} | ${lang}`, counts);
      lines.push(row);
    }
  }

  const failures = input.runs.filter((r) => r.failures.length);
  if (failures.length) {
    lines.push("", "## Failures", "");
    for (const run of failures) {
      const label = `${run.engine}${run.keyterms ? " +keyterms" : ""}`;
      lines.push(`- ${label}: ${run.failures.length} (${[...new Set(run.failures)].join(", ")})`);
    }
  }

  return `${lines.join("\n")}\n`;
}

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
