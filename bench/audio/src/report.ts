// Totals per engine, the decision rule of AGENTS.md 10.2 and the report. The report holds
// engine names, counts, rates and timings: never transcript text, labelled words or keyterms.
import { ACTIVE_ENGINES, vendorOf } from "./engines.ts";
import { type Count, type Direction, emptyDirection, type FileScore, OUTCOMES } from "./metrics.ts";
import { PRICES, RETENTION } from "./pricing.ts";
import { bootstrap, bootstrapPercentile, type Interval, percentile, ratio } from "./stats.ts";

export const MIN_SWITCH_POINTS = 300;
export const MIN_HOURS = 3;
/** With fewer recordings than this, an interval over recordings says nothing. */
export const MIN_RECORDINGS = 10;
export const TARGET_RECALL = 0.9;
// Provisional gate on the counter-metrics, awaiting a human: an engine that buys switch-point
// recall by writing everything in one language must not win.
export const MIN_NEIGHBOUR_ACCURACY = 0.8;
export const MAX_FALSE_SWITCH_RATE = 0.05;
/** Above this, too much of an engine's latency (and recall) is the product of our own timeout. */
export const MAX_ABANDON_RATE = 0.05;

export interface EngineRun {
  engine: string;
  keyterms: boolean;
  /** One per recording that ran to the end. */
  scores: FileScore[];
  connectMs: number[];
  /** Fixed codes of the recordings that failed. */
  failures: string[];
}

export interface Summary {
  engine: string;
  keyterms: boolean;
  run: EngineRun;
  strict: Interval | null;
  lenient: Interval | null;
  /** Latency to final, ms. */
  p50: Interval | null;
  p95: Interval | null;
  directions: Map<string, Direction & { strict: Interval | null; lenient: Interval | null }>;
  /** Share of finals the adapter made itself. */
  abandonRate: number | null;
  /** Why the counter-metrics reject the engine; empty if they do not. */
  gate: string[];
  usdPerHour: number | null;
}

export interface CorpusFacts {
  synthetic: boolean;
  recordings: number;
  hours: number;
  switchPoints: number;
  utterances: number;
  speakers: number;
  keyterms: number;
}

const percent = (value: number | null) => (value === null ? "-" : `${(value * 100).toFixed(1)}%`);
const interval = (i: Interval | null) =>
  i ? `${percent(i.value)} (${percent(i.low)} to ${percent(i.high)})` : "-";
const ms = (value: number | null) => (value === null ? "-" : `${Math.round(value)}`);
const table = (head: string[], rows: string[][]) =>
  [head, head.map(() => "---"), ...rows].map((row) => `| ${row.join(" | ")} |`).join("\n");

const total = (d: Direction) => OUTCOMES.reduce((n, o) => n + d.outcomes[o], 0);
const strictCount = (d: Direction): Count => ({ hit: d.outcomes.strict, total: total(d) });
const lenientCount = (d: Direction): Count => ({
  hit: d.outcomes.strict + d.outcomes.lenient,
  total: total(d),
});
const sum = (counts: Count[]): Count => ({
  hit: counts.reduce((n, c) => n + c.hit, 0),
  total: counts.reduce((n, c) => n + c.total, 0),
});

export function summarise(run: EngineRun): Summary {
  const perFile = (count: (d: Direction) => Count, only?: string) =>
    run.scores.map((score) =>
      sum([...score.directions].filter(([k]) => !only || k === only).map(([, d]) => count(d))),
    );
  const keys = [...new Set(run.scores.flatMap((s) => [...s.directions.keys()]))].sort();
  const directions: Summary["directions"] = new Map();
  const gate: string[] = [];
  for (const key of keys) {
    const pooled = emptyDirection();
    for (const score of run.scores) {
      const part = score.directions.get(key);
      if (!part) continue;
      for (const o of OUTCOMES) pooled.outcomes[o] += part.outcomes[o];
      pooled.neighbours = sum([pooled.neighbours, part.neighbours]);
      pooled.falseSwitches = sum([pooled.falseSwitches, part.falseSwitches]);
    }
    directions.set(key, {
      ...pooled,
      strict: bootstrap(perFile(strictCount, key)),
      lenient: bootstrap(perFile(lenientCount, key)),
    });
    const neighbours = ratio([pooled.neighbours]);
    const falseSwitches = ratio([pooled.falseSwitches]);
    if (neighbours !== null && neighbours < MIN_NEIGHBOUR_ACCURACY)
      gate.push(`${key}: neighbouring words ${percent(neighbours)}`);
    if (falseSwitches !== null && falseSwitches > MAX_FALSE_SWITCH_RATE)
      gate.push(`${key}: false switches ${percent(falseSwitches)}`);
  }
  const price = PRICES[vendorOf(run.engine)];
  const latencies = run.scores.map((f) => f.finalMs);
  return {
    engine: run.engine,
    keyterms: run.keyterms,
    run,
    strict: bootstrap(perFile(strictCount)),
    lenient: bootstrap(perFile(lenientCount)),
    p50: bootstrapPercentile(latencies, 50),
    p95: bootstrapPercentile(latencies, 95),
    directions,
    abandonRate: ratio(run.scores.map((f) => f.abandoned)),
    gate,
    usdPerHour: price ? price.usdPerHour + (run.keyterms ? price.keytermsUsdPerHour : 0) : null,
  };
}

/** Strict recall counts a word written as itself; lenient also forgives accents and word breaks. */
export type RecallKind = "strict" | "lenient";

/** Gate passers first, then by switch-point recall, latency to final (p50, p95), price. */
export function order(summaries: Summary[], recall: RecallKind = "strict"): Summary[] {
  const key = (s: Summary) => [
    s.run.failures.length || s.gate.length || !s[recall] ? 1 : 0,
    -(s[recall]?.value ?? 0),
    s.p50?.value ?? Number.MAX_VALUE,
    s.p95?.value ?? Number.MAX_VALUE,
    s.usdPerHour ?? Number.MAX_VALUE,
  ];
  return [...summaries].sort((a, b) => {
    const [x, y] = [key(a), key(b)];
    for (let i = 0; i < x.length; i++)
      if (x[i] !== y[i]) return (x[i] as number) - (y[i] as number);
    return a.engine.localeCompare(b.engine);
  });
}

export interface Recommendation {
  engine: string | null;
  reasons: string[];
}

/**
 * Those not clearly slower than the quickest: their interval starts no later than its interval
 * ends. An engine without a measurement loses to any that has one.
 */
function notSlower(list: Summary[], of: (s: Summary) => Interval | null): Summary[] {
  const quickest = list
    .map(of)
    .filter((i) => i !== null)
    .sort((a, b) => a.value - b.value || a.high - b.high)[0];
  if (!quickest) return list;
  return list.filter((s) => (of(s)?.low ?? Number.MAX_VALUE) <= quickest.high);
}

/** The rule of AGENTS.md 10.2 applied with one kind of recall. */
function pick(summaries: Summary[], kind: RecallKind): Recommendation {
  const eligible = order(summaries, kind).filter((s) => !s.gate.length && s[kind]);
  const leader = eligible[0];
  if (!leader) return { engine: null, reasons: ["no engine passes the counter-metrics"] };
  const recall = (s: Summary) => s[kind] as Interval;
  const floor = recall(leader).low;
  const recallTied = eligible.filter((s) => recall(s).high >= floor);
  const tied = notSlower(
    notSlower(recallTied, (s) => s.p50),
    (s) => s.p95,
  );
  // A stable sort: equal prices keep the order by recall and latency.
  const winner = [...tied].sort(
    (a, b) => (a.usdPerHour ?? Number.MAX_VALUE) - (b.usdPerHour ?? Number.MAX_VALUE),
  )[0] as Summary;
  const names = (list: Summary[]) => list.map((s) => s.engine).join(", ");
  const overlap = `recall intervals overlap for ${names(recallTied)}`;
  const reasons =
    recallTied.length === 1
      ? ["highest switch-point recall, its interval apart from the others"]
      : tied.length === 1
        ? [`${overlap}, so latency to final decides`]
        : [overlap, `latency to final does not separate ${names(tied)}, so price decides`];
  if (recall(winner).value < TARGET_RECALL)
    reasons.push(`it is below the ${percent(TARGET_RECALL)} target of AGENTS.md 10.2`);
  return { engine: winner.engine, reasons };
}

/**
 * The rule of AGENTS.md 10.2: switch-point recall, then latency to final, then price. Engines
 * whose recall intervals overlap the leader's are told apart by latency: first those whose p50
 * interval lies wholly above the quickest's drop out, then the same for p95. Latency does not
 * separate those left, and only among them does price decide. The rule is applied with strict and
 * with lenient recall: if they pick different engines, a human must choose.
 *
 * `summaries` holds one entry per engine: the run the decision is made on.
 */
export function recommend(summaries: Summary[], corpus: CorpusFacts): Recommendation {
  const withheld: string[] = [];
  if (corpus.synthetic) withheld.push("the data are synthetic");
  if (summaries.some((s) => s.engine === "fake")) withheld.push("a fake engine took part");
  if (corpus.switchPoints < MIN_SWITCH_POINTS)
    withheld.push(`${corpus.switchPoints} switch points, ${MIN_SWITCH_POINTS} needed`);
  if (corpus.hours < MIN_HOURS)
    withheld.push(`${corpus.hours.toFixed(2)} hours of audio, ${MIN_HOURS} needed`);
  if (corpus.recordings < MIN_RECORDINGS)
    withheld.push(`${corpus.recordings} recordings, ${MIN_RECORDINGS} needed for the intervals`);
  if (summaries.length < 2) withheld.push("fewer than two engines were run");
  for (const s of summaries) {
    if (s.run.failures.length)
      withheld.push(`${s.engine} failed on ${s.run.failures.length} recording(s): run it again`);
    if ((s.abandonRate ?? 0) > MAX_ABANDON_RATE)
      withheld.push(
        `${s.engine}: ${percent(s.abandonRate)} of its finals were abandoned (our timeout or a lost connection), over ${percent(MAX_ABANDON_RATE)}`,
      );
  }
  if (withheld.length) return { engine: null, reasons: withheld };

  const strict = pick(summaries, "strict");
  const lenient = pick(summaries, "lenient");
  if (strict.engine === lenient.engine) return strict;
  // D-138: lenient (accent-insensitive) recall decides when strict and lenient disagree.
  return {
    engine: lenient.engine,
    reasons: [
      ...lenient.reasons,
      `strict recall picked ${strict.engine ?? "none"}, so lenient (accent-insensitive) recall decided (D-138)`,
    ],
  };
}

export interface ReportInput {
  date: string;
  corpus: CorpusFacts;
  runs: EngineRun[];
  /** Latency means something only at real-time pace. */
  realTime: boolean;
  /** The timings every live engine was given. */
  timeouts: { finalizeIdleMs: number; abandonMs: number };
  location: string;
}

export function renderReport(input: ReportInput): string {
  const { date, corpus, runs, realTime, location, timeouts } = input;
  const all = runs.map(summarise);
  // The product sends keyterms, so the decision is made on the runs that did.
  const decided = all.some((s) => s.keyterms);
  const main = order(all.filter((s) => s.keyterms === decided));
  const recommendation = recommend(main, corpus);
  const ordered = [...main, ...order(all.filter((s) => s.keyterms !== decided))];
  const name = (s: Summary) => `${s.engine}${s.keyterms ? " + keyterms" : ""}`;
  const latency = (values: number[], p: number) =>
    realTime ? ms(percentile(values, p)) : "not measured";
  const toFinal = (i: Interval | null) => {
    if (!realTime) return "not measured";
    return i ? `${ms(i.value)} (${ms(i.low)} to ${ms(i.high)})` : "-";
  };
  const missing = ACTIVE_ENGINES.filter((e) => !runs.some((r) => r.engine === e));
  const failed = all.filter((s) => s.run.failures.length);

  const out: string[] = [`# Audio benchmark, ${date}`, ""];
  if (corpus.synthetic)
    out.push(
      "**SYNTHETIC DATA: generated tones and made-up labels. These numbers test the harness and say nothing about any recogniser.**",
      "",
    );
  if (corpus.hours < MIN_HOURS)
    out.push(
      `**The corpus is below ${MIN_HOURS} hours (${corpus.hours.toFixed(2)} h). It cannot choose an engine.**`,
      "",
    );
  out.push(
    "## Recommendation",
    "",
    recommendation.engine
      ? `**${recommendation.engine}**: ${recommendation.reasons.join("; ")}. A human decides and records it in docs/DECISIONS.md.`
      : `No engine is recommended: ${recommendation.reasons.join("; ")}.`,
    "",
    "## Corpus and conditions",
    "",
    `- ${corpus.recordings} recordings, ${corpus.hours.toFixed(2)} h, ${corpus.speakers} speakers, ${corpus.utterances} utterances, ${corpus.switchPoints} switch points, ${corpus.keyterms} keyterms`,
    `- Pace: ${realTime ? "real time, 20 ms chunks" : "accelerated, so no latency"}; only labelled speech is sent, with 300 ms before and 800 ms after`,
    `- Network location: ${location}`,
    `- Every live engine: asked to finish after ${timeouts.finalizeIdleMs} ms without audio; a final not given ${timeouts.abandonMs} ms later is abandoned (what was heard ends the sentence) and left out of latency`,
    `- Not run: ${missing.length ? missing.join(", ") : "none"}`,
    "",
    "## Engines, in the order of the decision rule",
    "",
    "Counter-metric gate, then strict switch-point recall, latency to final (p50, then p95) and price (lenient accent-insensitive recall decides if strict and lenient pick different engines per D-138); intervals are 95% bootstrap over recordings. For the recommendation: where recall intervals overlap, latency decides; an engine is slower only if its interval lies wholly above the quickest's; where neither p50 nor p95 separates engines, price decides.",
    "",
    table(
      [
        "engine",
        "recall strict",
        "recall lenient",
        "final p50 ms",
        "final p95 ms",
        "US$/audio hour",
        "gate",
        "WER (not used)",
      ],
      ordered.map((s) => [
        name(s),
        interval(s.strict),
        interval(s.lenient),
        toFinal(s.p50),
        toFinal(s.p95),
        s.usdPerHour === null
          ? "unknown"
          : `${s.usdPerHour.toFixed(3)} ${PRICES[vendorOf(s.engine)]?.mark}`,
        s.run.failures.length
          ? "incomplete"
          : s.gate.length
            ? `fails: ${s.gate.join("; ")}`
            : "passes",
        percent(ratio(s.run.scores.map((f) => f.wordErrors))),
      ]),
    ),
    "",
    "## By direction",
    "",
    table(
      [
        "engine",
        "switch",
        "recall strict",
        "recall lenient",
        ...OUTCOMES,
        "neighbours ±2",
        "false switches",
      ],
      ordered.flatMap((s) =>
        [...s.directions].map(([key, d]) => [
          name(s),
          key,
          interval(d.strict),
          interval(d.lenient),
          ...OUTCOMES.map((o) => String(d.outcomes[o])),
          `${percent(ratio([d.neighbours]))} of ${d.neighbours.total}`,
          `${percent(ratio([d.falseSwitches]))} of ${d.falseSwitches.total}`,
        ]),
      ),
    ),
    "",
    "## Timings",
    "",
    table(
      [
        "engine",
        "finals measured",
        "finals abandoned",
        "switch word first seen p50 ms",
        "p95 ms",
        "switch words seen",
        "connect p50 ms",
        "connect p95 ms",
      ],
      ordered.map((s) => {
        const partial = s.run.scores.flatMap((f) => f.partialMs);
        const count = (pick: (f: FileScore) => number) =>
          s.run.scores.reduce((n, f) => n + pick(f), 0);
        return [
          name(s),
          `${count((f) => f.finalMs.length)} of ${count((f) => f.utterances)}`,
          `${count((f) => f.abandoned.hit)} of ${count((f) => f.abandoned.total)} (${percent(s.abandonRate)})`,
          latency(partial, 50),
          latency(partial, 95),
          `${partial.length} of ${count((f) => f.switchWords)}`,
          latency(s.run.connectMs, 50),
          latency(s.run.connectMs, 95),
        ];
      }),
    ),
    "",
    "## Failures",
    "",
    ...(failed.length
      ? failed.map(
          (s) =>
            `- ${name(s)}: ${s.run.failures.length} (${[...new Set(s.run.failures)].join(", ")})`,
        )
      : ["None."]),
    "",
    "## Prices and retention",
    "",
    table(
      ["engine", "price", "mark", "source", "retention"],
      [...new Set(runs.map((r) => vendorOf(r.engine)))].map((vendor) => [
        vendor,
        PRICES[vendor]?.note ?? "unknown",
        PRICES[vendor]?.mark ?? "-",
        PRICES[vendor]?.source ?? "-",
        RETENTION[vendor]?.note ?? "unknown",
      ]),
    ),
    "",
    "## Limits of this method",
    "",
    "- Text only: a word counts where edit-distance alignment puts it. Overlapping speakers can be misaligned.",
    "- Speech boundaries come from the labels, not from a voice activity detector, and audio does not pass through Opus.",
    "- False switches are found only for words in the corpus, its listed translations and a short list of function words.",
    "",
  );
  return out.join("\n");
}
