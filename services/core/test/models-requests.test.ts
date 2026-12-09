// Request formatting, normalisation, and judge candidate parsing.
import { afterEach, describe, expect, it } from "bun:test";
import { ScriptedModel } from "../src/models/scripted.ts";
import { judgeCompletion, PROMPT_VERSIONS, parseJudge } from "../src/models/tasks.ts";
import {
  cleanupServers,
  entries,
  imitation,
  JUDGE,
  model,
  SUGGEST,
  VENDORS,
  type Vendor,
  YES,
} from "./models-helpers.ts";

afterEach(cleanupServers);

describe("requests", () => {
  it("sends six sentences before, no ids, and the same context in any order", () => {
    const request = judgeCompletion(JUDGE);
    const input = JSON.parse(request.input);
    expect(input.previous).toHaveLength(6);
    expect(input.previous[0].text).toBe("line 2");
    expect(new Set(input.previous.map((s: { speaker: string }) => s.speaker))).toEqual(
      new Set(["S1", "S2"]),
    );
    expect(`${request.input}${request.context}`).not.toContain("usr_zqx");
    expect(`${request.input}${request.context}`).not.toContain("seg_1");
    const reversed = {
      languages: [...JUDGE.context.languages].reverse(),
      terms: [...JUDGE.context.terms].reverse(),
    };
    expect(judgeCompletion({ ...JUDGE, context: reversed }).context).toBe(request.context);
    expect(Object.keys(request.schema.properties)[0]).toBe("intervene");
    expect(PROMPT_VERSIONS.judge).toBe(2);
    expect(request.instructions).toContain("2–3 distinct words clearly fit");
    expect(request.instructions).toContain("Never infer");
  });

  it("normalises an answer that does not intervene", async () => {
    const [vendor] = VENDORS as [Vendor, Vendor, Vendor];
    const server = imitation(() =>
      Response.json(
        vendor.ok(
          JSON.stringify({
            ...YES,
            intervene: false,
            candidates: [{ expression: "x", meaning: "y" }],
            confidence: 0.1,
          }),
        ),
      ),
    );
    expect(await model(vendor, server.baseUrl).judge(JUDGE, 2000)).toMatchObject({
      intervene: false,
      signal: null,
      expression: null,
      candidates: null,
      confidence: 0.1,
    });
  });

  it("parses judge candidates with backward compat, promotion, dedup, cap, and rejection", async () => {
    // 1. Omitted `candidates` stays backward compatible with `candidates: null`.
    const withoutCandidates = {
      intervene: true,
      signal: "trails_off",
      owner: "speaker",
      expression: "umbrella",
      meaning: "guarda-chuva",
      language: "en",
      plain: null,
      confidence: 0.9,
    } as const;
    expect(parseJudge(JSON.stringify(withoutCandidates))).toEqual({
      value: {
        intervene: true,
        signal: "trails_off",
        owner: "speaker",
        expression: "umbrella",
        meaning: "guarda-chuva",
        language: "en",
        plain: null,
        candidates: null,
        confidence: 0.9,
      },
    });

    // 2. When `expression` is set alongside `candidates`, `candidates` is cleared to `null`.
    expect(
      parseJudge(
        JSON.stringify({
          ...withoutCandidates,
          candidates: [
            { expression: "parasol", meaning: "sombrinha" },
            { expression: "raincoat", meaning: "capa de chuva" },
          ],
        }),
      ),
    ).toEqual({
      value: { ...withoutCandidates, candidates: null },
    });

    // 3. Single valid candidate (after filtering invalid entries) promotes to `expression` + `meaning`.
    expect(
      parseJudge(
        JSON.stringify({
          intervene: true,
          signal: "restarts",
          owner: "speaker",
          expression: null,
          meaning: null,
          language: "en",
          plain: null,
          candidates: [
            { expression: " ", meaning: "vazio" },
            { expression: "  postpone  ", meaning: " adiar " },
            { expression: "delay", meaning: "" },
          ],
          confidence: 0.85,
        }),
      ),
    ).toEqual({
      value: {
        intervene: true,
        signal: "restarts",
        owner: "speaker",
        expression: "postpone",
        meaning: "adiar",
        language: "en",
        plain: null,
        candidates: null,
        confidence: 0.85,
      },
    });

    // 4. 2-3 valid candidates deduplicate by lowercase trimmed expression and cap at 3.
    const multiRaw = JSON.stringify({
      intervene: true,
      signal: "talks_around",
      owner: "speaker",
      expression: null,
      meaning: null,
      language: "en",
      plain: null,
      candidates: [
        { expression: " postpone ", meaning: " adiar " },
        { expression: "POSTPONE", meaning: "adiar de novo" },
        { expression: "defer", meaning: "postergar" },
        { expression: "reschedule", meaning: "reagendar" },
        { expression: "push back", meaning: "empurrar" },
      ],
      confidence: 0.82,
    });
    const parsedMulti = {
      intervene: true,
      signal: "talks_around" as const,
      owner: "speaker" as const,
      expression: null,
      meaning: null,
      language: "en" as const,
      plain: null,
      candidates: [
        { expression: "postpone", meaning: "adiar" },
        { expression: "defer", meaning: "postergar" },
        { expression: "reschedule", meaning: "reagendar" },
      ],
      confidence: 0.82,
    };
    expect(parseJudge(multiRaw)).toEqual({ value: parsedMulti });

    // Also passes end-to-end through a vendor adapter.
    const [vendor] = VENDORS as [Vendor, Vendor, Vendor];
    const server = imitation(() => Response.json(vendor.ok(multiRaw)));
    expect(await model(vendor, server.baseUrl).judge(JUDGE, 2000)).toEqual(parsedMulti);

    // 5. Rejects null `expression` with 0 valid candidates or non-array `candidates`.
    const noExpr = {
      intervene: true,
      signal: "trails_off",
      owner: "speaker",
      expression: null,
      meaning: null,
      language: "en",
      plain: null,
      confidence: 0.8,
    };
    expect(parseJudge(JSON.stringify({ ...noExpr, candidates: null }))).toBeNull();
    expect(parseJudge(JSON.stringify({ ...noExpr, candidates: [] }))).toBeNull();
    expect(
      parseJudge(JSON.stringify({ ...noExpr, candidates: [{ expression: "x", meaning: " " }] })),
    ).toBeNull();
    expect(parseJudge(JSON.stringify({ ...noExpr, candidates: "bad" }))).toBeNull();

    // 6. Enforces allowed CANDIDATE_SIGNALS when `expression` is null (for 1 or 2-3 candidates).
    for (const signal of ["trails_off", "talks_around", "restarts", "says_unknown"] as const) {
      expect(
        parseJudge(
          JSON.stringify({
            ...noExpr,
            signal,
            candidates: [
              { expression: "postpone", meaning: "adiar" },
              { expression: "defer", meaning: "postergar" },
            ],
          }),
        )?.value.signal,
      ).toBe(signal);
    }
    for (const signal of ["code_switch", "false_friend", "not_understood"] as const) {
      expect(
        parseJudge(
          JSON.stringify({
            ...noExpr,
            signal,
            candidates: [{ expression: "postpone", meaning: "adiar" }],
          }),
        ),
      ).toBeNull();
      expect(
        parseJudge(
          JSON.stringify({
            ...noExpr,
            signal,
            candidates: [
              { expression: "postpone", meaning: "adiar" },
              { expression: "defer", meaning: "postergar" },
            ],
          }),
        ),
      ).toBeNull();
    }
  });

  it("takes a null suggestion as an answer, not a failure", async () => {
    const [vendor] = VENDORS as [Vendor, Vendor, Vendor];
    const server = imitation(() => Response.json(vendor.ok('{"sentence":null}')));
    const lines: string[] = [];
    expect(await model(vendor, server.baseUrl, {}, lines).suggest(SUGGEST)).toBeNull();
    expect(entries(lines)[1].outcome).toBe("ok");
  });

  it("translates from its script, and nothing else", async () => {
    const model = new ScriptedModel([{ text: "Bom dia", translate: { answer: "Good morning" } }]);
    const languages = ["en", "pt-BR"] as const;
    const ask = (text: string) =>
      model.translate({ segment_id: "s", text, language: "pt-BR", languages }, 100);
    expect(await ask("bom dia!")).toBe("Good morning");
    expect(await ask("Boa noite")).toBeNull();
  });
});
