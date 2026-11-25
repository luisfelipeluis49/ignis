// The weekly digest (D-012, D-031): ISO weeks in UTC, and what one week says. Pure.
import { describe, expect, it } from "bun:test";
import { validateDigest } from "@ignis/contracts";
import type { WordCard } from "../src/memory/types.ts";
import { digest, isoWeek, weekRange } from "../src/workers/digest.ts";

const at = (iso: string) => new Date(iso);

describe("ISO weeks", () => {
  it("follows the year of the week's Thursday, with a 53rd week in 2026", () => {
    expect(isoWeek(at("2026-11-25T12:00:00Z"))).toBe("2026-W48");
    expect(isoWeek(at("2026-12-28T00:00:00Z"))).toBe("2026-W53");
    expect(isoWeek(at("2027-01-03T23:59:59Z"))).toBe("2026-W53");
    expect(isoWeek(at("2027-01-04T00:00:00Z"))).toBe("2027-W01");
  });

  it("gives Monday to Monday, and nothing for a week that does not exist", () => {
    expect(weekRange("2026-W53")).toEqual({
      start: Date.parse("2026-12-28T00:00:00Z"),
      end: Date.parse("2027-01-04T00:00:00Z"),
    });
    for (const week of ["2027-W53", "2026-W00", "2026-47", "x"]) expect(weekRange(week)).toBeNull();
  });
});

const card = (expression: string, history: [WordCard["learning_state"], string][]): WordCard => ({
  learning_event_id: "le",
  user_id: "u",
  language: "en",
  expression,
  meaning: "",
  first_signal: "code_switch",
  learning_state: history.at(-1)?.[0] ?? "DISCOVERED",
  state_history: history.map(([learning_state, at]) => ({ learning_state, at })),
  moments: 1,
  moment_segments: [],
  last_moment_at: history[0]?.[1] ?? "",
});

describe("digest", () => {
  const week = "2026-W48";
  const range = weekRange(week) as { start: number; end: number };
  const inside = "2026-11-24T10:00:00.000Z";
  const before = "2026-11-17T10:00:00.000Z";
  const moment = (session_id: string, when: string) => ({
    session_id,
    segment_id: "s",
    expression: "postpone",
    meaning: "adiar",
    language: "en" as const,
    signal: "code_switch" as const,
    heard: null,
    at: when,
  });

  it("counts the week's meetings, words and moves, without scores", () => {
    const body = digest({
      week,
      range,
      cards: [
        card("umbrella", [
          ["DISCOVERED", before],
          ["ASSISTED", inside],
        ]),
        card("postpone", [["DISCOVERED", inside]]),
        card("receipt", [["DISCOVERED", before]]),
      ],
      moments: [moment("a", inside), moment("a", inside), moment("old", before)],
      reports: [{ report_id: "r", session_id: "b", created_at: inside }],
      native_language: "pt-BR",
    });
    expect(validateDigest(body)).toBe(true);
    expect(body).toEqual({
      week,
      meetings: 2,
      words_needed: [{ expression: "postpone", meaning: "adiar", times: 2 }],
      moved: [
        { expression: "umbrella", language: "en", from: "DISCOVERED", to: "ASSISTED" },
        { expression: "postpone", language: "en", from: null, to: "DISCOVERED" },
      ],
      encouragement: 'Você usou "umbrella" com ajuda esta semana.',
    });
  });

  it("encourages in a quiet week too", () => {
    const quiet = digest({
      week,
      range,
      cards: [],
      moments: [],
      reports: [],
      native_language: "en",
    });
    expect(quiet).toMatchObject({ meetings: 0, words_needed: [], moved: [] });
    expect(quiet.encouragement).not.toBe("");
  });
});
