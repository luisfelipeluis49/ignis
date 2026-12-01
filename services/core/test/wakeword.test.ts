import { describe, expect, it } from "bun:test";
import nameVariants from "../src/intelligence/data/name_variants.json" with { type: "json" };
import { gate } from "../src/intelligence/gate.ts";
import { buildPack, interpreterCommand } from "../src/intelligence/index.ts";

function makePack(
  nativeLanguage: "pt-BR" | "es-419",
  participants: { user_id: string; display_name: string }[] = [],
) {
  return buildPack({
    company_id: "cmp_test",
    session_id: "ses_test",
    participants: [
      {
        user_id: "usr_speaker",
        display_name: "Lucas",
        native_language: nativeLanguage,
        learning_language: "en",
        on_ignis: true,
      },
      ...participants.map((p) => ({
        ...p,
        native_language: "en" as const,
        learning_language: nativeLanguage,
        on_ignis: true,
      })),
    ],
    terms: [],
  });
}

function segment(text: string, language: "en" | "pt-BR" | "es-419") {
  return {
    segment_id: "seg_1",
    session_id: "ses_test",
    source: "mic" as const,
    user_id: "usr_speaker",
    speaker_label: "usr_speaker",
    final: true,
    text,
    language,
    words: [],
    silence_ms: 0,
  };
}

describe("wake-word matching across en, pt-BR, and es-419 (#90)", () => {
  const ptPack = makePack("pt-BR");
  const esPack = makePack("es-419");

  it("recognizes Ignis, accented Ígnis, and every listed variant in asks_ignis and interpreter commands", () => {
    const names = ["Ignis", "Ígnis", ...nameVariants.variants];
    for (const name of names) {
      const askEn = gate(segment(`${name}, can you translate fila?`, "en"), ptPack);
      expect(askEn).toMatchObject({
        action: "FIRE",
        card: { kind: "asked_answer", signal: "asks_ignis" },
      });

      const askPt = gate(segment(`${name}, você pode traduzir fila?`, "pt-BR"), ptPack);
      expect(askPt).toMatchObject({
        action: "FIRE",
        card: { kind: "asked_answer", signal: "asks_ignis" },
      });

      const askEs = gate(segment(`${name}, ¿puedes traducir cola?`, "es-419"), esPack);
      expect(askEs).toMatchObject({
        action: "FIRE",
        card: { kind: "asked_answer", signal: "asks_ignis" },
      });

      expect(
        interpreterCommand(`${name}, translate for us`, {
          nameVariants: ptPack.name_variants,
          participantNames: [],
        }),
      ).toMatchObject({ command: "on", language: "en", named: true });

      expect(
        interpreterCommand(`${name}, traduz pra gente`, {
          nameVariants: ptPack.name_variants,
          participantNames: [],
        }),
      ).toMatchObject({ command: "on", language: "pt-BR", named: true });

      expect(
        interpreterCommand(`${name}, traduce para nosotros`, {
          nameVariants: esPack.name_variants,
          participantNames: [],
        }),
      ).toMatchObject({ command: "on", language: "es-419", named: true });

      expect(
        interpreterCommand(`${name}, para de traducir`, {
          nameVariants: esPack.name_variants,
          participantNames: [],
        }),
      ).toMatchObject({ command: "off", named: true });
    }
  });

  it("lets a participant named Agnes or Inês win over wake-word variants", () => {
    const withColleagues = makePack("pt-BR", [
      { user_id: "usr_agnes", display_name: "Agnes Silva" },
      { user_id: "usr_ines", display_name: "Inês Souza" },
    ]);

    const askAgnes = gate(segment("Agnes, how do you say fila?", "en"), withColleagues);
    expect(askAgnes).toMatchObject({
      action: "FIRE",
      card: { kind: "word_hint", signal: "asks_partner" },
    });

    const askInes = gate(segment("Inês, como se diz deadline?", "pt-BR"), withColleagues);
    expect(askInes).toMatchObject({
      action: "FIRE",
      card: { kind: "word_hint", signal: "asks_partner" },
    });

    const askIgnis = gate(segment("Ignis, how do you say fila?", "en"), withColleagues);
    expect(askIgnis).toMatchObject({
      action: "FIRE",
      card: { kind: "asked_answer", signal: "asks_ignis" },
    });

    // Colleague named Agnes using `asks_word` ("can you translate") does not trigger asks_ignis or says_unknown.
    expect(gate(segment("Agnes, can you translate fila?", "en"), withColleagues)).toMatchObject({
      action: "FIRE",
      card: { kind: "word_hint", signal: "code_switch", expression: "queue" },
    });
    expect(gate(segment("Agnes, can you translate the report?", "en"), withColleagues)).toEqual({
      action: "DROP",
    });

    expect(
      interpreterCommand("Agnes, translate for us", {
        nameVariants: withColleagues.name_variants,
        participantNames: ["Agnes Silva", "Inês Souza"],
      }).command,
    ).toBeNull();

    // Explicit stop still stops interpreter mode even with matching participant name.
    expect(
      interpreterCommand("Agnes, stop", {
        nameVariants: withColleagues.name_variants,
        participantNames: ["Agnes Silva", "Inês Souza"],
      }).command,
    ).toBe("off");
  });

  it("never triggers asks_ignis or interpreter commands on negative controls", () => {
    const controls: { text: string; language: "en" | "pt-BR" | "es-419"; pack: typeof ptPack }[] = [
      { text: "Ignore, can you translate?", language: "en", pack: ptPack },
      { text: "Ignite, translate for us please", language: "en", pack: ptPack },
      { text: "Início, traduz pra gente", language: "pt-BR", pack: ptPack },
      { text: "Inicio, puedes traducir?", language: "es-419", pack: esPack },
      { text: "Iglesia, traduce para nosotros", language: "es-419", pack: esPack },
    ];

    for (const control of controls) {
      const decision = gate(segment(control.text, control.language), control.pack);
      if (decision.action === "FIRE") {
        expect(decision.card.signal).not.toBe("asks_ignis");
      }
      expect(
        interpreterCommand(control.text, {
          nameVariants: control.pack.name_variants,
          participantNames: [],
        }).command,
      ).toBeNull();
    }
  });
});
