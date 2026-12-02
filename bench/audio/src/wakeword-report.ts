// Wake-word scoring and privacy-safe markdown report rendering (#90).
import { readFileSync } from "node:fs";
import { align } from "./align.ts";
import { LANGUAGES, type Language, type Recording, type Word } from "./corpus.ts";
import { vendorOf } from "./engines.ts";
import { PRICES } from "./pricing.ts";
import { endFrame, type FileRun, type Heard } from "./runner.ts";
import { percentile } from "./stats.ts";
import { fold, tokens } from "./text.ts";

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

const NAME_VARIANTS_PATH = new URL(
  "../../../services/core/src/intelligence/data/name_variants.json",
  import.meta.url,
);

export const emptyCounts = (): WakewordCounts => ({
  trials: 0,
  exact: 0,
  variant: 0,
  missed: 0,
  negatives: 0,
  falseTriggers: 0,
});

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
