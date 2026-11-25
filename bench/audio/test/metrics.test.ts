import { describe, expect, it } from "bun:test";
import { align } from "../src/align.ts";
import type { Outcome } from "../src/metrics.ts";
import { lexicon, scoreFile } from "../src/metrics.ts";
import { bootstrap, percentile } from "../src/stats.ts";
import { tokens } from "../src/text.ts";
import { labels, type Sentence, score } from "./helpers.ts";

/** The outcome of the one switch word of a sentence, given what was heard. */
function outcome(sentence: Sentence, heard: string): Outcome {
  const found = [...score(labels([sentence]), heard).directions.values()]
    .flatMap((d) => Object.entries(d.outcomes))
    .filter(([, n]) => n > 0);
  expect(found).toHaveLength(1);
  return found[0]?.[0] as Outcome;
}

describe("alignment", () => {
  it("normalises case and punctuation and keeps accents", () => {
    expect(tokens("Reunião, guarda-chuva? I’m OK.")).toEqual([
      "reunião",
      "guarda",
      "chuva",
      "i'm",
      "ok",
    ]);
  });

  it("pairs tokens across substitutions, deletions and insertions", () => {
    expect(align(["a", "b", "c"], ["a", "x", "c"])).toEqual({ pairs: [0, 1, 2], errors: 1 });
    expect(align(["a", "b", "c"], ["a", "c"])).toEqual({ pairs: [0, null, 1], errors: 1 });
    expect(align(["a", "c"], ["a", "b", "c"])).toEqual({ pairs: [0, 2], errors: 1 });
    expect(align([], ["a"]).errors).toBe(1);
    expect(align(["a"], [])).toEqual({ pairs: [null], errors: 1 });
  });

  it("among equal costs, pairs the similar token", () => {
    expect(align(["my", "umbrella"], ["my", "ombrela", "now"]).pairs).toEqual([0, 1]);
    expect(align(["my", "umbrella"], ["my", "now", "ombrela"]).pairs).toEqual([0, 2]);
  });
});

describe("switch-word outcomes, with the failures of AGENTS.md 19", () => {
  const adiar: Sentence = ["en", "I need to adiar my meeting", { adiar: ["postpone", "adjourn"] }];
  const planilha: Sentence = [
    "en",
    "send the planilha today",
    { planilha: ["spreadsheet", "plan"] },
  ];
  const umbrella: Sentence = ["pt-BR", "Eu esqueci meu umbrella", { umbrella: ["guarda-chuva"] }];

  it("kept", () => {
    expect(outcome(adiar, "I need to adiar my meeting.")).toBe("strict");
  });
  it("adiar written as adjourn is translated", () => {
    expect(outcome(adiar, "I need to adjourn my meeting")).toBe("translated");
  });
  it("planilha written as plan is translated when listed, otherwise merely wrong", () => {
    expect(outcome(planilha, "send the plan today")).toBe("translated");
    const unlisted: Sentence = ["en", planilha[1], { planilha: ["spreadsheet"] }];
    expect(outcome(unlisted, "send the plan today")).toBe("other");
  });
  it("umbrella written as ombrela is misspelt, not kept even leniently", () => {
    expect(outcome(umbrella, "eu esqueci minha ombrela")).toBe("misspelt");
  });
  it("accents and word breaks count only leniently", () => {
    const meeting: Sentence = ["en", "the reunião is Friday", { reunião: ["meeting"] }];
    expect(outcome(meeting, "the reuniao is Friday")).toBe("lenient");
    const chuva: Sentence = ["en", "my guarda-chuva is here", { "guarda-chuva": ["umbrella"] }];
    expect(outcome(chuva, "my guarda chuva is here")).toBe("strict");
    expect(outcome(chuva, "my guardachuva is here")).toBe("lenient");
  });
  it("translated into several words", () => {
    const chuva: Sentence = ["pt-BR", "meu umbrella sumiu", { umbrella: ["guarda-chuva"] }];
    expect(outcome(chuva, "meu guarda chuva sumiu")).toBe("translated");
  });
  it("dropped and other", () => {
    expect(outcome(adiar, "I need to my meeting")).toBe("dropped");
    expect(outcome(adiar, "")).toBe("dropped");
    expect(outcome(adiar, "I need to banana my meeting")).toBe("other");
  });
  it("does not depend on how the engine cuts sentences", () => {
    const two = labels([adiar, planilha]);
    const scored = score(two, "I need to adiar", "my meeting send the planilha", "today");
    expect(scored.directions.get("pt-BR in en")?.outcomes.strict).toBe(2);
    expect(scored.wordErrors).toEqual({ hit: 0, total: 10 });
  });
});

describe("counter-metrics", () => {
  const two = labels([
    ["en", "I need to adiar my meeting with the client", { adiar: ["postpone"] }],
    ["pt-BR", "Eu preciso do meu laptop hoje", { laptop: ["computador"] }],
  ]);

  it("counts the main-language words within two of a switch", () => {
    const scored = score(
      two,
      "I need to adiar my meting with the client",
      "Eu preciso do meu laptop hoje",
    );
    expect(scored.directions.get("pt-BR in en")?.neighbours).toEqual({ hit: 3, total: 4 });
    expect(scored.directions.get("pt-BR in en")?.falseSwitches).toEqual({ hit: 0, total: 8 });
    expect(scored.wordErrors).toEqual({ hit: 1, total: 15 });
  });

  it("sees an engine that writes everything in Portuguese", () => {
    const scored = score(
      two,
      "eu preciso de adiar meu reunião com o cliente",
      "Eu preciso do meu laptop hoje",
    );
    const english = scored.directions.get("pt-BR in en");
    expect(english?.outcomes.strict).toBe(1);
    expect(english?.neighbours.hit).toBe(0);
    expect(english?.falseSwitches.hit).toBeGreaterThanOrEqual(4);
    expect(scored.directions.get("en in pt-BR")?.falseSwitches.hit).toBe(0);
  });
});

describe("intervals", () => {
  it("takes percentiles by nearest rank", () => {
    expect(percentile([5, 1, 3, 2, 4], 50)).toBe(3);
    expect(percentile([5, 1, 3, 2, 4], 95)).toBe(5);
    expect(percentile([], 50)).toBeNull();
  });

  it("resamples whole recordings, reproducibly", () => {
    const even = Array.from({ length: 20 }, () => ({ hit: 8, total: 10 }));
    expect(bootstrap(even)).toEqual({ value: 0.8, low: 0.8, high: 0.8 });
    const uneven = Array.from({ length: 20 }, (_, i) => ({ hit: i % 2 ? 10 : 0, total: 10 }));
    const interval = bootstrap(uneven);
    expect(interval?.value).toBe(0.5);
    // 200 words as independent points would give about ±0.07; 20 recordings give much wider.
    expect(interval?.low).toBeLessThan(0.35);
    expect(interval?.high).toBeGreaterThan(0.65);
    expect(bootstrap(uneven)).toEqual(interval);
    expect(bootstrap([{ hit: 0, total: 0 }])).toBeNull();
  });
});

describe("latency to final", () => {
  const l = labels([
    ["en", "I need to adiar", { adiar: ["postpone"] }],
    ["en", "my meeting tomorrow"],
  ]);
  /** Every chunk is sent when it ends in the file; finals arrive at the given times. */
  const timed = (...finals: { text: string; atMs: number; abandoned?: boolean }[]) => {
    const sentAt = new Map(Array.from({ length: 1000 }, (_, f) => [f, (f + 1) * 20]));
    const results = finals.map((f) => ({ kind: "final" as const, ...f }));
    return scoreFile(l, { connectMs: 0, sentAt, results }, lexicon([l]));
  };
  const endMs = (sentence: number) =>
    Math.round((l.utterances[sentence]?.words.at(-1)?.end as number) * 1000);

  it("skips a sentence whose last word was dropped", () => {
    const result = timed(
      { text: "I need to", atMs: 9000 },
      { text: "my meeting tomorrow", atMs: 9500 },
    );
    expect(result.finalMs).toHaveLength(1);
    expect(Math.abs((result.finalMs[0] as number) - (9500 - endMs(1)))).toBeLessThan(40);
  });

  it("leaves abandoned finals out, and counts them", () => {
    const result = timed(
      { text: "I need to adiar", atMs: 9000, abandoned: true },
      { text: "my meeting tomorrow", atMs: 9500 },
    );
    expect(result.finalMs).toHaveLength(1);
    expect(result.abandoned).toEqual({ hit: 1, total: 2 });
  });
});
