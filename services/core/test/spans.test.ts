// The hover spans of a shared line (D-016): offsets into the text, meanings in English.
import { describe, expect, it } from "bun:test";
import { buildPack } from "../src/intelligence/pack.ts";
import { lineSpans } from "../src/intelligence/spans.ts";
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
  lineSpans(text, "en", pack, culture).map((s) => [text.slice(s.start, s.end), s.kind, s.meaning]);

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

  it("leaves out words used as is, names and meanings not in English", () => {
    expect(read("We deploy for Orion near Praia do Campeche.")).toEqual([]);
  });

  it("marks an approved culture-bound expression, with English as the meaning's language", () => {
    const culture = [{ pattern: "dar um jeitinho", meaning: "find a workaround" }];
    expect(read("We can dar um jeitinho.", culture)).toEqual([
      ["dar um jeitinho", "culture", "find a workaround"],
    ]);
    const spans = lineSpans("The prazo is Friday.", "en", pack);
    expect(spans.map((s) => s.meaning_language)).toEqual(["en"]);
  });
});
