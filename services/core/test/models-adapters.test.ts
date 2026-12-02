// The model adapters against local imitations of the vendors.
import { afterEach, describe, expect, it } from "bun:test";
import { eventually } from "./helpers.ts";
import {
  after,
  cleanupServers,
  EXPLAIN,
  entries,
  imitation,
  JUDGE,
  KEY,
  model,
  SENTINEL,
  type Seen,
  SUGGEST,
  VENDORS,
  type Vendor,
  YES,
} from "./models-helpers.ts";

afterEach(cleanupServers);

describe.each(VENDORS)("$name adapter", (vendor) => {
  it("translates a sentence, logging none of it", async () => {
    const server = imitation(() => Response.json(vendor.ok('{"translation":"Bom dia"}')));
    const lines: string[] = [];
    const request = {
      segment_id: "seg_4",
      text: `Good morning ${SENTINEL}`,
      language: "en" as const,
      languages: ["en", "pt-BR"] as const,
    };
    const result = await model(vendor, server.baseUrl, {}, lines).translate(request, 2000);
    expect(result).toBe("Bom dia");
    const sent = JSON.stringify(server.requests[0]?.body);
    expect(sent).toContain(SENTINEL);
    expect(sent).toContain("guessed_language");
    expect(sent).not.toContain("seg_4");
    expect(entries(lines)[0]).toMatchObject({ task: "translate", outcome: "ok" });
    expect(lines.join()).not.toContain(SENTINEL);
  });

  it("sends a structured request and reads the answer and the tokens", async () => {
    const server = imitation(() => Response.json(vendor.ok(JSON.stringify(YES))));
    const lines: string[] = [];
    const result = await model(vendor, server.baseUrl, {}, lines).judge(JUDGE, 2000);
    expect(result).toEqual(YES as never);
    const [seen] = server.requests;
    vendor.check(seen as Seen, vendor.model);
    const [call, summary] = entries(lines);
    expect(call).toMatchObject({
      event: "model_call",
      task: "judge",
      vendor: vendor.name,
      model: vendor.model,
      role: "primary",
      outcome: "ok",
      status: 200,
      segment_id: "seg_1",
      input_tokens: 100,
      output_tokens: 5,
      cache_read_tokens: 90,
    });
    expect(summary).toMatchObject({ event: "model_result", outcome: "ok", vendor: vendor.name });
    expect(lines.join("")).not.toContain("zqx");
    expect(lines.join("")).not.toContain("umbrella");
  });

  it("answers explain and suggest", async () => {
    const server = imitation((seen) => {
      const wantsExplain = JSON.stringify(seen.body).includes("listener_native_language");
      const answer = wantsExplain
        ? { meaning: "voltar ao assunto", plain: "return to it later" }
        : { sentence: "I forgot my umbrella." };
      return Response.json(vendor.ok(JSON.stringify(answer)));
    });
    const subject = model(vendor, server.baseUrl, { now: () => 0, newId: (p) => `${p}_1` });
    expect(await subject.explain(EXPLAIN, 2000)).toEqual({
      intervention_id: "int_1",
      kind: "listener_explain",
      signal: "idiom",
      targets: [],
      expression: "circle back",
      meaning: "voltar ao assunto",
      language: "en",
      plain: "return to it later",
      meaning_source: "model",
      example: null,
      said: null,
      candidates: null,
      tier: 2,
      expires_at: "1970-01-01T00:00:08.000Z",
    });
    expect(await subject.suggest(SUGGEST)).toBe("I forgot my umbrella.");
  });

  it.each([
    ["refused", () => Response.json(vendor.refused)],
    ["truncated", () => Response.json(vendor.truncated)],
    ["invalid_output", () => Response.json(vendor.ok("not json"))],
    ["invalid_output", () => Response.json(vendor.ok(JSON.stringify({ ...YES, signal: "x" })))],
    ["invalid_output", () => Response.json(vendor.ok(JSON.stringify({ ...YES, confidence: 7 })))],
    ["invalid_output", () => new Response("<html>")],
    ["http_error", () => new Response(`bad ${SENTINEL} ${KEY}`, { status: 429 })],
    [
      "network_error",
      () => new Response(null, { status: 302, headers: { location: "http://127.0.0.1:1/" } }),
    ],
  ])("gives null when the answer is %s", async (outcome, behaviour) => {
    const server = imitation(behaviour);
    const lines: string[] = [];
    expect(await model(vendor, server.baseUrl, {}, lines).judge(JUDGE, 2000)).toBeNull();
    expect(entries(lines)[0].outcome).toBe(outcome);
    expect(entries(lines)[1]).toMatchObject({ event: "model_result", outcome: "failed" });
    expect(lines.join("")).not.toContain("zqx");
  });

  it("gives up at the deadline and aborts the request", async () => {
    const server = imitation(after(1000, () => Response.json(vendor.ok(JSON.stringify(YES)))));
    const lines: string[] = [];
    const started = performance.now();
    expect(await model(vendor, server.baseUrl, {}, lines).judge(JUDGE, 80)).toBeNull();
    expect(performance.now() - started).toBeLessThan(500);
    await eventually(() => expect(server.requests[0]?.aborted).toBe(true));
    await eventually(() => expect(lines).toHaveLength(2));
    expect(entries(lines).map((entry) => entry.outcome)).toEqual(["timeout", "timeout"]);
  });
});

describe("explanations and finish reasons", () => {
  const [, google] = VENDORS as [Vendor, Vendor, Vendor];

  it("keeps the company's meaning over the model's", async () => {
    const answer = JSON.stringify({ meaning: "the model's", plain: "later" });
    const server = imitation(() => Response.json(google.ok(answer)));
    const request = { ...EXPLAIN, glossary_meaning: "the company's" };
    const card = await model(google, server.baseUrl).explain(request, 2000);
    expect(card).toMatchObject({ signal: "term", meaning: "the company's", plain: "later" });
  });

  it.each([
    ["SAFETY", "refused"],
    ["OTHER", "invalid_output"],
    ["MALFORMED_RESPONSE", "invalid_output"],
  ])("reads Gemini's %s as %s", async (finishReason, outcome) => {
    const server = imitation(() => Response.json({ candidates: [{ finishReason }] }));
    const lines: string[] = [];
    await model(google, server.baseUrl, {}, lines).judge(JUDGE, 2000);
    expect(entries(lines)[0].outcome).toBe(outcome);
  });
});
