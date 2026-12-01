// Unit tests for live-run pacing, exponential backoff retries, error classification, latency
// measurement, and report surfacing. Zero network calls: `fetch` throws and providers are mocked.
import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Completion, Provider, Reply } from "../../../services/core/src/models/provider.ts";
import { bench } from "../src/bench.ts";
import { type Case, forModels, loadCases } from "../src/cases.ts";
import { type Items, plannedCalls, runLive } from "../src/live.ts";
import { liveReport } from "../src/report.ts";

setDefaultTimeout(30_000);

const folder = mkdtempSync(join(tmpdir(), "ignis-bench-text-live-"));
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

const escalating: Case[] = [];
for (const row of forModels(loadCases("visible"))) {
  const calls = await plannedCalls("ignis", {
    cases: { visible: [row], heldout: [] },
    talk: [],
  });
  if (calls.length === 1) {
    escalating.push(row);
    if (escalating.length === 3) break;
  }
}

const threeItems: Items = { cases: { visible: escalating, heldout: [] }, talk: [] };
const oneItem: Items = { cases: { visible: escalating.slice(0, 1), heldout: [] }, talk: [] };
const price = { input: 2, output: 10, mark: "given" as const };

function okReply(request: Completion, inputTokens = 1000, outputTokens = 20): Reply {
  const body = request.instructions.startsWith("You help people")
    ? { intervene: false, person: null, expression: null }
    : { intervene: false, confidence: 0.1 };
  return {
    ok: true,
    text: JSON.stringify(body),
    usage: { input_tokens: inputTokens, output_tokens: outputTokens },
    status: 200,
  };
}

function scriptedProvider(
  handler: (request: Completion, attemptIndex: number) => Promise<Reply> | Reply,
): { provider: Provider; attempts: () => number } {
  let count = 0;
  return {
    provider: {
      vendor: "anthropic",
      model: "claude-haiku-5-5",
      complete: async (request) => {
        const idx = count++;
        return handler(request, idx);
      },
    },
    attempts: () => count,
  };
}

describe("live pacing and retries", () => {
  it.each(["ignis", "baseline"] as const)("paces %s requests when delayMs > 0", async (mode) => {
    const sleeps: number[] = [];
    const { provider } = scriptedProvider((request) => okReply(request));
    const run = await runLive(mode, threeItems, provider, price, {
      delayMs: 25,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });
    expect(run.calls).toBe(3);
    expect(run.failed).toBe(0);
    expect(run.retries).toBe(0);
    // No delay before the first call; delayMs between each consecutive pair.
    expect(sleeps).toEqual([25, 25]);
  });

  it("enforces real elapsed pacing delay between requests", async () => {
    const timestamps: number[] = [];
    const { provider } = scriptedProvider((request) => {
      timestamps.push(performance.now());
      return okReply(request);
    });
    const run = await runLive("baseline", threeItems, provider, price, { delayMs: 25 });
    expect(run.calls).toBe(3);
    expect(timestamps).toHaveLength(3);
    const totalGap = (timestamps[2] ?? 0) - (timestamps[0] ?? 0);
    // Two 25ms pacing sleeps (>= 40ms even with timer jitter).
    expect(totalGap).toBeGreaterThanOrEqual(40);
  });

  it.each(["ignis", "baseline"] as const)(
    "recovers from transient 429, 503, and network_error replies in %s mode",
    async (mode) => {
      const sleeps: number[] = [];
      const responses: Reply[] = [
        { ok: false, failure: "http_error", status: 429, usage: {} },
        { ok: false, failure: "http_error", status: 503, usage: {} },
        { ok: false, failure: "network_error", usage: {} },
      ];
      const { provider, attempts } = scriptedProvider((request, idx) => {
        const failure = responses[idx];
        return failure ?? okReply(request, 500, 10);
      });
      const run = await runLive(mode, oneItem, provider, price, {
        maxRetries: 3,
        baseBackoffMs: 10,
        maxBackoffMs: 25,
        sleep: async (ms) => {
          sleeps.push(ms);
        },
      });
      expect(attempts()).toBe(4);
      expect(run.calls).toBe(1);
      expect(run.failed).toBe(0);
      expect(run.retries).toBe(3);
      expect(run.unmetered).toBe(0);
      expect(run.ms).toHaveLength(1);
      expect(run.usd).toBeCloseTo((500 * 2 + 10 * 10) / 1_000_000, 9);
      // Exponential backoff bounded by maxBackoffMs (25ms).
      expect(sleeps).toHaveLength(3);
      expect(sleeps[0]).toBeGreaterThanOrEqual(10);
      expect(sleeps[0]).toBeLessThanOrEqual(13);
      expect(sleeps[1]).toBeGreaterThanOrEqual(20);
      expect(sleeps[1]).toBeLessThanOrEqual(25);
      expect(sleeps[2]).toBe(25);
    },
  );

  it.each(["rate_limited", "overloaded", "ECONNRESET", "status429"] as const)(
    "retries thrown %s errors and recovers",
    async (kind) => {
      const sleeps: number[] = [];
      const { provider, attempts } = scriptedProvider((request, idx) => {
        if (idx === 0) {
          if (kind === "rate_limited") throw new Error("rate_limited");
          if (kind === "overloaded") throw new Error("overloaded");
          if (kind === "ECONNRESET")
            throw Object.assign(new Error("socket closed"), { code: "ECONNRESET" });
          throw Object.assign(new Error("too many requests"), { status: 429 });
        }
        return okReply(request);
      });
      const run = await runLive("ignis", oneItem, provider, price, {
        baseBackoffMs: 5,
        maxBackoffMs: 20,
        sleep: async (ms) => {
          sleeps.push(ms);
        },
      });
      expect(attempts()).toBe(2);
      expect(run.calls).toBe(1);
      expect(run.failed).toBe(0);
      expect(run.retries).toBe(1);
      expect(sleeps).toHaveLength(1);
    },
  );

  it("stops after maxRetries on persistent 429 failures", async () => {
    const sleeps: number[] = [];
    const { provider, attempts } = scriptedProvider(() => ({
      ok: false,
      failure: "http_error",
      status: 429,
      usage: {},
    }));
    const run = await runLive("ignis", oneItem, provider, price, {
      maxRetries: 2,
      baseBackoffMs: 10,
      maxBackoffMs: 50,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });
    expect(attempts()).toBe(3);
    expect(run.calls).toBe(1);
    expect(run.failed).toBe(1);
    expect(run.retries).toBe(2);
    expect(run.unmetered).toBe(1);
    expect(run.ms).toEqual([]);
    expect(sleeps).toHaveLength(2);
  });

  it.each([
    ["400", { ok: false, failure: "http_error", status: 400, usage: {} } as Reply],
    ["401", { ok: false, failure: "http_error", status: 401, usage: {} } as Reply],
    ["403", { ok: false, failure: "http_error", status: 403, usage: {} } as Reply],
    ["refused", { ok: false, failure: "refused", status: 200, usage: {} } as Reply],
    [
      "bad-json",
      {
        ok: true,
        text: "not-json",
        usage: { input_tokens: 100, output_tokens: 5 },
        status: 200,
      } as Reply,
    ],
    [
      "bad-schema",
      {
        ok: true,
        text: '{"wrong":true}',
        usage: { input_tokens: 100, output_tokens: 5 },
        status: 200,
      } as Reply,
    ],
  ])("never retries permanent %s failure", async (kind, reply) => {
    for (const mode of ["ignis", "baseline"] as const) {
      const sleeps: number[] = [];
      const { provider, attempts } = scriptedProvider(() => reply);
      const run = await runLive(mode, oneItem, provider, price, {
        maxRetries: 3,
        baseBackoffMs: 10,
        sleep: async (ms) => {
          sleeps.push(ms);
        },
      });
      expect(attempts()).toBe(1);
      expect(run.calls).toBe(1);
      expect(run.failed).toBe(1);
      expect(run.retries).toBe(0);
      expect(run.ms).toEqual([]);
      expect(sleeps).toEqual([]);
      if (kind === "bad-json" || kind === "bad-schema") {
        expect(run.unmetered).toBe(0);
        expect(run.usd).toBeCloseTo((100 * 2 + 5 * 10) / 1_000_000, 9);
      } else {
        expect(run.unmetered).toBe(1);
      }
    }
  });

  it("never retries thrown 401/403/SyntaxError failures", async () => {
    for (const err of [
      Object.assign(new Error("unauthorized"), { status: 401 }),
      Object.assign(new Error("forbidden"), { statusCode: 403 }),
      new SyntaxError("Unexpected token"),
    ]) {
      const sleeps: number[] = [];
      const { provider, attempts } = scriptedProvider(() => {
        throw err;
      });
      const run = await runLive("baseline", oneItem, provider, price, {
        maxRetries: 3,
        sleep: async (ms) => {
          sleeps.push(ms);
        },
      });
      expect(attempts()).toBe(1);
      expect(run.failed).toBe(1);
      expect(run.retries).toBe(0);
      expect(sleeps).toEqual([]);
    }
  });

  it.each(["ignis", "baseline"] as const)(
    "measures run.ms strictly for the final answered attempt in %s mode",
    async (mode) => {
      const { provider } = scriptedProvider(async (request, idx) => {
        if (idx < 2) {
          return { ok: false, failure: "http_error", status: 429, usage: {} };
        }
        await new Promise((resolve) => setTimeout(resolve, 12));
        return okReply(request);
      });
      const run = await runLive(mode, oneItem, provider, price, {
        maxRetries: 3,
        baseBackoffMs: 50,
        maxBackoffMs: 50,
      });
      expect(run.calls).toBe(1);
      expect(run.retries).toBe(2);
      expect(run.failed).toBe(0);
      expect(run.ms).toHaveLength(1);
      // Two 50ms backoff sleeps (>= 100ms) must NOT be included in run.ms (~12ms).
      const measured = run.ms[0] ?? 0;
      expect(measured).toBeGreaterThanOrEqual(8);
      expect(measured).toBeLessThan(45);
    },
  );

  it("surfaces retries in liveReport without leaking text or keys", () => {
    const report = liveReport({
      date: "2026-12-01",
      runs: [
        {
          mode: "ignis",
          model: "anthropic:claude-haiku-5-5",
          pairs: { visible: [], heldout: [] },
          talkCards: 0,
          calls: 10,
          failed: 1,
          retries: 4,
          late: 0,
          ms: [120, 150],
          usd: 0.0123,
          unmetered: 0,
        },
      ],
      talkAtMs: [0, 600_000],
      excluded: 0,
      estimateUsd: 0.5,
    });
    expect(report).toContain(
      "| run | calls | failed | retries | late cards | p50 ms | p95 ms | US$ |",
    );
    expect(report).toContain("| ignis anthropic:claude-haiku-5-5 | 10 | 1 | 4 | 0 |");
  });

  it("validates --delay-ms and --max-retries in bench CLI and wires defaults", async () => {
    const out = join(folder, "reports");
    const ledger = join(folder, "spend.json");
    const env = { ANTHROPIC_API_KEY: "secret-key-must-never-appear" };
    const printed: string[] = [];
    const baseArgs = [
      "--models",
      "anthropic:claude-haiku-5-5",
      "--accept-retention",
      "anthropic",
      "--out",
      out,
    ];
    const never = () => {
      throw new Error("no vendor may be created");
    };

    for (const badArgs of [
      [...baseArgs, "--delay-ms", "-1"],
      [...baseArgs, "--delay-ms", "abc"],
      [...baseArgs, "--delay-ms", ""],
      [...baseArgs, "--max-retries", "-1"],
      [...baseArgs, "--max-retries", "1.5"],
      [...baseArgs, "--max-retries", "abc"],
      [...baseArgs, "--max-retries", ""],
    ]) {
      await expect(
        bench(badArgs, { env, ledger, print: () => {}, provider: never }),
      ).rejects.toThrow(/--delay-ms|--max-retries/);
    }

    const { provider } = scriptedProvider((request) => okReply(request));
    const reportPath = await bench([...baseArgs, "--delay-ms", "0", "--max-retries", "2"], {
      env,
      ledger,
      print: (line) => {
        printed.push(line);
      },
      provider: () => provider,
    });
    const report = readFileSync(reportPath as string, "utf8");
    expect(report).toContain("| run | calls | failed | retries |");
    expect(printed.join("\n")).toContain("0 retries");
    expect(printed.join("\n")).not.toContain("secret-key-must-never-appear");
    expect(report).not.toContain("secret-key-must-never-appear");
  });
});
