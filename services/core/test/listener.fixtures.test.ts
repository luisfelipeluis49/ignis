// Listener help's rules (7.6) over bench/fixtures/listener: synthetic sentences written by an
// agent, the Portuguese not reviewed by a person. `answer` is what the fake model finds; whether a
// real model finds it is for a bake-off.
import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Language } from "@ignis/contracts";
import {
  buildPack,
  explanationFromGlossary,
  explanationFromModel,
  type GlossaryTerm,
  looksForListenerHelp,
  type Participant,
} from "../src/intelligence/index.ts";

interface Row {
  id: string;
  direction: "en" | "pt";
  polarity: "positive" | "near_miss";
  listener_native: Language;
  text: string;
  terms: Pick<GlossaryTerm, "surface" | "language" | "kind" | "meaning">[];
  answer: { expression: string; said: string; meaning: string; plain: string } | null;
  expect: { expression: string; signal: "term" | "idiom" } | null;
}

const FILE = join(import.meta.dir, "../../../bench/fixtures/listener/idioms.jsonl");
const rows: Row[] = readFileSync(FILE, "utf8")
  .trimEnd()
  .split("\n")
  .map((line) => JSON.parse(line));

function run(row: Row) {
  const listener: Participant = {
    user_id: "usr_listener",
    display_name: "Sam",
    native_language: row.listener_native,
    learning_language: row.listener_native === "en" ? "pt-BR" : "en",
    on_ignis: true,
  };
  const pack = buildPack({
    company_id: "cmp",
    session_id: "ses",
    participants: [listener],
    languages: ["en", "pt-BR"],
    terms: row.terms.map((t) => ({
      ...t,
      normalized: t.surface.toLowerCase(),
      meaning_language: row.listener_native,
      plain: null,
    })),
  });
  const language: Language = row.direction === "en" ? "en" : "pt-BR";
  const sentence = { text: row.text, language, words: [] };
  if (!looksForListenerHelp(sentence, listener, pack, [])) return null;
  const known = explanationFromGlossary(sentence, listener, pack, new Set());
  if (known) return known;
  return row.answer && explanationFromModel(row.answer, sentence, listener, pack, new Set());
}

describe("listener help fixtures", () => {
  it("have at least five cards and five near-misses in each direction", () => {
    for (const direction of ["en", "pt"])
      for (const polarity of ["positive", "near_miss"])
        expect(
          rows.filter((r) => r.direction === direction && r.polarity === polarity).length,
        ).toBeGreaterThanOrEqual(5);
  });

  for (const row of rows)
    it(row.id, () => {
      const found = run(row);
      const got = found && {
        expression: found.expression,
        signal: found.source === "glossary" ? "term" : "idiom",
      };
      expect(got).toEqual(row.expect);
    });
});
