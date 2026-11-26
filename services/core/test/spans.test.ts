// The hover spans of a shared line (D-016): offsets into the text, meanings in English.
import { describe, expect, it } from "bun:test";
import { buildPack } from "../src/intelligence/pack.ts";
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

const read = (text: string, culture?: Parameters<typeof lineSpans>[3]) =>
  shownSpans(lineSpans(text, "en", pack, culture)).map((s) => [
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

  it("marks an approved culture-bound expression, with English as the meaning's language", () => {
    const culture = [{ pattern: "dar um jeitinho", meaning: "find a workaround" }];
    expect(read("We can dar um jeitinho.", culture)).toEqual([
      ["dar um jeitinho", "culture", "find a workaround"],
    ]);
    const spans = shownSpans(lineSpans("The prazo is Friday.", "en", pack));
    expect(spans.map((s) => s.meaning_language)).toEqual(["en"]);
  });
});
