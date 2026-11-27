// The harness, not the rules: no test here asserts how well the gate does. No network: `fetch`
// throws, and the live paths run against a fake vendor.
import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Completion, Provider } from "../../../services/core/src/models/provider.ts";
import { baselineItem, parseBaseline } from "../src/baseline.ts";
import { bench } from "../src/bench.ts";
import { forModels, loadCases, loadTalk } from "../src/cases.ts";
import { estimateUsd, modelItems, plannedCalls, runLive } from "../src/live.ts";
import { priceOf } from "../src/pricing.ts";
import { bySignal, lenient, type Pair, perMeetingHour, total } from "../src/score.ts";

// Several tests replay every case more than once (each case compiles its own context pack), which
// takes seconds on a CI runner: more than the 5 s default.
setDefaultTimeout(60_000);

const folder = mkdtempSync(join(tmpdir(), "ignis-bench-text-"));
const realFetch = globalThis.fetch;
beforeAll(() => {
  globalThis.fetch = (() => {
    throw new Error("the benchmark tests must not use the network");
  }) as unknown as typeof fetch;
});
afterAll(() => {
  globalThis.fetch = realFetch;
  rmSync(folder, { recursive: true, force: true });
});

const cases = { visible: loadCases("visible"), heldout: loadCases("heldout") };
const talk = loadTalk();
const items = modelItems(cases, talk);

const expected = {
  kind: ["word_hint"],
  signal: ["says_unknown", "asks_ignis"],
  tier: [1],
  targets: ["ana"],
  language: "en",
  expression_any: ["Queue"],
};
const shown = { signal: "asks_ignis", targets: ["ana"], language: "en", expression: "queue" };

describe("scoring", () => {
  it("counts a wrong card as both false and missed", () => {
    const pairs: Pair[] = [
      { category: "asks_ignis", expected, shown },
      { category: "asks_ignis", expected, shown: { ...shown, expression: "line" } },
      { category: "says_unknown", expected, shown: null },
      { category: "quiet_serious", expected: null, shown },
    ];
    const tallies = bySignal(pairs);
    expect(tallies.get("asks_ignis")).toEqual({ tp: 1, fp: 2, fn: 1 });
    expect(tallies.get("says_unknown")).toEqual({ tp: 0, fp: 0, fn: 1 });
    expect(total(tallies)).toEqual({ tp: 1, fp: 2, fn: 2 });
  });

  it("compares with a plain prompt on word and person, or the word alone", () => {
    const other = { signal: null, targets: ["ben"], language: null, expression: "queue" };
    const pairs: Pair[] = [{ category: "asks_ignis", expected, shown: other }];
    expect(lenient(pairs, false)).toEqual({ tp: 0, fp: 1, fn: 1 });
    expect(lenient(pairs, true)).toEqual({ tp: 1, fp: 0, fn: 0 });
  });

  it("gives false interventions per meeting-hour", () => {
    expect(perMeetingHour(1, [0, 300_000, 600_000])).toBe(6);
    expect(() => perMeetingHour(0, [5])).toThrow();
  });
});

describe("baseline", () => {
  it("hides ids and maps the answer back", () => {
    const sentence = { speaker: "usr_ana", text: "x", language: "en" };
    const item = baselineItem([{ ...sentence, speaker: null }], sentence);
    expect(item.completion.input).not.toContain("usr_ana");
    const answer = { intervene: true, person: "S2", expression: "queue" };
    expect(parseBaseline(JSON.stringify(answer), item)?.targets).toEqual(["usr_ana"]);
    expect(parseBaseline('{"intervene":false}', item)).toBeNull();
    expect(parseBaseline("no", item)).toBeUndefined();
  });
});

/** Says no to everything, and counts what it was sent. */
function fakeVendor(sent: Completion[]): Provider {
  return {
    vendor: "anthropic",
    model: "claude-haiku-5-5",
    complete: async (request) => {
      sent.push(request);
      const no = request.instructions.startsWith("You help people")
        ? { intervene: false, person: null, expression: null }
        : { intervene: false, confidence: 0.1 };
      return {
        ok: true,
        text: JSON.stringify(no),
        usage: { input_tokens: 1000, output_tokens: 10 },
        status: 200,
      };
    },
  };
}

const price = { input: 1, output: 2, mark: "given" as const };

describe("model runs", () => {
  it("leave out scripted_only cases", () => {
    const all = [...cases.visible, ...cases.heldout];
    expect(all.some((row) => row.tags.includes("scripted_only"))).toBe(true);
    expect(forModels(all).some((row) => row.tags.includes("scripted_only"))).toBe(false);
    expect(items.cases.heldout).toEqual(forModels(cases.heldout));
  });

  it("send every item in the baseline and only escalated ones as judge", async () => {
    const count = items.cases.visible.length + items.cases.heldout.length + talk.length;
    expect(await plannedCalls("baseline", items)).toHaveLength(count);
    const judged = await plannedCalls("ignis", items);
    expect(judged.length).toBeGreaterThan(0);
    expect(judged.length).toBeLessThan(count);
  });

  it.each(["ignis", "baseline"] as const)("run %s as planned and meter it", async (mode) => {
    const sent: Completion[] = [];
    const run = await runLive(mode, items, fakeVendor(sent), price);
    const planned = await plannedCalls(mode, items);
    expect(sent).toHaveLength(planned.length);
    expect(run.calls).toBe(planned.length);
    expect(run.failed).toBe(0);
    expect(run.usd).toBeCloseTo((planned.length * 1020) / 1_000_000, 6);
    expect(estimateUsd(planned, price)).toBeGreaterThan(run.usd);
  });

  it("count a call with no valid answer as failed, not as a no", async () => {
    const vendor = fakeVendor([]);
    vendor.complete = async () => ({ ok: false, failure: "http_error", usage: {} });
    const run = await runLive("ignis", items, vendor, price);
    expect(run.failed).toBe(run.calls);
    expect(run.unmetered).toBe(run.calls);
  });

  it("have no price for a model nobody listed", () => {
    expect(priceOf("openai", "some-model")).toBeNull();
    expect(priceOf("google", "gemini-3.5-flash-lite")).toBeNull();
    expect(priceOf("anthropic", "claude-haiku-5-5")?.input).toBe(0.1);
  });
});

describe("the command", () => {
  const out = join(folder, "reports");
  const ledger = join(folder, "spend.json");
  const quiet = () => {};
  const live = ["--models", "anthropic:claude-haiku-5-5", "--out", out];
  const env = { ANTHROPIC_API_KEY: "not-a-key" };
  const never = () => {
    throw new Error("no vendor may be created");
  };

  it("runs offline by default, keys or not, and keeps the splits apart", async () => {
    const path = await bench(["--out", out], { env, print: quiet, provider: never });
    const report = readFileSync(path as string, "utf8");
    expect(path).toEndWith("-text.md");
    expect(report).toContain("**The data are synthetic.**");
    expect(report).toContain("measure the rules");
    expect(report).toContain(`## Visible cases (${cases.visible.length})`);
    expect(report).toContain(`## Held-out cases (${cases.heldout.length})`);
    expect(report).toContain("**Not run (needs a live model).**");
    expect(report).toContain("**false alerts on near-misses 0/29**");
    expect(report).toContain("alerts where expected 40/40");
    // No sentence text.
    for (const row of [...cases.visible, ...cases.heldout]) expect(report).not.toContain(row.text);
  });

  it("only estimates when asked, and needs no key for it", async () => {
    const printed: string[] = [];
    const print = (line: string) => void printed.push(line);
    const options = { env: {}, print, ledger, provider: never };
    expect(await bench([...live, "--estimate"], options)).toBeNull();
    expect(printed.join("\n")).toContain("estimated cost of this run");
    expect(existsSync(ledger)).toBe(false);
  });

  it("refuses without accepted retention, a key or room in the budget", async () => {
    const options = { env, print: quiet, ledger, provider: never };
    const accept = ["--accept-retention", "anthropic"];
    await expect(bench(live, options)).rejects.toThrow("retain");
    await expect(bench([...live, ...accept], { ...options, env: {} })).rejects.toThrow(
      "ANTHROPIC_API_KEY",
    );
    const fake = { ...options, provider: () => fakeVendor([]) };
    await expect(bench([...live, ...accept, "--max-usd", "0.001"], fake)).rejects.toThrow(
      "refused",
    );
    await expect(bench([...live, ...accept, "--max-usd", "21"], fake)).rejects.toThrow("cap");
    expect(existsSync(ledger)).toBe(false);
  });

  it("prints the estimate, records it in the ledger, then calls", async () => {
    const events: string[] = [];
    const provider = fakeVendor([]);
    const { complete } = provider;
    provider.complete = (request, signal) => {
      if (!events.includes("call")) {
        events.push("call");
        expect(existsSync(ledger)).toBe(true);
      }
      return complete(request, signal);
    };
    const path = await bench(
      [...live, "--baseline", "anthropic:claude-haiku-5-5", "--accept-retention", "anthropic"],
      { env, ledger, provider: () => provider, print: (line) => void events.push(line) },
    );
    const estimated = events.findIndex((e) => e.startsWith("estimated cost of this run"));
    expect(estimated).toBeGreaterThanOrEqual(0);
    expect(estimated).toBeLessThan(events.indexOf("call"));
    expect(JSON.parse(readFileSync(ledger, "utf8")).totalUsd).toBeGreaterThan(0);
    const report = readFileSync(path as string, "utf8");
    expect(path).toEndWith("-text-bakeoff.md");
    expect(report).toContain("baseline anthropic:claude-haiku-5-5");
    expect(report).toContain("time to first token is **not measured**");
  });
});
