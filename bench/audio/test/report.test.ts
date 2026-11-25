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
function engine(name: string, kept: (file: number) => number, neighbours = 100): EngineRun {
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
      finalMs: [500],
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

  it("lets price decide when the intervals overlap", () => {
    const result = decide([
      engine("deepgram", (f) => (f % 2 ? 30 : 26)),
      engine("soniox", (f) => (f % 3 ? 29 : 25)),
    ]);
    expect(result.engine).toBe("soniox");
    expect(result.reasons[0]).toContain("price decides");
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
