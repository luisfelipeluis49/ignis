// The fixed script of the listening test (7.11): the kinds of line Ignis says. Invented lines,
// no real person. The pt-BR lines NEED HUMAN REVIEW.
import type { Language } from "../../packages/contracts/src/index.ts";

export const SCRIPT: readonly { id: string; language: Language; text: string }[] = [
  { id: "en-word", language: "en", text: "umbrella. umbrella." },
  { id: "en-sentence", language: "en", text: "Could we push the review to Thursday?" },
  {
    id: "en-practice",
    language: "en",
    text: "Good morning! Before we start the sprint review, could you tell me where the payment feature stands? I heard something might slip.",
  },
  {
    id: "en-feedback",
    language: "en",
    text: "Nice work. You explained the blocker clearly. Next time, try the word postpone.",
  },
  { id: "pt-word", language: "pt-BR", text: "guarda-chuva. guarda-chuva." },
  {
    id: "pt-sentence",
    language: "pt-BR",
    text: "Oi, eu sou a Ignis, uma assistente de inteligência artificial.",
  },
  {
    id: "pt-practice",
    language: "pt-BR",
    text: "Bom dia! Antes de começar a reunião, você pode me contar como está a entrega? Ouvi dizer que o prazo apertou.",
  },
  {
    id: "mixed",
    language: "en",
    text: "In Portuguese, deadline is prazo, and meeting is reunião.",
  },
];
