import { describe, expect, it } from "bun:test";
import { devLanguage } from "../src/gateway/devlanguage.ts";
import { languagePair } from "../src/gateway/participants.ts";
import {
  buildPack,
  gate,
  interpreterCommand,
  type Participant,
  type TranscriptUpdate,
} from "../src/intelligence/index.ts";

const camila: Participant = {
  user_id: "usr_camila",
  display_name: "Camila",
  native_language: "es-419",
  learning_language: "en",
  on_ignis: true,
};

const ben: Participant = {
  user_id: "usr_ben",
  display_name: "Ben",
  native_language: "en",
  learning_language: "es-419",
  on_ignis: true,
};

const pack = buildPack({
  company_id: "cmp_cl",
  session_id: "ses_cl",
  participants: [camila, ben],
  terms: [],
});

const update = (
  text: string,
  language: "en" | "es-419" = "en",
  user_id = camila.user_id,
): TranscriptUpdate => ({
  segment_id: "seg_1",
  session_id: "ses_cl",
  source: "mic",
  user_id,
  speaker_label: user_id,
  final: true,
  text,
  language,
  words: [],
  silence_ms: 0,
});

describe("Latin American Spanish (es-419 <-> en)", () => {
  it("detects code switches in both directions", () => {
    expect(gate(update("I need to send the planilla before Friday.", "en"), pack)).toMatchObject({
      action: "FIRE",
      card: {
        kind: "word_hint",
        signal: "code_switch",
        expression: "spreadsheet",
        language: "en",
      },
    });

    expect(
      gate(
        update("Necesitamos confirmar el deadline antes de la reunión.", "es-419", ben.user_id),
        pack,
      ),
    ).toMatchObject({
      action: "FIRE",
      card: {
        kind: "word_hint",
        signal: "code_switch",
        expression: "plazo",
        language: "es-419",
      },
    });
  });

  it("answers direct word asks in Spanish and English", () => {
    expect(gate(update("Ignis, ¿cómo se dice presupuesto?", "es-419"), pack)).toMatchObject({
      action: "FIRE",
      card: { kind: "asked_answer", signal: "asks_ignis", expression: "budget", language: "en" },
    });

    expect(gate(update("¿Cómo se dice planilla en inglés?", "es-419"), pack)).toMatchObject({
      action: "FIRE",
      card: {
        kind: "asked_answer",
        signal: "says_unknown",
        expression: "spreadsheet",
        language: "en",
      },
    });

    expect(gate(update("Ben, ¿cómo se dice planilla en inglés?", "es-419"), pack)).toMatchObject({
      action: "FIRE",
      card: {
        kind: "word_hint",
        signal: "asks_partner",
        expression: "spreadsheet",
        language: "en",
      },
    });

    expect(
      gate(update("What's the Spanish word for budget?", "en", ben.user_id), pack),
    ).toMatchObject({
      action: "FIRE",
      card: {
        kind: "asked_answer",
        signal: "says_unknown",
        expression: "presupuesto",
        language: "es-419",
      },
    });
  });

  it("catches es-419 <-> en false friends when context shows the misuse", () => {
    expect(gate(update("Actually we use the legacy tool.", "en"), pack)).toMatchObject({
      action: "FIRE",
      card: { kind: "word_hint", signal: "false_friend", expression: "currently" },
    });

    expect(gate(update("I need to assist the meeting at three.", "en"), pack)).toMatchObject({
      action: "FIRE",
      card: { kind: "word_hint", signal: "false_friend", expression: "attend" },
    });

    expect(gate(update("My wife is embarrassed with six months.", "en"), pack)).toMatchObject({
      action: "FIRE",
      card: { kind: "word_hint", signal: "false_friend", expression: "pregnant" },
    });
  });

  it("understands Spanish interpreter wake and stop commands", () => {
    expect(
      interpreterCommand("Ignis, traduce para nosotros", {
        nameVariants: pack.name_variants,
        participantNames: [],
      }),
    ).toMatchObject({ command: "on", language: "es-419", named: true });

    expect(
      interpreterCommand("Ignis, para de traducir", {
        nameVariants: pack.name_variants,
        participantNames: [],
      }),
    ).toMatchObject({ command: "off", named: true });
  });

  it("distinguishes en, pt-BR and es-419 in devLanguage and pairs", () => {
    expect(devLanguage("We need to review the report before Friday.")).toBe("en");
    expect(devLanguage("Nós precisamos enviar o relatório agora.")).toBe("pt-BR");
    expect(devLanguage("Necesitamos revisar el presupuesto ahora.")).toBe("es-419");

    expect(languagePair("es-419", "en")).toBe("en__es-419");
    expect(languagePair("en", "es-419")).toBe("en__es-419");
    expect(languagePair("pt-BR", "en")).toBe("en__pt-BR");
  });
});
