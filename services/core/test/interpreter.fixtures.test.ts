// Every phrase of AGENTS.md 7.9 and its near-misses, in both languages, and the direction guess.
import { describe, expect, it } from "bun:test";
import { sessionPack } from "../src/gateway/participants.ts";
import { gate } from "../src/intelligence/gate.ts";
import {
  asksForAWord,
  guessLanguage,
  INTERPRETER_DATA,
  interpreterCommand,
} from "../src/intelligence/index.ts";

const pack = sessionPack(
  "cmp",
  "ses",
  { user_id: "usr_ana", display_name: "Ana", native_language: "pt-BR", learning_language: "en" },
  [],
);

const heard = (text: string, followUp = false, participantNames: string[] = []) =>
  interpreterCommand(text, { nameVariants: pack.name_variants, participantNames, followUp });

const ON = {
  en: [
    "Ignis, translate for us",
    "Ignis, can you translate?",
    "Ignis, speak for me",
    "Hey Ignis, could you translate for us, please?",
    "Agnes, translate for us.",
    "Can you translate, Ignis?",
    "Ignis, why don't you translate for us?",
    "Okay everyone. Ignis, start translating.",
  ],
  "pt-BR": [
    "Oi Ignis, traduz pra gente",
    "Ignis, você pode traduzir?",
    "Ignis, fala por mim",
    "Inês, traduz pra gente.",
    "Ignis, voce pode traduzir para nos?",
    "Ignis, pode traduzir, por favor?",
    "Ignis, traduz aí pra gente",
  ],
};

const OFF = {
  en: [
    "Ignis, stop",
    "Stop, Ignis",
    "Ignis, I'll speak myself",
    "Ignis, don't translate",
    "Agnes, stop.",
    "Iggy, you can stop now.",
    "Ignis, you don't need to translate",
    "Ignis, stop translating.",
    "Ignis, can you not translate?",
    "That was great. Ignis, stop.",
    "Stop, Agnes",
    "Ignis, don't speak for me",
    "Ignis, don't translate for us",
  ],
  "pt-BR": [
    "Ignis, pode parar",
    "Ignis, para",
    "Ignis, chega",
    "Inês, pode parar.",
    "Ignis, não traduz",
    "Ignis, não precisa mais traduzir",
    "Ignis, para de traduzir",
    "Ignis, já chega, obrigado",
    "Para, Ignis",
    "Chega, Ignis",
    "Ignis, não fala por mim",
    "Ignis, não traduz pra gente",
  ],
};

/** No command at all. */
const NEITHER = {
  en: [
    "Can you translate?",
    "Translate for us, please",
    "Ignis, can you translate fila?",
    "Ignis, translate this contract for the client",
    "Ignis, can you speak?",
    "I asked Ignis to translate for us yesterday",
    "Ignis, where do we stop the sprint review?",
    "We should stop here",
    "Ben, can you translate for us?",
    "I don't want to translate the whole deck",
  ],
  "pt-BR": [
    "Ignis, quando chega o relatório?",
    "Ignis, para quem é essa planilha?",
    "Pode parar",
    "Traduz pra gente",
    "Ignis, você pode traduzir fila?",
    "Ignis, fala com o cliente amanhã",
    "Eu pedi pro Ignis traduzir pra gente",
    "Isso é para o time",
    "Ignis, me ajuda?",
  ],
};

describe("interpreter mode phrases (7.9)", () => {
  for (const [language, list] of Object.entries(ON))
    it.each(list)(`on (${language}): %s`, (text) => {
      expect(heard(text)).toMatchObject({ command: "on", language, named: true });
    });

  for (const [language, list] of Object.entries(OFF))
    it.each(list)(`off (${language}): %s`, (text) => {
      expect(heard(text)).toMatchObject({ command: "off", named: true });
    });

  for (const [language, list] of Object.entries(NEITHER))
    it.each(list)(`neither (${language}): %s`, (text) => {
      expect(heard(text).command).toBeNull();
    });

  it("takes a short request right after a sentence with the name, and only then", () => {
    const first = heard("Ignis, me ajuda?");
    expect(first).toMatchObject({ command: null, followUp: true });
    expect(heard("Traduzir pra gente?", first.followUp).command).toBe("on");
    expect(heard("Can you translate?", true).command).toBe("on");
    expect(heard("Ignis, me ajuda? Traduzir pra gente?").command).toBe("on");
    expect(heard("O contrato precisa ser traduzido", true).command).toBeNull();
    // Without the name only the request counts: nothing stops by itself.
    expect(heard("Pode parar", true).command).toBeNull();
    expect(heard("Anyway", true).followUp).toBe(false);
  });

  it("lets a participant's name win over a variant, for asking but not for stopping", () => {
    expect(heard("Inês, traduz pra gente", false, ["Inês Souza"]).command).toBeNull();
    expect(heard("Inês, pode parar", false, ["Inês Souza"]).command).toBe("off");
    expect(heard("Ignis, traduz pra gente", false, ["Inês Souza"]).command).toBe("on");
  });

  it("recognises its own way out in the confirmation of each language", () => {
    for (const data of Object.values(INTERPRETER_DATA)) {
      const wayOut = data.confirmation.slice(data.confirmation.lastIndexOf("Ignis,"));
      expect(heard(wayOut).command).toBe("off");
      // The whole line is no command, so its echo is none either.
      expect(heard(data.confirmation).command).toBeNull();
      expect(heard(data.greeting).command).toBeNull();
    }
  });

  it("answers a word asked for with 'translate', instead of turning on", () => {
    const text = "Ignis, can you translate fila?";
    expect(asksForAWord(text, pack)).toBe(true);
    const result = gate(
      {
        segment_id: "s",
        session_id: "ses",
        source: "mic",
        user_id: "usr_ana",
        speaker_label: "usr_ana",
        final: true,
        text,
        language: "en",
        words: [],
        silence_ms: 0,
      },
      pack,
    );
    expect(result).toMatchObject({
      action: "FIRE",
      card: { kind: "asked_answer", signal: "asks_ignis", expression: "queue" },
    });
    // Only after the name: a request to a colleague is not a question about a word.
    expect(asksForAWord("Ben, can you translate the report?", pack)).toBe(false);
  });

  it("guesses the direction from function words, or keeps the recogniser's", () => {
    expect(guessLanguage("Nós vamos enviar o relatório para o cliente", "en")).toBe("pt-BR");
    expect(guessLanguage("We will send the report to the client", "pt-BR")).toBe("en");
    expect(guessLanguage("Ok, deploy", "pt-BR")).toBe("pt-BR");
  });
});
