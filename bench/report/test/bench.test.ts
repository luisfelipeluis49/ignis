// Offline: an injected provider, and the ledger and output in temporary folders.
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Completion, Provider } from "../../../services/core/src/models/provider.ts";
import { type BenchOptions, bench } from "../src/bench.ts";
import { loadTranscripts } from "../src/transcripts.ts";

const MODELS = ["--models", "anthropic:claude-haiku-5-5,anthropic:claude-sonnet-5-5"];

let folder = "";
let sent: Completion[] = [];
let printed: string[] = [];

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "ignis-report-bench-"));
  sent = [];
  printed = [];
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));

const answer = JSON.stringify({
  corrections: [
    {
      n: 1,
      better: "Um, yesterday I finished the migration script.",
      mistakes: [{ kind: "grammar", topic: "verb_tense", why: "Passado." }],
    },
  ],
  went_well: ["Claro."],
  focus_next: "Passado.",
});

const options = (): BenchOptions => ({
  env: { ANTHROPIC_API_KEY: "test-key" },
  print: (line) => void printed.push(line),
  ledger: join(folder, "spend.json"),
  provider: ({ vendor, model }): Provider => ({
    vendor,
    model,
    async complete(request) {
      sent.push(request);
      return {
        ok: true,
        text: answer,
        usage: { input_tokens: 100, output_tokens: 50 },
        status: 200,
      };
    },
  }),
});

const live = () => [...MODELS, "--accept-retention", "anthropic", "--out", folder];

describe("report bake-off", () => {
  it("marks the committed transcripts as synthetic", () => {
    const { synthetic, requests } = loadTranscripts();
    expect(synthetic).toBe(true);
    expect(requests.length).toBeGreaterThanOrEqual(5);
    for (const request of requests) expect(request.sentences.length).toBeGreaterThanOrEqual(3);
  });

  it("sends nothing when estimating, over the limit or without accepting retention", async () => {
    expect(await bench([...MODELS, "--estimate"], options())).toBeNull();
    await expect(bench(MODELS, options())).rejects.toThrow("--accept-retention anthropic");
    await expect(bench([...live(), "--max-usd", "0.001"], options())).rejects.toThrow("refused");
    await expect(bench(live(), { ...options(), env: {} })).rejects.toThrow("ANTHROPIC_API_KEY");
    await expect(
      bench(["--models", "openai:x", "--accept-retention", "openai"], options()),
    ).rejects.toThrow("no price");
    expect(sent).toHaveLength(0);
    expect(existsSync(join(folder, "spend.json"))).toBe(false);
  });

  it("writes a blind grading sheet and a separate key", async () => {
    const path = (await bench(live(), options())) as string;
    const transcripts = loadTranscripts().requests.length;
    expect(sent).toHaveLength(2 * transcripts);
    const sheet = readFileSync(path, "utf8");
    expect(sheet).toContain("SYNTHETIC");
    expect(sheet).toContain("### Model B");
    expect(sheet).toContain("real mistake (y/n)");
    expect(sheet).not.toContain("claude");
    const key = JSON.parse(readFileSync(path.replace(/\.md$/, ".key.json"), "utf8"));
    expect(key.models.map((m: { label: string }) => m.label)).toEqual(["A", "B"]);
    expect(JSON.parse(readFileSync(join(folder, "spend.json"), "utf8")).totalUsd).toBeGreaterThan(
      0,
    );
  });

  it("keeps real transcripts and their sheet out of the checkout", async () => {
    const file = join(folder, "real.json");
    const line = { text: "I finish it.", words: [{ text: "I", confidence: 0.9 }] };
    const transcript = { id: "r1", learning_language: "en", native_language: "pt-BR" };
    writeFileSync(
      file,
      JSON.stringify({ synthetic: false, transcripts: [{ ...transcript, sentences: [line] }] }),
    );
    const args = [...MODELS, "--transcripts", file];
    await expect(bench(args, options())).rejects.toThrow("outside the checkout");
    const inside = new URL("../out", import.meta.url).pathname;
    await expect(bench([...args, "--out", inside], options())).rejects.toThrow("outside");
    expect(sent).toHaveLength(0);
  });
});
