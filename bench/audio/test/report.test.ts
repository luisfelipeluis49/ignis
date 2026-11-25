import { describe, expect, it } from "bun:test";
import { drops, keeps, type Render, scriptedFake } from "../src/fake.ts";
import { lexicon, scoreFile } from "../src/metrics.ts";
import { type CorpusFacts, type EngineRun, order, recommend, summarise } from "../src/report.ts";
import { runRecording, virtualClock } from "../src/runner.ts";
import { labels, recording } from "./helpers.ts";

const enough: CorpusFacts = {
  synthetic: false,
  recordings: 12,
  hours: 3.5,
  switchPoints: 360,
  utterances: 500,
  speakers: 6,
  keyterms: 0,
};

/** An engine that keeps `kept(file)` of the 30 switch words in each of 12 recordings. */
function engine(
  name: string,
  kept: (file: number) => number,
  neighbours = 100,
  latency: (file: number) => number[] = () => [500],
): EngineRun {
  return {
    engine: name,
    keyterms: false,
    failures: [],
    connectMs: [],
    scores: Array.from({ length: 12 }, (_, file) => ({
      directions: new Map([
        [
          "pt-BR in en",
          {
            outcomes: {
              strict: kept(file),
              lenient: 0,
              translated: 30 - kept(file),
              misspelt: 0,
              dropped: 0,
              other: 0,
            },
            neighbours: { hit: neighbours, total: 100 },
            falseSwitches: { hit: 0, total: 200 },
          },
        ],
      ]),
      wordErrors: { hit: 0, total: 100 },
      finalMs: latency(file),
      abandoned: { hit: 0, total: 20 },
      utterances: 1,
      partialMs: [],
      switchWords: 30,
    })),
  };
}

const decide = (runs: EngineRun[], corpus = enough) => recommend(runs.map(summarise), corpus);

describe("decision rule", () => {
  // deepgram costs US$0.552 an hour, soniox US$0.18.
  it("takes the highest recall when the intervals are apart, whatever the price", () => {
    const result = decide([engine("deepgram", () => 29), engine("soniox", () => 20)]);
    expect(result.engine).toBe("deepgram");
  });

  const close = (f: number) => (f % 2 ? 30 : 26);
  const alsoClose = (f: number) => (f % 3 ? 29 : 25);
  const around = (ms: number) => (f: number) => [ms + (f % 3) * 20];

  it("lets latency decide when the recall intervals overlap, whatever the price", () => {
    const result = decide([
      engine("deepgram", close, 100, around(400)),
      engine("soniox", alsoClose, 100, around(900)),
    ]);
    expect(result.engine).toBe("deepgram");
    expect(result.reasons[0]).toContain("latency to final decides");
  });

  it("separates by p95 when p50 does not", () => {
    const tail = (ms: number) => () => [500, 500, 500, 500, ms];
    const result = decide([
      engine("deepgram", close, 100, tail(700)),
      engine("soniox", alsoClose, 100, tail(3000)),
    ]);
    expect(result.engine).toBe("deepgram");
  });

  it("lets price decide only when latency is indistinguishable too", () => {
    // The same latencies, falling on different recordings.
    const shifted = (f: number) => [500 + ((f + 1) % 3) * 20];
    const result = decide([
      engine("deepgram", close, 100, around(500)),
      engine("soniox", alsoClose, 100, shifted),
    ]);
    expect(result.engine).toBe("soniox");
    expect(result.reasons[1]).toContain("price decides");
  });

  it("does not let latency overturn a clear recall lead", () => {
    const result = decide([
      engine("deepgram", () => 29, 100, around(900)),
      engine("soniox", () => 20, 100, around(300)),
    ]);
    expect(result.engine).toBe("deepgram");
  });

  /** Of the 30 switch words, `lenient` more are right but for their accents. */
  const withAccents = (run: EngineRun, lenient: number): EngineRun => {
    for (const score of run.scores)
      for (const { outcomes } of score.directions.values()) {
        outcomes.lenient = lenient;
        outcomes.translated -= lenient;
      }
    return run;
  };

  it("leaves the choice to a human when strict and lenient recall pick differently", () => {
    const accented = withAccents(
      engine("soniox", () => 20),
      10,
    );
    const result = decide([engine("deepgram", () => 27), accented]);
    expect(result.engine).toBeNull();
    expect(result.reasons.join()).toContain("strict recall picks deepgram");
    expect(result.reasons.join()).toContain("picks soniox: a human must choose");
    const same = withAccents(
      engine("deepgram", () => 27),
      2,
    );
    expect(decide([same, engine("soniox", () => 20)]).engine).toBe("deepgram");
  });

  it("withholds a recommendation when over 5% of an engine's finals were abandoned", () => {
    const abandoning = (hit: number): EngineRun => {
      const run = engine("soniox", () => 20);
      for (const score of run.scores) score.abandoned = { hit, total: 20 };
      return run;
    };
    const best = engine("deepgram", () => 29);
    expect(decide([best, abandoning(1)]).engine).toBe("deepgram");
    const result = decide([best, abandoning(2)]);
    expect(result.engine).toBeNull();
    expect(result.reasons.join()).toContain("soniox: 10.0% of its finals were abandoned");
  });

  it("says when the winner is below the target", () => {
    const result = decide([engine("deepgram", () => 20), engine("soniox", () => 10)]);
    expect(result.reasons.join()).toContain("below the 90.0% target");
  });

  it("penalises an engine that fails the counter-metrics, however high its recall", () => {
    const runs = [engine("soniox", () => 30, 10), engine("deepgram", () => 27)];
    expect(order(runs.map(summarise)).map((s) => s.engine)).toEqual(["deepgram", "soniox"]);
    expect(decide(runs).engine).toBe("deepgram");
  });

  it("penalises the all-Portuguese engine, scored end to end", async () => {
    const file = recording(labels([["en", "I need to adiar my meeting", { adiar: ["postpone"] }]]));
    const portuguese: Record<string, string> = {
      I: "eu",
      need: "preciso",
      to: "de",
      my: "meu",
      meeting: "reunião",
    };
    const run = async (name: string, render: Render): Promise<EngineRun> => {
      const heard = await runRecording(scriptedFake(file, { render }), file, [], virtualClock());
      const scores = [scoreFile(file.labels, heard, lexicon([file.labels]))];
      return { engine: name, keyterms: false, scores, connectMs: [], failures: [] };
    };
    const allPortuguese = summarise(await run("soniox", (word) => portuguese[word.w] ?? word.w));
    // It keeps the one switch word that the honest engine loses.
    const honest = summarise(await run("deepgram", drops));
    expect(allPortuguese.strict?.value).toBe(1);
    expect(honest.strict?.value).toBe(0);
    expect(allPortuguese.gate.length).toBeGreaterThan(0);
    expect(honest.gate).toEqual([]);
    expect(order([allPortuguese, honest])[0]?.engine).toBe("deepgram");
    expect(summarise(await run("gladia", keeps)).gate).toEqual([]);
  });

  it("withholds a recommendation below the thresholds or on synthetic data", () => {
    const runs = [engine("deepgram", () => 29), engine("soniox", () => 20)];
    const cases: [Partial<CorpusFacts>, string][] = [
      [{ switchPoints: 299 }, "299 switch points, 300 needed"],
      [{ hours: 2.99 }, "2.99 hours of audio, 3 needed"],
      [{ recordings: 9 }, "9 recordings"],
      [{ synthetic: true }, "synthetic"],
    ];
    for (const [change, reason] of cases) {
      const result = decide(runs, { ...enough, ...change });
      expect(result.engine).toBeNull();
      expect(result.reasons.join()).toContain(reason);
    }
    expect(decide(runs, { ...enough, switchPoints: 300, hours: 3 }).engine).toBe("deepgram");
    expect(decide([engine("deepgram", () => 29)]).engine).toBeNull();
    const failed = { ...engine("soniox", () => 20), failures: ["connect_failed"] };
    expect(decide([engine("deepgram", () => 29), failed]).engine).toBeNull();
  });
});
