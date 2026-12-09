import type { PragmaticEntry } from "../src/intelligence/index.ts";
import type { ScriptEntry } from "../src/models/scripted.ts";

export const CIRCLE = "Let us circle back on this tomorrow.";
export const CAKE = "The migration was a piece of cake.";
export const SWAMPED = "I am totally swamped this week.";

export const found = (text: string, expression: string, delay_ms = 0): ScriptEntry => ({
  text,
  explain: {
    answer: { expression, said: expression, meaning: "significado", plain: "plain words" },
    delay_ms,
    late: true,
  },
});

export const LOOK = "Thanks for raising it, we'll look into it.";
export const LOOK_ENTRY: PragmaticEntry = {
  id: "test-look",
  language: "en",
  pattern: "we'll look into it",
  expression: "we'll look into it",
  intended_meaning: { "pt-BR": "Muitas vezes não é um compromisso." },
  misread_meaning: { en: "It can be read as a commitment." },
  example: "We'll look into it.",
  status: "approved",
  reviewed_by: "test data",
  version: 1,
};

export const SCRIPT = [
  { text: LOOK, misread: { answer: { match: 0, confidence: 0.9 } } },
  found(CIRCLE, "circle back"),
  found(CAKE, "piece of cake"),
  found(SWAMPED, "swamped"),
];
