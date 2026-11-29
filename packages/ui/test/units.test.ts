import { describe, expect, it } from "vitest";
import { IDLE_CAPTURE, KNOWN_ERROR_CODES } from "../src/bridge.ts";
import { errorText, MESSAGES, preferredLanguage, UI_LANGUAGES } from "../src/i18n/index.ts";
import { INITIAL_STATE, MAX_LINES, type PanelState, reduce } from "../src/state.ts";

const placeholders = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();

describe("UI text", () => {
  it("has the same keys and placeholders in every language, none empty", () => {
    const keys = Object.keys(MESSAGES.en).sort();
    for (const language of UI_LANGUAGES) {
      const messages: Record<string, string> = MESSAGES[language];
      expect(Object.keys(messages).sort()).toEqual(keys);
      for (const [key, text] of Object.entries(MESSAGES.en)) {
        expect(messages[key]).toBeTruthy();
        expect(placeholders(messages[key] ?? "")).toEqual(placeholders(text));
      }
    }
  });

  it("has a text for every known error code, and a general one for the rest", () => {
    for (const code of KNOWN_ERROR_CODES) {
      expect(errorText(MESSAGES.en, { code, message: "" })).not.toContain("Something went wrong");
    }
    expect(errorText(MESSAGES.en, { code: "bad_frame", message: "" })).toContain("(bad_frame)");
  });

  // No scores, rankings or reading of feelings (product rules 7 and 8).
  it("uses no scoring or emotion words", () => {
    const text = UI_LANGUAGES.flatMap((language) => Object.values(MESSAGES[language])).join("\n");
    expect(text).not.toMatch(
      /\b(score|fluency|ranking|mastered|nervous|angry|stress|emotion|pontuação|fluência|nervos|emoção|puntaje|puntuación|fluidez|estrés|emoción)/i,
    );
  });

  it("takes the first language it has from the system's list", () => {
    expect(preferredLanguage(["fr-FR", "pt-PT", "en-US"])).toBe("pt-BR");
    expect(preferredLanguage(["es-CL", "en-US"])).toBe("es-419");
    expect(preferredLanguage(["fr-FR", "es", "pt-BR"])).toBe("es-419");
    expect(preferredLanguage(["en-GB", "pt-BR"])).toBe("en");
    expect(preferredLanguage([])).toBe("en");
  });
});

describe("state", () => {
  const active: PanelState = {
    ...INITIAL_STATE,
    capture: { phase: "active", sources: ["mic"], warnings: [] },
  };

  it("keeps only the newest lines", () => {
    let state = active;
    for (let i = 0; i <= MAX_LINES; i++) {
      state = reduce(state, {
        type: "line",
        line: {
          segment_id: `seg_${i}`,
          speaker: { user_id: null, label: "Other speaker 1" },
          text: "x",
          language: "en",
          at: "2026-11-24T16:00:00.000Z",
          final: true,
        },
      });
    }
    expect(state.lines).toHaveLength(MAX_LINES);
    expect(state.lines[0]?.segment_id).toBe("seg_1");
  });

  it("drops the lines at sign-out", () => {
    const state = reduce(
      { ...active, lines: [{} as PanelState["lines"][number]] },
      { type: "signed_out" },
    );
    expect(state.lines).toEqual([]);
  });

  it("does not let an older snapshot undo a newer event", () => {
    const state = reduce(active, {
      type: "status",
      status: {
        signed_in: true,
        server_url: null,
        capture: IDLE_CAPTURE,
        call: null,
        say_asked_words: false,
      },
      skip: { capture: true, call: false },
    });
    expect(state.capture.phase).toBe("active");
    expect(state.signedIn).toBe(true);
  });
});
