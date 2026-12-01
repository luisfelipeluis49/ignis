import { describe, expect, it } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Labels, Recording } from "../src/corpus.ts";
import type { FileRun } from "../src/runner.ts";
import { tonePcm } from "../src/sample.ts";
import {
  classifyUtterance,
  loadNameVariants,
  scoreWakeword,
  wakewordBench,
} from "../src/wakeword.ts";

describe("wakeword survival (#90)", () => {
  const variants = loadNameVariants();

  it("classifies exact Ignis, accented Ígnis, listed variants, and non-matching controls", () => {
    expect(classifyUtterance("Hey Ignis, translate for us", variants)).toBe("exact");
    expect(classifyUtterance("Ígnis, traduce por favor", variants)).toBe("exact");
    expect(classifyUtterance("Agnes, can you help?", variants)).toBe("variant");
    expect(classifyUtterance("Oi Inês, pode parar", variants)).toBe("variant");
    expect(classifyUtterance("Ignes, translate", variants)).toBe("variant");
    expect(classifyUtterance("We should not ignore this", variants)).toBe("missed");
    expect(classifyUtterance("Vamos ignite o servidor", variants)).toBe("missed");
    expect(classifyUtterance("O início e inicio en la iglesia", variants)).toBe("missed");
  });

  it("scores exact, variant, missed, and false triggers across en, pt-BR, and es-419", () => {
    const labels: Labels = {
      format: "ignis-audio-labels/1",
      id: "mix",
      synthetic: true,
      languagePair: "en__es-419",
      keyterms: ["Ignis"],
      speakers: [{ id: "spk-01" }],
      utterances: [
        {
          speaker: "spk-01",
          language: "en",
          words: [
            { w: "Hey", start: 0.2, end: 0.4, lang: "en" },
            { w: "Ignis", start: 0.5, end: 0.8, lang: "en" },
            { w: "stop", start: 0.9, end: 1.1, lang: "en" },
          ],
        },
        {
          speaker: "spk-01",
          language: "pt-BR",
          words: [
            { w: "Oi", start: 2.0, end: 2.2, lang: "pt-BR" },
            { w: "Ignis", start: 2.3, end: 2.6, lang: "pt-BR" },
            { w: "traduz", start: 2.7, end: 3.0, lang: "pt-BR" },
          ],
        },
        {
          speaker: "spk-01",
          language: "es-419",
          words: [
            { w: "Hola", start: 4.0, end: 4.2, lang: "es-419" },
            { w: "Ignis", start: 4.3, end: 4.6, lang: "es-419" },
            { w: "para", start: 4.7, end: 5.0, lang: "es-419" },
          ],
        },
        {
          speaker: "spk-01",
          language: "en",
          words: [
            { w: "Do", start: 6.0, end: 6.1, lang: "en" },
            { w: "not", start: 6.2, end: 6.3, lang: "en" },
            { w: "ignore", start: 6.4, end: 6.7, lang: "en" },
          ],
        },
      ],
    };
    const recording: Recording = { labels, pcm: tonePcm(labels) };
    const run: FileRun = {
      connectMs: 12,
      sentAt: new Map([
        [54, 1100],
        [149, 3000],
        [249, 5000],
        [334, 6700],
      ]),
      results: [
        { kind: "final", text: "Hey Ignis stop", atMs: 1300 },
        { kind: "final", text: "Oi Inês traduz", atMs: 3250 },
        { kind: "final", text: "Hola it para", atMs: 5200 },
        { kind: "final", text: "Do not Agnes", atMs: 6900 },
      ],
    };

    const score = scoreWakeword(recording, run, variants);
    expect(score.trials).toBe(3);
    expect(score.exact).toBe(1);
    expect(score.variant).toBe(1);
    expect(score.missed).toBe(1);
    expect(score.negatives).toBe(1);
    expect(score.falseTriggers).toBe(1);
    expect(score.finalMs).toEqual([200, 250, 200, 200]);
    expect(score.byLanguage.en).toEqual({
      trials: 1,
      exact: 1,
      variant: 0,
      missed: 0,
      negatives: 1,
      falseTriggers: 1,
    });
    expect(score.byLanguage["pt-BR"]).toEqual({
      trials: 1,
      exact: 0,
      variant: 1,
      missed: 0,
      negatives: 0,
      falseTriggers: 0,
    });
    expect(score.byLanguage["es-419"]).toEqual({
      trials: 1,
      exact: 0,
      variant: 0,
      missed: 1,
      negatives: 0,
      falseTriggers: 0,
    });
  });

  it("runs end-to-end on the synthetic 3-language corpus and writes a privacy-safe report", async () => {
    const out = mkdtempSync(join(tmpdir(), "ignis-wake-test-"));
    try {
      const logs: string[] = [];
      const reportPath = await wakewordBench(["--out", out], {
        print: (line) => logs.push(line),
      });
      expect(reportPath).not.toBeNull();
      const markdown = readFileSync(reportPath as string, "utf8");
      expect(markdown).toContain("# Wake-word survival benchmark (#90)");
      expect(markdown).toContain("| fake | 9 | 3 (33.3%) | 6 | 9 (100.0%) | 0 | 3 | 0 |");
      expect(markdown).toContain(
        "| fake +keyterms | 9 | 9 (100.0%) | 0 | 9 (100.0%) | 0 | 3 | 0 |",
      );
      expect(markdown).toContain("| fake | en |");
      expect(markdown).toContain("| fake | pt-BR |");
      expect(markdown).toContain("| fake | es-419 |");
      expect(markdown).not.toContain("iglesia");
      expect(markdown).not.toContain("checklist");
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });
});
