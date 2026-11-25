import { describe, expect, it } from "bun:test";
import type { AsrAdapter } from "../../../services/core/src/asr/types.ts";
import { keeps, scriptedFake } from "../src/fake.ts";
import { lexicon, scoreFile } from "../src/metrics.ts";
import { runRecording, sendPlan, virtualClock } from "../src/runner.ts";
import { labels, recording } from "./helpers.ts";

const two = labels([
  ["en", "I need to adiar it", { adiar: ["postpone"] }],
  ["en", "thank you"],
]);

describe("send plan", () => {
  it("sends only speech, padded, with the padding before it in one burst", () => {
    // Speech from 0.5 s to 2.4 s, then from 4.5 s to 5.2 s.
    const plan = sendPlan(two, 400);
    const frames = plan.map((c) => c.frame);
    expect(frames[0]).toBe(10); // 200 ms: 300 ms before the speech
    expect(plan.filter((c) => c.frame <= 25).every((c) => c.dueMs === 520)).toBe(true);
    expect(plan.find((c) => c.frame === 26)?.dueMs).toBe(540);
    expect(frames).toContain(159); // 800 ms after 2.4 s
    expect(frames).not.toContain(160);
    expect(frames).not.toContain(200);
    expect(frames).toContain(210);
    expect(frames).toEqual([...new Set(frames)].sort((a, b) => a - b));
  });
});

describe("runner", () => {
  it("measures latency from the end of the last word, and the first sight of a switch word", async () => {
    const file = recording(two);
    const run = await runRecording(scriptedFake(file, { render: keeps }), file, [], virtualClock());
    expect(run.failure).toBeUndefined();
    const scored = scoreFile(two, run, lexicon([two]));
    expect(scored.finalMs).toEqual([300, 300]); // 15 chunks of 20 ms
    expect(scored.partialMs).toEqual([60]);
  });

  it("passes the language pair and the keyterms, and keeps a failure as a code only", async () => {
    const opened: unknown[] = [];
    const failing: AsrAdapter = {
      async open(pair, keyterms) {
        opened.push([pair, keyterms]);
        return {
          async send() {
            throw Object.assign(new Error("heard: adiar"), { code: "connection_lost" });
          },
          async *results() {},
          async close() {},
        };
      },
    };
    const run = await runRecording(failing, recording(two), ["Ignis"], virtualClock());
    expect(opened).toEqual([["en__pt-BR", ["Ignis"]]]);
    expect(run.failure).toBe("connection_lost");
  });
});
