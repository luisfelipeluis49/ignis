// The hover spans of a shared line (D-016): offsets into the text, meanings in English.
import { describe, expect, it } from "bun:test";
import { buildPack } from "../src/intelligence/pack.ts";
import { entryKey, type PragmaticEntry } from "../src/intelligence/pragmatics.ts";
import { lineSpans, shownSpans } from "../src/intelligence/spans.ts";
import type { GlossaryTerm } from "../src/intelligence/types.ts";

const term = (surface: string, kind: GlossaryTerm["kind"], meaning: string): GlossaryTerm => ({
  surface,
  normalized: surface.toLowerCase(),
  language: "en",
  kind,
  meaning,
  meaning_language: "en",
  plain: null,
});

const pack = buildPack({
  company_id: "c",
  session_id: "",
  participants: [],
  languages: ["en", "pt-BR"],
  terms: [
    term("Zephyr", "product", "the new billing system"),
    term("circle back", "idiom", "return to the subject"),
    term("deploy", "used_as_is", "release"),
    { ...term("Orion", "client", "um cliente"), meaning_language: "pt-BR" },
  ],
});

const read = (text: string) =>
  shownSpans(lineSpans(text, "en", pack)).map((s) => [
    text.slice(s.start, s.end),
    s.kind,
    s.meaning,
  ]);

describe("lineSpans", () => {
  it("marks company terms, idioms and switches where they stand in the text", () => {
    expect(read("I need to adiar... the Zephyr reunião, then circle back.")).toEqual([
      ["adiar", "switch", "postpone"],
      ["Zephyr", "term", "the new billing system"],
      ["reunião", "switch", "meeting"],
      ["circle back", "idiom", "return to the subject"],
    ]);
    expect(read("I forgot my guarda-chuva.")).toEqual([["guarda-chuva", "switch", "umbrella"]]);
  });

  it("leaves out words used as is and names", () => {
    expect(read("We deploy near Praia do Campeche.")).toEqual([]);
  });

  it("shows English, or the reader's translation language, else what there is", () => {
    const spans = lineSpans("The Orion prazo.", "en", pack);
    const shown = (into?: "pt-BR") =>
      shownSpans(spans, into).map((s) => [s.meaning, s.meaning_language]);
    expect(shown()).toEqual([
      ["um cliente", "pt-BR"],
      ["deadline", "en"],
    ]);
    // "prazo" is the reader's own word: its English meaning stays.
    expect(shown("pt-BR")).toEqual(shown());
    const english = lineSpans("O deadline é amanhã.", "pt-BR", pack);
    expect(shownSpans(english)).toEqual([]);
    expect(shownSpans(english, "pt-BR").map((s) => s.meaning_language)).toEqual(["pt-BR"]);
  });

  const jeitinho: PragmaticEntry = {
    id: "test-jeitinho",
    language: "pt-BR",
    pattern: "(dar|dá) um (jeito|jeitinho)",
    expression: "dar um jeitinho",
    intended_meaning: { en: "Often means a workaround.", "pt-BR": "Muitas vezes é uma saída." },
    misread_meaning: { en: "It can be read as a guarantee." },
    example: "A gente dá um jeitinho.",
    status: "approved",
    reviewed_by: "test data",
    version: 2,
  };
  const line = "A gente dá um jeitinho.";
  const current = new Set([entryKey(jeitinho)]);

  it("marks an approved culture-bound expression of the line's language", () => {
    const spans = lineSpans(line, "pt-BR", pack, [jeitinho]);
    expect(shownSpans(spans, "en", current)).toMatchObject([
      { kind: "culture", meaning: "Often means a workaround.", meaning_language: "en" },
    ]);
    expect(shownSpans(spans, "pt-BR", current)).toMatchObject([
      { kind: "culture", meaning: "Muitas vezes é uma saída.", meaning_language: "pt-BR" },
    ]);
    expect(lineSpans(line, "en", pack, [jeitinho]).filter((s) => s.kind === "culture")).toEqual([]);
  });

  it("never marks a draft, nor shows a span of an entry no longer approved as it was", () => {
    for (const unreviewed of [{ status: "draft" as const }, { reviewed_by: "" }])
      expect(lineSpans(line, "pt-BR", pack, [{ ...jeitinho, ...unreviewed }])).toEqual([]);
    const spans = lineSpans(line, "pt-BR", pack, [jeitinho]);
    expect(shownSpans(spans)).toEqual([]);
    const raised = new Set([entryKey({ ...jeitinho, version: 3 })]);
    expect(shownSpans(spans, "en", raised)).toEqual([]);
  });
});
