// The two reports. They hold ids, categories, counts, times and money, never sentence text.
import { percentile } from "../../audio/src/stats.ts";
import { type Case, SPLITS, type Split } from "./cases.ts";
import type { LiveRun } from "./live.ts";
import type { MisreadFacts } from "./misread.ts";
import {
  bySignal,
  lenient,
  onSilent,
  type Pair,
  perMeetingHour,
  precision,
  recall,
  type Tally,
  total,
} from "./score.ts";

export interface CaseResult {
  row: Case;
  pair: Pair;
  mismatches: string[];
}

export interface ScriptedFacts {
  date: string;
  results: Record<Split, CaseResult[]>;
  talk: { atMs: number[]; cards: { id: string; signal: string }[]; escalated: number };
  gate: { cold: number[]; warm: number[] };
  misread: MisreadFacts;
}

const NAMES: Record<Split, string> = { visible: "Visible", heldout: "Held-out" };
const GATE_BUDGET_MS = 50;

const percent = (value: number | null) => (value === null ? "—" : `${(value * 100).toFixed(1)}%`);
const table = (head: string[], rows: (string | number)[][]): string =>
  [head, head.map(() => "---"), ...rows].map((cells) => `| ${cells.join(" | ")} |`).join("\n");

const SYNTHETIC =
  "**The data are synthetic.** Every sentence was written by an agent from the specification; none is a real meeting, a recording or a measurement of people, and the Portuguese has not been reviewed by a person. The 200 real moments of AGENTS.md 16.2 do not exist yet.";

const DEFINITIONS = `- A card is **right** when its signal, targets, language and expression match the label. A wrong card where one was expected is both a false positive and a miss.
- **False interventions per simulated meeting-hour:** cards shown in the ordinary-talk fixture (nobody in it needs help, so each one is false) divided by the hours from its first sentence to its last. It lasts about ten simulated minutes, so one card is about 6 per hour. The target of AGENTS.md 5.6 is at most 1 per 30 minutes (2 per hour).
- **Visible** cases could be read by whoever wrote the rules; **held-out** cases were kept from them. They are never added together. The ordinary talk was visible and has no held-out part.`;

function signalTable(pairs: Pair[]): string {
  const row = (name: string, tally: Tally) => [
    name,
    tally.tp,
    tally.fp,
    tally.fn,
    percent(precision(tally)),
    percent(recall(tally)),
  ];
  const tallies = bySignal(pairs);
  const rows = [...tallies]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([signal, tally]) => row(signal, tally));
  rows.push(row("**all**", total(tallies)));
  return table(["signal", "right", "false", "missed", "precision", "recall"], rows);
}

function splitSection(split: Split, results: CaseResult[]): string {
  const silent = onSilent(results.map((r) => r.pair));
  const passed = results.filter((r) => r.mismatches.length === 0).length;
  const categories = [...new Set(results.map((r) => r.row.category))].sort().map((category) => {
    const own = results.filter((r) => r.row.category === category);
    return [category, `${own.filter((r) => !r.mismatches.length).length}/${own.length}`];
  });
  const failures = results
    .filter((r) => r.mismatches.length)
    .map((r) => [r.row.id, r.row.category, r.mismatches.join("; ")]);
  return [
    `## ${NAMES[split]} cases (${results.length})`,
    `Cases that match every expectation of their label: **${passed}/${results.length}**. Cards on cases labelled silent: ${silent.cards}/${silent.of}.`,
    signalTable(results.map((r) => r.pair)),
    "Per category (all expectations, including gate action, kind, tier, dropped reason and suggestion):",
    table(["category", "passed"], categories),
    failures.length
      ? `Failures:\n\n${table(["id", "category", "what differed"], failures)}`
      : "Failures: none.",
  ].join("\n\n");
}

const times = (values: number[]) =>
  [50, 95, 100].map((p) => (percentile(values, p) ?? 0).toFixed(3));

const ids = (found: string[]) => (found.length ? ` (${found.join(", ")})` : "");

function misreadSection(facts: MisreadFacts, atMs: number[]): string {
  const { talk } = facts;
  const rate = perMeetingHour(talk.fits.length, atMs);
  return [
    "## Misreading alerts (F5)",
    `Catalogue entries: ${facts.entries}, **approved: ${facts.approved}** (the product shows only approved ones). For this section every entry is run as if approved, in memory only.`,
    `Fixtures, with a scripted model answer: alerts where expected ${facts.alerted}/${facts.positives}${ids(facts.missed)}; **false alerts on near-misses ${facts.falseAlerts.length}/${facts.nearMisses}**${ids(facts.falseAlerts)}. Near-misses whose words still fit an entry, where only a model's "no" keeps silence: ${facts.reachedModel}.`,
    `Ordinary talk: ${talk.fits.length} of ${talk.sentences} colleague sentences fit an entry, ${rate.toFixed(1)} per simulated meeting-hour: the most alerts it could cause if a model agreed every time.`,
    "**A model's false-alert rate is not measured** (it needs a live run).",
  ].join("\n\n");
}

export function scriptedReport(facts: ScriptedFacts): string {
  const { talk, gate, results } = facts;
  const rate = perMeetingHour(talk.cards.length, talk.atMs);
  const minutes = ((talk.atMs.at(-1) as number) - (talk.atMs[0] as number)) / 60_000;
  const worst = Math.max(...gate.cold, ...gate.warm);
  return `${[
    `# Text benchmark, ${facts.date} (scripted judge, offline)`,
    "**The judge answers are scripted into each item, so precision and recall here measure the gate and rules given perfect judge answers, not product accuracy.**",
    SYNTHETIC,
    "**These numbers measure the rules (gate and `decide()`), not any model.** The judge is scripted: each case carries the answer it gives and how long it takes. The recogniser is faked: each case is a final transcript; partials are not replayed. Where a label expects the gate alone there is no scripted answer, so a card the gate misses stays missed. No network call is made.",
    DEFINITIONS,
    ...SPLITS.map((split) => splitSection(split, results[split])),
    "## Ordinary talk (simulated meeting)",
    `${talk.atMs.length} sentences over ${minutes.toFixed(1)} simulated minutes; ${talk.escalated} escalated to the judge, which says no to all of them here, so this counts only the gate's own cards.`,
    `Cards: ${talk.cards.length}. **False interventions per simulated meeting-hour: ${rate.toFixed(1)}.**${talk.cards.map((c) => `\n- ${c.id} (${c.signal})`).join("")}`,
    misreadSection(facts.misread, talk.atMs),
    "## Gate latency",
    `Wall-clock time of \`gate()\` on this machine. Budget ${GATE_BUDGET_MS} ms; worst seen ${worst.toFixed(1)} ms, ${worst <= GATE_BUDGET_MS ? "within it" : "**over it**"}. Cold is the first call on a new context pack, which compiles it (once per session in the product). The packs are small; a large company glossary is not measured.`,
    table(
      ["call", "count", "p50 ms", "p95 ms", "max ms"],
      [
        ["cold", gate.cold.length, ...times(gate.cold)],
        ["warm", gate.warm.length, ...times(gate.warm)],
      ],
    ),
    "## Plain-prompt baseline (AGENTS.md 16.2)",
    "**Not run (needs a live model).** No scripted answer can stand in for it. `scripts/bench.sh text --models <vendor:model> --baseline <vendor:model>` runs it.",
    "## Not measured",
    "Model precision, recall, latency and cost; recogniser errors and latency; delivery to screen.",
  ].join("\n\n")}\n`;
}

export interface LiveFacts {
  date: string;
  runs: LiveRun[];
  talkAtMs: number[];
  excluded: number;
  estimateUsd: number;
}

const label = (run: LiveRun) => `${run.mode} ${run.model}`;

function comparison(runs: LiveRun[], split: Split, talkAtMs: number[]): string {
  const rows = runs.map((run) => {
    const pairs = run.pairs[split];
    const person = lenient(pairs, false);
    const anyone = lenient(pairs, true);
    const silent = onSilent(pairs);
    return [
      label(run),
      percent(precision(person)),
      percent(recall(person)),
      percent(precision(anyone)),
      percent(recall(anyone)),
      `${silent.cards}/${silent.of}`,
      perMeetingHour(run.talkCards, talkAtMs).toFixed(1),
    ];
  });
  return table(
    [
      "run",
      "precision (word+person)",
      "recall (word+person)",
      "precision (word)",
      "recall (word)",
      "cards on silent cases",
      "false per meeting-hour (visible talk)",
    ],
    rows,
  );
}

/** Recall per expected signal, on the terms both modes can meet. */
function recallBySignal(runs: LiveRun[], split: Split): string {
  const signals = [
    ...new Set(runs[0]?.pairs[split].flatMap((p) => p.expected?.signal ?? [])),
  ].sort();
  return table(
    ["signal", ...runs.map(label)],
    signals.map((signal) => [
      signal,
      ...runs.map((run) => {
        const own = run.pairs[split].filter((p) => p.expected?.signal.includes(signal));
        return percent(recall(lenient(own, false)));
      }),
    ]),
  );
}

export function liveReport(facts: LiveFacts): string {
  const { runs } = facts;
  const operations = runs.map((run) => [
    label(run),
    run.calls,
    run.failed,
    run.retries,
    run.mode === "ignis" ? run.late : "—",
    (percentile(run.ms, 50) ?? 0).toFixed(0),
    (percentile(run.ms, 95) ?? 0).toFixed(0),
    `${run.usd.toFixed(4)}${run.unmetered ? ` (+${run.unmetered} calls unmetered)` : ""}`,
  ]);
  return `${[
    `# Text bake-off, ${facts.date} (live models)`,
    SYNTHETIC,
    `${facts.excluded} \`scripted_only\` cases are left out: their label depends on the scripted answer. One run per model, no repeats: small differences are noise.`,
    DEFINITIONS,
    "- **ignis**: gate, quiet rules and `decide()`, with the model as judge. **baseline**: every item to the model with a plain prompt, no gate, quiet rules or context pack. The baseline names no signal, so the two are compared on word and person, or on the word alone.",
    ...runs
      .filter((run) => run.calls > 0 && run.failed === run.calls)
      .map((run) => `**INVALID: every call of ${label(run)} failed.**`),
    ...SPLITS.flatMap((split) => [
      `## ${NAMES[split]} cases`,
      comparison(runs, split, facts.talkAtMs),
      "Recall per signal (word and person):",
      recallBySignal(runs, split),
      ...runs
        .filter((run) => run.mode === "ignis")
        .map(
          (run) =>
            `Precision and recall per signal, ${label(run)} (signal, target, language and expression):\n\n${signalTable(run.pairs[split])}`,
        ),
    ]),
    "## Calls, latency and cost",
    "Latency is the time to the **complete** answer: the adapters do not stream, so time to first token is **not measured** (it is at most this). Failed calls count as no card.",
    table(
      ["run", "calls", "failed", "retries", "late cards", "p50 ms", "p95 ms", "US$"],
      operations,
    ),
    `Estimate reserved in the spend ledger before the run: US$${facts.estimateUsd.toFixed(2)}.`,
  ].join("\n\n")}\n`;
}
