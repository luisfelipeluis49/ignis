// Intelligence recovery rules: mis-tagged sentences, phonetic skeletons, false friends and asking patterns.
import { describe, expect, it } from "bun:test";
import { decide, gate, spokenLanguage } from "../src/intelligence/index.ts";
import { context, sentence, shared, update } from "./intelligence-helpers.ts";

describe("decide", () => {
  it("recovers mis-tagged English sentences, adia, planilla, and guada chuva", () => {
    const misTaggedPlanilha = sentence("Can you send me the planilha?", { language: "pt-BR" });
    expect(misTaggedPlanilha.gate).toMatchObject({
      action: "FIRE",
      card: { signal: "code_switch", expression: "spreadsheet", said: "planilha" },
    });
    expect(decide(misTaggedPlanilha, null, context())[0]?.card).toMatchObject({
      targets: ["usr_ana"],
      expression: "spreadsheet",
    });

    const misTaggedDesconto = sentence("They asked me for a desconto.", { language: "pt-BR" });
    expect(misTaggedDesconto.gate).toMatchObject({
      action: "FIRE",
      card: { signal: "code_switch", expression: "discount", said: "desconto" },
    });

    const genuinePt = update("Eu esqueci meu umbrella no escritório.", { language: "en" });
    expect(spokenLanguage(genuinePt.text, "en", shared)).toBe("pt-BR");
    expect(gate(genuinePt, shared).action).not.toBe("FIRE");

    expect(gate(update("I need to adia my meeting tomorrow."), shared)).toMatchObject({
      action: "FIRE",
      card: { signal: "code_switch", expression: "postpone", said: "adia" },
    });

    expect(gate(update("Can you send me the planilla?"), shared)).toMatchObject({
      action: "FIRE",
      card: { signal: "code_switch", expression: "spreadsheet", said: "planilla" },
    });
    expect(gate(update('She said "planilla" once.'), shared).action).not.toBe("FIRE");
    expect(gate(update("I checked Planilla yesterday."), shared).action).not.toBe("FIRE");

    expect(gate(update("I forgot my guada chuva at the office."), shared)).toMatchObject({
      action: "FIRE",
      card: { signal: "code_switch", expression: "umbrella", said: "guada chuva" },
    });
    expect(gate(update("There is heavy chuva outside."), shared)).toMatchObject({
      action: "FIRE",
      card: { signal: "code_switch", expression: "rain", said: "chuva" },
    });

    const lowConf = (word: string, confidence: number) =>
      update(`I need to ${word} my meeting.`, {
        words: [
          { text: "I", confidence: 1, startMs: 0, endMs: 100 },
          { text: "need", confidence: 1, startMs: 100, endMs: 200 },
          { text: "to", confidence: 1, startMs: 200, endMs: 300 },
          { text: word, confidence, startMs: 300, endMs: 500 },
          { text: "my", confidence: 1, startMs: 500, endMs: 600 },
          { text: "meeting.", confidence: 1, startMs: 600, endMs: 800 },
        ],
      });
    expect(gate(lowConf("ajar", 0.72), shared)).toEqual({
      action: "ESCALATE",
      reason: "other_language",
    });
    // Infinitive "to + ajar" escalates even at high confidence, while literal "was ajar" drops.
    expect(gate(lowConf("ajar", 0.99), shared)).toEqual({
      action: "ESCALATE",
      reason: "other_language",
    });
    expect(
      gate(
        update("The door was ajar yesterday.", {
          words: [
            { text: "The", confidence: 1, startMs: 0, endMs: 100 },
            { text: "door", confidence: 1, startMs: 100, endMs: 200 },
            { text: "was", confidence: 1, startMs: 200, endMs: 300 },
            { text: "ajar", confidence: 0.99, startMs: 300, endMs: 500 },
            { text: "yesterday.", confidence: 1, startMs: 500, endMs: 700 },
          ],
        }),
        shared,
      ),
    ).toEqual({ action: "DROP" });

    // PT->EN phonetic skeleton rescues "guadashuva" and "guardachuva" in Tier 1.
    expect(gate(update("I forgot my guadashuva at the office."), shared)).toMatchObject({
      action: "FIRE",
      card: { signal: "code_switch", expression: "umbrella", said: "guadashuva" },
    });
    expect(gate(update("I forgot my guardachuva at the office."), shared)).toMatchObject({
      action: "FIRE",
      card: { signal: "code_switch", expression: "umbrella", said: "guardachuva" },
    });

    // Wrong per-word pt-BR tags on English function words do not suppress desconto via inForeignRun.
    expect(
      gate(
        update("They asked me for a desconto.", {
          language: "pt-BR",
          words: ["They", "asked", "me", "for", "a", "desconto."].map((text, i) => ({
            text,
            language: "pt-BR",
            confidence: 0.95,
            startMs: i * 200,
            endMs: i * 200 + 180,
          })),
        }),
        shared,
      ),
    ).toMatchObject({
      action: "FIRE",
      card: { signal: "code_switch", expression: "discount", said: "desconto" },
    });

    // Open-vocabulary OOV PT word outside CONCEPTS escalates even at high confidence,
    // while common English words at 0.70 stay DROP (and escalate only below 0.60).
    expect(
      gate(
        update("We need to issue an estorno today.", {
          words: ["We", "need", "to", "issue", "an", "estorno", "today."].map((text, i) => ({
            text,
            language: "en",
            confidence: 0.95,
            startMs: i * 200,
            endMs: i * 200 + 180,
          })),
        }),
        shared,
      ),
    ).toEqual({ action: "ESCALATE", reason: "other_language" });
    expect(gate(lowConf("adjust", 0.7), shared)).toEqual({ action: "DROP" });
    expect(gate(lowConf("adjust", 0.55), shared)).toEqual({
      action: "ESCALATE",
      reason: "other_language",
    });

    const tier2Switch = decide(
      sentence("I need to ajar my meeting."),
      {
        intervene: true,
        signal: "code_switch",
        owner: "speaker",
        expression: "postpone",
        meaning: "adiar",
        language: "en",
        plain: null,
        confidence: 0.9,
      },
      context(),
    );
    expect(tier2Switch[0]?.card).toMatchObject({
      kind: "word_hint",
      signal: "code_switch",
      expression: "postpone",
      tier: 2,
      targets: ["usr_ana"],
    });
  });

  it("catches false friends and asking patterns without false-firing on ordinary uses", () => {
    expect(gate(update("I will attend the phone."), shared)).toMatchObject({
      action: "FIRE",
      card: { signal: "false_friend", expression: "answer", meaning: "atender", said: "attend" },
    });
    expect(gate(update("I will assist the meeting tomorrow."), shared)).toMatchObject({
      action: "FIRE",
      card: { signal: "false_friend", expression: "attend", meaning: "assistir", said: "assist" },
    });
    expect(gate(update("Let me resume the report."), shared)).toMatchObject({
      action: "FIRE",
      card: { signal: "false_friend", expression: "summarize", meaning: "resumir", said: "resume" },
    });
    expect(gate(update("I have a compromise tomorrow."), shared)).toMatchObject({
      action: "FIRE",
      card: {
        signal: "false_friend",
        expression: "appointment",
        meaning: "compromisso",
        said: "compromise",
      },
    });

    expect(gate(update("How do you call this in English?"), shared)).toEqual({
      action: "ESCALATE",
      reason: "asking_phrase",
    });
    expect(
      gate(update("Qual a palavra pra planilha?", { language: "pt-BR" }), shared),
    ).toMatchObject({
      action: "FIRE",
      card: {
        kind: "asked_answer",
        signal: "says_unknown",
        expression: "spreadsheet",
        said: "planilha",
      },
    });

    expect(gate(update("Let's meet at the café downstairs."), shared).action).not.toBe("FIRE");
    expect(gate(update("I will attend their call on Monday."), shared).action).not.toBe("FIRE");
    expect(gate(update("I will attend the customer meeting."), shared).action).not.toBe("FIRE");
    expect(gate(update("Can you assist me with this ticket?"), shared).action).not.toBe("FIRE");
    expect(gate(update("Let's resume after lunch."), shared).action).not.toBe("FIRE");
    expect(gate(update("Let's resume the meeting after lunch."), shared).action).not.toBe("FIRE");
    expect(gate(update("Can we resume this discussion tomorrow?"), shared).action).not.toBe("FIRE");
    expect(gate(update("We have a compromise on the price."), shared).action).not.toBe("FIRE");
  });
});
