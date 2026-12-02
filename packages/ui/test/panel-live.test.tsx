import type { Card, CardShownEvent, SuggestionShownEvent } from "@ignis/contracts";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FakeBridge } from "../src/fake-bridge.ts";
import { Panel } from "../src/Panel.tsx";
import {
  ACTIVE,
  click,
  commands,
  emit,
  find,
  get,
  IDLE,
  line,
  SIGNED_IN,
  setupPanel,
  show,
  state,
} from "./panel-harness.tsx";

setupPanel();

describe("chat notice", () => {
  it("is one line in the person's language and English, and copies", async () => {
    const written: string[] = [];
    vi.stubGlobal("navigator", {
      languages: ["pt-BR"],
      clipboard: { writeText: async (text: string) => void written.push(text) },
    });
    const bridge = await show({ status: SIGNED_IN }, "pt-BR");
    await emit(bridge, { type: "capture", capture: ACTIVE });
    const text = get('[data-testid="notice"]').textContent ?? "";
    expect(text).toContain("Estou usando o Ignis");
    expect(text).toContain("I'm using Ignis, a private AI language assistant");
    expect(text).not.toContain("\n");
    await click('[data-action="copy"]');
    expect(written).toEqual([text]);
    expect(state.host.textContent).toContain("Copiado");
  });

  it("appears once in English, and says how to copy by hand when the clipboard refuses", async () => {
    vi.stubGlobal("navigator", { languages: ["en"] });
    await show({ status: { ...SIGNED_IN, capture: ACTIVE } });
    expect(get('[data-testid="notice"]').textContent?.match(/using Ignis/g)).toHaveLength(1);
    await click('[data-action="copy"]');
    expect(state.host.textContent).toContain("Select the text and copy it.");
  });
});

describe("the notice of someone who shares (D-087)", () => {
  const notice = () => get('[data-testid="notice"]').textContent ?? "";

  it("says their words are shared, in both languages, and drops private", async () => {
    await show({ status: { ...SIGNED_IN, capture: ACTIVE }, data: { sharing: true } }, "pt-BR");
    expect(notice()).toContain("compartilhado em texto");
    expect(notice()).toContain("shared as text with people in this meeting who also share");
    expect(notice()).not.toMatch(/private|privado/);
  });

  it("keeps the private wording only once the server says they do not share", async () => {
    await show({ status: { ...SIGNED_IN, capture: ACTIVE } });
    expect(notice()).toContain("private AI language assistant");
  });

  it("says the safer wording when the consent cannot be read", async () => {
    const bridge = new FakeBridge({ status: { ...SIGNED_IN, capture: ACTIVE } });
    bridge.sharedTranscriptConsent = async () => {
      throw { code: "server_unreachable", message: "" };
    };
    await act(async () => state.root.render(<Panel bridge={bridge} language="en" />));
    expect(notice()).toContain("shared as text");
  });

  it("asks again for the tick when they turn out to share", async () => {
    const me = {
      user_id: "00000000-0000-7000-8000-000000000001",
      company_id: "00000000-0000-7000-8000-000000000002",
      email: "ana@example.test",
      display_name: "Ana",
      role: "member" as const,
      native_language: "pt-BR" as const,
      learning_language: "en" as const,
      team: null,
      notice_required: true,
    };
    const bridge = await show({ status: SIGNED_IN, data: { me } });
    await click('input[name="notice_posted"]');
    bridge.data.sharing = true;
    await click('[data-action="start"]');
    expect(commands(bridge)).not.toContain("start");
    expect(notice()).toContain("shared as text");
    expect(get<HTMLInputElement>('input[name="notice_posted"]').checked).toBe(false);
    await click('input[name="notice_posted"]');
    await click('[data-action="start"]');
    expect(commands(bridge)).toContain("start");
  });
});

describe("private transcript (F2)", () => {
  it("is off by default, replaces partials and is cleared at stop", async () => {
    const bridge = await show({ status: { ...SIGNED_IN, capture: ACTIVE } });
    await emit(bridge, { type: "line", line: line("seg_1", "I need to", false) });
    expect(state.host.textContent).not.toContain("I need to");

    await click('[data-action="transcript"]');
    await emit(bridge, { type: "line", line: line("seg_1", "I need to adiar it.", true) });
    await emit(bridge, { type: "line", line: line("seg_1", "stale partial", false) });
    await emit(bridge, { type: "line", line: line("seg_2", "Sure.", true, null) });
    const rows = [...state.host.querySelectorAll(".line")].map((row) => row.textContent);
    expect(rows).toEqual(["YouI need to adiar it.", "Other speaker 1Sure."]);

    await emit(bridge, { type: "capture", capture: IDLE });
    await emit(bridge, { type: "line", line: line("seg_3", "late line", true) });
    await emit(bridge, { type: "capture", capture: ACTIVE });
    await click('[data-action="transcript"]');
    expect(state.host.querySelectorAll(".line")).toHaveLength(0);
  });

  it("offers sign-out only when idle", async () => {
    const bridge = await show({ status: { ...SIGNED_IN, capture: ACTIVE } });
    expect(find('[data-action="sign-out"]')).toBeNull();
    await emit(bridge, { type: "capture", capture: IDLE });
    await click('[data-action="sign-out"]');
    expect(commands(bridge)).toEqual(["signOut"]);
    expect(find('input[name="token"]')).not.toBeNull();
  });
});

describe("cards (F3, F6, F7)", () => {
  const SENT = "2026-11-24T16:00:00.000Z";
  const IN_8S = "2026-11-24T16:00:08.000Z";
  const envelope = { v: "1.0", event_id: "evt_1", session_id: "ses_1", at: SENT } as const;

  const card = (id: string, over: Partial<Card> = {}): CardShownEvent => ({
    ...envelope,
    seq: 1,
    type: "card.shown",
    payload: {
      intervention_id: id,
      kind: "word_hint",
      signal: "code_switch",
      targets: ["usr_ana"],
      expression: "postpone",
      meaning: "adiar",
      language: "en",
      plain: null,
      meaning_source: null,
      example: null,
      said: "adiar",
      candidates: null,
      tier: 1,
      expires_at: IN_8S,
      ...over,
    },
  });
  const suggestion = (forId: string, expires_at = IN_8S): SuggestionShownEvent => ({
    ...envelope,
    seq: 2,
    type: "suggestion.shown",
    payload: {
      intervention_id: `${forId}_s`,
      for_intervention_id: forId,
      text: "I need to postpone my meeting.",
      language: "en",
      expires_at,
    },
  });
  const cards = () => [...state.host.querySelectorAll('[data-testid="card"]')];
  const verdicts = (bridge: FakeBridge) =>
    bridge.calls.flatMap((call) => (call.command === "feedback" ? [call.request] : []));
  const showCard = (bridge: FakeBridge, id = "int_1", over: Partial<Card> = {}) =>
    emit(bridge, { type: "card", event: card(id, over) });

  async function listening() {
    const bridge = await show({ status: SIGNED_IN });
    await emit(bridge, { type: "capture", capture: ACTIVE });
    return bridge;
  }

  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows a hint and its sentence with the transcript off, without taking the focus", async () => {
    const bridge = await listening();
    const focused = document.activeElement;
    await showCard(bridge);
    await emit(bridge, { type: "suggestion", event: suggestion("int_1") });
    expect(get('[data-action="transcript"]').getAttribute("aria-expanded")).toBe("false");
    expect(cards()).toHaveLength(1);
    expect(cards()[0]?.textContent).toContain("postpone");
    expect(cards()[0]?.textContent).toContain("adiar");
    expect(cards()[0]?.textContent).toContain("I need to postpone my meeting.");
    expect(get(".expression").getAttribute("lang")).toBe("en");
    expect(document.activeElement).toBe(focused);
  });

  it("shows an asked answer, and the candidates when there is no single word", async () => {
    const bridge = await listening();
    await showCard(bridge, "int_1", { kind: "asked_answer" });
    await showCard(bridge, "int_2", {
      signal: "trails_off",
      expression: null,
      meaning: null,
      candidates: [
        { expression: "umbrella", meaning: "guarda-chuva" },
        { expression: "raincoat", meaning: "capa de chuva" },
      ],
    });
    // Newest first.
    expect(cards()[0]?.textContent).toContain("umbrella");
    expect(cards()[0]?.textContent).toContain("capa de chuva");
    expect(cards()[1]?.textContent).toContain("Answer");
  });

  it("removes each at its own time, whatever this clock says, and sends nothing", async () => {
    vi.useFakeTimers();
    // This machine's clock is years away from the server's.
    vi.setSystemTime(new Date("2031-01-01T00:00:00.000Z"));
    const bridge = await listening();
    await showCard(bridge);
    await emit(bridge, {
      type: "suggestion",
      event: suggestion("int_1", "2026-11-24T16:00:10.000Z"),
    });
    await act(async () => vi.advanceTimersByTime(7999));
    expect(find(".expression")).not.toBeNull();
    await act(async () => vi.advanceTimersByTime(1));
    expect(find(".expression")).toBeNull();
    expect(cards()).toHaveLength(1);
    await act(async () => vi.advanceTimersByTime(2000));
    expect(cards()).toHaveLength(0);
    expect(verdicts(bridge)).toEqual([]);
  });

  it("never shows a card that arrives already over", async () => {
    const bridge = await listening();
    await showCard(bridge, "int_1", { expires_at: SENT });
    expect(cards()).toHaveLength(0);
  });

  it.each(["helpful", "wrong", "dismissed"] as const)(
    "sends %s once and removes the card",
    async (verdict) => {
      const bridge = await listening();
      await showCard(bridge);
      await click(`[data-verdict="${verdict}"]`);
      expect(verdicts(bridge)).toEqual([{ intervention_id: "int_1", verdict }]);
      expect(cards()).toHaveLength(0);
      // Neither a late sentence nor a repeated card brings it back.
      await emit(bridge, { type: "suggestion", event: suggestion("int_1") });
      await showCard(bridge);
      expect(cards()).toHaveLength(0);
    },
  );

  it("answers each card on its own", async () => {
    const bridge = await listening();
    await showCard(bridge, "int_1");
    await showCard(bridge, "int_2");
    await click('[data-verdict="helpful"]');
    await click('[data-verdict="wrong"]');
    expect(verdicts(bridge).map((v) => v.intervention_id)).toEqual(["int_2", "int_1"]);
  });

  it("removes on card.cleared, with the sentence", async () => {
    const bridge = await listening();
    await showCard(bridge);
    await emit(bridge, { type: "suggestion", event: suggestion("int_1") });
    await emit(bridge, { type: "card_cleared", cleared: { intervention_id: "int_1" } });
    expect(cards()).toHaveLength(0);
    expect(verdicts(bridge)).toEqual([]);
  });

  it("removes on stop and shows none afterwards", async () => {
    const bridge = await listening();
    await showCard(bridge);
    await emit(bridge, { type: "capture", capture: { ...ACTIVE, phase: "stopping" } });
    expect(cards()).toHaveLength(0);
    await showCard(bridge, "int_2");
    expect(cards()).toHaveLength(0);
    await emit(bridge, { type: "capture", capture: IDLE });
    await showCard(bridge, "int_3");
    await emit(bridge, { type: "capture", capture: ACTIVE });
    expect(cards()).toHaveLength(0);
    expect(verdicts(bridge)).toEqual([]);
  });

  it("explains to a listener, saying whose explanation it is", async () => {
    const bridge = await listening();
    await showCard(bridge, "int_1", {
      kind: "listener_explain",
      signal: "term",
      expression: "circle back",
      meaning: "retomar depois",
      meaning_source: "glossary",
    });
    expect(cards()[0]?.textContent).toContain("Said in this meeting");
    expect(cards()[0]?.textContent).toContain("From your company glossary");
    await showCard(bridge, "int_2", { kind: "listener_explain", meaning_source: "model" });
    expect(cards()[0]?.textContent).toContain("AI explanation");
  });

  it("shows a misreading alert as a possibility from the catalogue, below a word hint", async () => {
    const bridge = await listening();
    await showCard(bridge, "int_1", {
      kind: "misread_alert",
      signal: "misread_risk",
      expression: "we'll look into it",
      meaning: "Often means no action is promised yet.",
      meaning_source: "catalogue",
      example: null,
      said: null,
    });
    await showCard(bridge, "int_2");
    expect(cards()).toHaveLength(2);
    expect(cards()[0]?.textContent).toContain("Word hint");
    expect(cards()[1]?.textContent).toContain("Might be understood differently");
    expect(cards()[1]?.textContent).toContain("Often means no action is promised yet.");
    expect(cards()[1]?.textContent).toContain("reviewed list of expressions");
    expect(cards()[1]?.textContent).not.toContain("AI explanation");
    // It makes room first, as other listener cards do.
    await showCard(bridge, "int_3");
    await showCard(bridge, "int_4");
    expect(cards().some((c) => c.textContent?.includes("Might be understood"))).toBe(false);
  });

  it("never puts a listener card above a word hint, and drops it first", async () => {
    const bridge = await listening();
    await showCard(bridge, "int_1");
    for (const id of ["int_2", "int_3", "int_4"]) {
      await showCard(bridge, id, { kind: "listener_explain", meaning_source: "model" });
    }
    expect(cards()).toHaveLength(3);
    expect(cards()[0]?.textContent).toContain("Word hint");
  });
});
