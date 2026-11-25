// The whole run, the spend guard and what may be printed or written.
import { describe, expect, it } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bench } from "../src/bench.ts";
import type { Recording } from "../src/corpus.ts";
import { scriptedFake } from "../src/fake.ts";
import { virtualClock } from "../src/runner.ts";
import { estimateUsd, reserve } from "../src/spend.ts";
import { labels, temporary, writeCorpus } from "./helpers.ts";

describe("spend guard", () => {
  it("estimates from price, hours and the keyterm runs", () => {
    expect(estimateUsd(["deepgram"], 3, [false, true])).toBeCloseTo(3 * (0.552 + 0.63), 6);
    expect(estimateUsd(["fake"], 3, [false])).toBe(0);
    expect(() => estimateUsd(["unknown"], 1, [false])).toThrow("no price");
  });

  it("keeps a running total and refuses to pass US$1 unless told", () => {
    const ledger = join(temporary(), "spend.json");
    expect(reserve(0.7, ["deepgram"], undefined, ledger)).toEqual({ before: 0, after: 0.7 });
    expect(() => reserve(0.4, ["deepgram"], undefined, ledger)).toThrow("refused");
    expect(JSON.parse(readFileSync(ledger, "utf8")).totalUsd).toBe(0.7);
    expect(reserve(0.4, ["deepgram"], 5, ledger).after).toBeCloseTo(1.1, 6);
    expect(() => reserve(19, ["deepgram"], 20, ledger)).toThrow("refused");
    expect(() => reserve(1, ["deepgram"], 21, ledger)).toThrow("build cap");
    expect(() => reserve(1, ["deepgram"], Number.NaN, ledger)).toThrow();
  });

  it("refuses when the total cannot be read", () => {
    const ledger = join(temporary(), "spend.json");
    writeFileSync(ledger, "{");
    expect(() => reserve(0.1, ["deepgram"], 1, ledger)).toThrow("unreadable");
  });
});

/** Words that must never be printed or written. */
const SECRET = ["zorblat", "quimvex", "frudnik", "plomgar", "vextrum", "grizzop", "Wumbleco"];
const secret = (id: string) =>
  labels(
    [
      ["en", "zorblat quimvex frudnik zorblat", { frudnik: ["plomgar"] }],
      ["pt-BR", "vextrum grizzop vextrum", { grizzop: ["plomgar"] }],
    ],
    id,
    ["Wumbleco"],
  );

describe("a run", () => {
  const setup = () => {
    const printed: string[] = [];
    const out = temporary();
    const ledger = join(out, "spend.json");
    let opened = 0;
    const options = {
      env: {},
      print: (line: string) => void printed.push(line),
      ledger,
      clock: virtualClock,
      adapter: async (engine: string, file: Recording) => {
        const fake = scriptedFake(file);
        return {
          async open(pair: string, keyterms: string[]) {
            opened++;
            if (engine === "soniox" && file.labels.id === "rec-2")
              throw new Error(`could not hear ${SECRET.join(" ")}`);
            return fake.open(pair, keyterms);
          },
        };
      },
    };
    return { printed, out, ledger, options, opened: () => opened };
  };
  const folder = writeCorpus([secret("rec-1"), secret("rec-2")]);

  it("writes a report with no transcript text, keyterms or error messages", async () => {
    const { printed, out, options } = setup();
    const argv = [folder, "--engine", "deepgram,soniox", "--out", out, "--location", "test bench"];
    const path = await bench([...argv, "--accept-retention", "deepgram,soniox"], options);
    const report = readFileSync(path as string, "utf8");
    expect(report).toContain("deepgram + keyterms");
    expect(report).toContain("No engine is recommended");
    expect(report).toContain("It cannot choose an engine");
    expect(report).toContain("Network location: test bench");
    expect(report).toContain("soniox: 1 (Error)");
    const everything = `${report}\n${printed.join("\n")}`.toLowerCase();
    for (const word of SECRET) expect(everything).not.toContain(word.toLowerCase());
    // A second report does not replace the first.
    const again = await bench([...argv, "--accept-retention", "all"], options);
    expect(again).not.toBe(path);
  });

  it("opens no connection when refused", async () => {
    const { out, ledger, options, opened } = setup();
    const base = [folder, "--engine", "deepgram", "--out", out];
    const refusals: [string[], string][] = [
      [[], "--location"],
      [["--location", "x"], "--accept-retention deepgram"],
      [["--location", "x", "--accept-retention", "all", "--max-usd", "0"], "refused"],
      [["--location", "x", "--accept-retention", "all", "--max-usd", "50"], "build cap"],
    ];
    for (const [more, message] of refusals)
      await expect(bench([...base, ...more], options)).rejects.toThrow(message);
    expect(opened()).toBe(0);
    expect(existsSync(ledger)).toBe(false);
  });

  it("counts nothing as spent when an engine cannot be created", async () => {
    const { out, ledger, options } = setup();
    const argv = [folder, "--engine", "gladia", "--out", out, "--location", "x"];
    const adapter = async () => {
      throw new Error("no key");
    };
    await expect(
      bench([...argv, "--accept-retention", "all"], { ...options, adapter }),
    ).rejects.toThrow("no key");
    expect(existsSync(ledger)).toBe(false);
  });

  it("runs the synthetic sample with the fake engine and no keys", async () => {
    const out = temporary();
    const path = await bench(["--out", out], { env: {}, print: () => {} });
    const report = readFileSync(path as string, "utf8");
    expect(report).toContain("SYNTHETIC DATA");
    expect(report).toContain("No engine is recommended");
    expect(report).toContain("not measured");
    for (const word of ["adiar", "planilha", "umbrella", "adjourn"])
      expect(report).not.toContain(word);
  });
});
