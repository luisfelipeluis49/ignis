import type {
  Card,
  CardShownEvent,
  SuggestionShownEvent,
  TranscriptLinePayload,
} from "@ignis/contracts";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CaptureState } from "../src/bridge.ts";
import { FakeBridge, type FakeBridgeOptions } from "../src/fake-bridge.ts";
import type { UiLanguage } from "../src/i18n/index.ts";
import { Panel } from "../src/Panel.tsx";

const ACTIVE: CaptureState = { phase: "active", sources: ["mic", "system"], warnings: [] };
const IDLE: CaptureState = { phase: "idle", sources: [], warnings: [] };
const SIGNED_IN = { signed_in: true, server_url: "https://api.example.test" };

const line = (
  segment_id: string,
  text: string,
  final: boolean,
  user_id: string | null = "usr_ana",
): TranscriptLinePayload => ({
  segment_id,
  speaker: { user_id, label: user_id ? "Ana" : "Other speaker 1" },
  text,
  language: "en",
  at: "2026-11-24T16:00:00.000Z",
  final,
});

let host: HTMLDivElement;
let root: Root;
const stored = vi.fn();

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(stored);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  // Nothing the panel does may write to browser storage.
  expect(stored).not.toHaveBeenCalled();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function show(options: FakeBridgeOptions = {}, language: UiLanguage = "en") {
  const bridge = new FakeBridge(options);
  await act(async () => root.render(<Panel bridge={bridge} language={language} />));
  return bridge;
}

const find = <T extends Element>(selector: string) => host.querySelector<T>(selector);
const get = <T extends Element = HTMLElement>(selector: string): T => {
  const element = find<T>(selector);
  if (!element) throw new Error(`nothing matches ${selector}`);
  return element;
};
const click = (selector: string) => act(async () => get<HTMLElement>(selector).click());
const emit = (bridge: FakeBridge, event: Parameters<FakeBridge["emit"]>[0]) =>
  act(async () => bridge.emit(event));
const badge = () => find('[data-testid="badge"]');
const marked = () => get<HTMLInputElement>('input[name="cross_language"]').checked;
const commands = (bridge: FakeBridge) => bridge.calls.map((call) => call.command);
const type = (selector: string, value: string) =>
  act(async () => {
    const input = get<HTMLInputElement>(selector);
    // React tracks the value: the native setter makes it see a change.
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });

describe("sign-in (D-009)", () => {
  it("passes the server address and the pasted token to the shell", async () => {
    const bridge = await show();
    expect(get<HTMLInputElement>('input[name="token"]').type).toBe("password");
    await type('input[name="server"]', " http://localhost:8080 ");
    await type('input[name="token"]', " abc.def ");
    await click('button[type="submit"]');
    expect(bridge.calls).toEqual([
      { command: "signIn", request: { server_url: "http://localhost:8080", token: "abc.def" } },
    ]);
    expect(find('input[name="token"]')).toBeNull();
    expect(host.innerHTML).not.toContain("abc.def");
  });

  it("asks for a sign-in link and says nothing about the address", async () => {
    const bridge = await show();
    await type('input[name="server"]', "http://localhost:8080");
    await click('[data-action="send-link"]');
    expect(host.textContent).toContain("Enter your email address.");
    await type('input[name="email"]', " ana@example.test ");
    await click('[data-action="send-link"]');
    expect(bridge.calls).toEqual([
      {
        command: "requestSignInLink",
        request: { server_url: "http://localhost:8080", email: "ana@example.test" },
      },
    ]);
    expect(host.textContent).toContain("If that address has an account");
  });

  it("lets the address be empty where the shell can find it, and sends the email", async () => {
    const bridge = await show({
      status: { signed_in: false, server_url: null, finds_server: true },
    });
    expect(host.textContent).toContain("Only the part of your email address after the @");
    await type('input[name="email"]', "ana@example.test");
    await click('[data-action="send-link"]');
    await type('input[name="token"]', "abc.def");
    await click('button[type="submit"]');
    expect(bridge.calls).toEqual([
      { command: "requestSignInLink", request: { server_url: "", email: "ana@example.test" } },
      {
        command: "signIn",
        request: { server_url: "", token: "abc.def", email: "ana@example.test" },
      },
    ]);
  });

  it("shows and saves the person's own profile", async () => {
    const bridge = await show({ status: SIGNED_IN });
    await click('[data-view="profile"]');
    expect(get<HTMLInputElement>('input[name="display_name"]').value).toBe("Demo");
    await type('input[name="display_name"]', "Ana");
    await click('[data-form="profile"] button[type="submit"]');
    expect(bridge.calls).toEqual([
      {
        command: "updateMe",
        request: { display_name: "Ana", native_language: "pt-BR", learning_language: "en" },
      },
    ]);
    expect(host.textContent).toContain("Saved");
  });

  it("refuses an address that is not http or https, and an empty token", async () => {
    const bridge = await show();
    await type('input[name="server"]', "file:///tmp");
    await click('button[type="submit"]');
    expect(host.textContent).toContain("starts with http://");
    await type('input[name="server"]', "https://api.example.test");
    await click('button[type="submit"]');
    expect(host.textContent).toContain("Paste your code.");
    expect(bridge.calls).toEqual([]);
  });

  it("shows a refused token in the person's language, not the server's message", async () => {
    const bridge = await show({}, "pt-BR");
    vi.spyOn(bridge, "signIn").mockRejectedValue({ code: "unauthorized", message: "server text" });
    await type('input[name="server"]', "https://api.example.test");
    await type('input[name="token"]', "x");
    await click('button[type="submit"]');
    expect(get('[role="alert"]').textContent).toContain("O código ou o acesso não foi aceito");
    expect(host.textContent).not.toContain("server text");
    expect(find('input[name="token"]')).not.toBeNull();
  });
});

describe("start and stop (F1)", () => {
  it("never starts by itself, also when a call is detected and marked", async () => {
    const bridge = await show({ status: SIGNED_IN });
    await emit(bridge, { type: "call_detected", call: { app: "Zoom" } });
    expect(host.textContent).toContain("Zoom is using your microphone");
    expect(get<HTMLButtonElement>('[data-action="start"]').disabled).toBe(true);
    await click('input[name="cross_language"]');
    expect(bridge.calls).toEqual([]);
    expect(badge()).toBeNull();

    await click('[data-action="start"]');
    expect(bridge.calls).toEqual([
      { command: "start", request: { cross_language: true, sources: ["mic", "system"] } },
    ]);
    expect(badge()?.textContent).toBe("Ignis on");
  });

  it("starts by hand, with the microphone alone when system audio is unticked", async () => {
    const bridge = await show({ status: SIGNED_IN });
    await click('input[name="system_audio"]');
    await click('[data-action="start"]');
    expect(bridge.calls).toEqual([
      { command: "start", request: { cross_language: false, sources: ["mic"] } },
    ]);
  });

  it("calls start once for a double click", async () => {
    const bridge = await show({ status: SIGNED_IN });
    let release = () => {};
    const start = vi.spyOn(bridge, "start").mockReturnValue(
      new Promise<void>((resolve) => {
        release = resolve;
      }),
    );
    await act(async () => {
      get<HTMLElement>('[data-action="start"]').click();
      get<HTMLElement>('[data-action="start"]').click();
    });
    expect(start).toHaveBeenCalledTimes(1);
    await act(async () => release());
  });

  it("takes the badge from the shell, not from the click", async () => {
    const bridge = await show({ status: SIGNED_IN });
    vi.spyOn(bridge, "start").mockRejectedValue({ code: "microphone_denied", message: "" });
    await click('[data-action="start"]');
    expect(badge()).toBeNull();
    expect(get('[role="alert"]').textContent).toContain("Microphone access was refused");
  });

  it("keeps the badge through every capturing phase, errors and warnings", async () => {
    const bridge = await show({ status: SIGNED_IN });
    for (const phase of ["starting", "active", "stopping"] as const) {
      await emit(bridge, { type: "capture", capture: { ...ACTIVE, phase } });
      expect(badge()).not.toBeNull();
    }
    await emit(bridge, { type: "capture", capture: { ...ACTIVE, warnings: ["reconnecting"] } });
    await emit(bridge, { type: "error", error: { code: "asr_unavailable", message: "" } });
    expect(badge()).not.toBeNull();
    expect(host.textContent).toContain("Reconnecting");
    await emit(bridge, { type: "capture", capture: IDLE });
    expect(badge()).toBeNull();
  });

  it("shows the badge on a reload during a session, even when signed out", async () => {
    await show({ status: { signed_in: false, capture: ACTIVE } });
    expect(badge()).not.toBeNull();
    expect(find('[data-action="stop"]')).not.toBeNull();
  });

  it("can stop while starting, and keeps the badge when stop fails", async () => {
    const bridge = await show({
      status: { ...SIGNED_IN, capture: { ...ACTIVE, phase: "starting" } },
    });
    const stop = vi.spyOn(bridge, "stop").mockRejectedValueOnce({ code: "device_error" });
    await click('[data-action="stop"]');
    expect(badge()).not.toBeNull();
    await click('[data-action="stop"]');
    expect(stop).toHaveBeenCalledTimes(2);
    expect(badge()).toBeNull();
  });

  it("leaves stopping on call end to the shell and says why it stopped", async () => {
    const bridge = await show({ status: SIGNED_IN });
    await emit(bridge, { type: "call_detected", call: { app: null } });
    await emit(bridge, { type: "capture", capture: ACTIVE });
    await emit(bridge, { type: "capture", capture: IDLE });
    await emit(bridge, { type: "call_ended" });
    expect(commands(bridge)).toEqual([]);
    expect(host.textContent).toContain("The call ended, so Ignis was stopped.");
  });

  it("says nothing about stopping when Ignis was never on during the call", async () => {
    const bridge = await show({ status: SIGNED_IN });
    await emit(bridge, { type: "call_detected", call: { app: null } });
    await emit(bridge, { type: "call_ended" });
    expect(host.textContent).not.toContain("so Ignis was stopped");
  });

  it("does not claim the call end stopped Ignis after the person had stopped it", async () => {
    const bridge = await show({ status: SIGNED_IN });
    await emit(bridge, { type: "call_detected", call: { app: null } });
    await click('input[name="cross_language"]');
    await click('[data-action="start"]');
    await click('[data-action="stop"]');
    await emit(bridge, { type: "call_ended" });
    expect(host.textContent).not.toContain("so Ignis was stopped");
  });

  it("takes a stop from outside the panel (the tray) as the person's own", async () => {
    const bridge = await show({ status: SIGNED_IN });
    await emit(bridge, { type: "call_detected", call: { app: null } });
    await emit(bridge, { type: "capture", capture: ACTIVE });
    await emit(bridge, { type: "stopped_by_person" });
    await emit(bridge, { type: "capture", capture: IDLE });
    await emit(bridge, { type: "call_ended" });
    expect(commands(bridge)).toEqual([]);
    expect(host.textContent).not.toContain("so Ignis was stopped");
  });

  it("drops the offer on Not now, and does not carry a mark to the next meeting", async () => {
    const bridge = await show({ status: SIGNED_IN });
    await click('input[name="cross_language"]');
    await click('[data-action="start"]');
    await click('[data-action="stop"]');
    expect(marked()).toBe(false);

    await click('input[name="cross_language"]');
    await emit(bridge, { type: "call_detected", call: { app: null } });
    expect(marked()).toBe(false);
    await click('[data-action="not-now"]');
    expect(find('[data-action="not-now"]')).toBeNull();
    expect(commands(bridge)).toEqual(["start", "stop"]);
  });
});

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
    expect(host.textContent).toContain("Copiado");
  });

  it("appears once in English, and says how to copy by hand when the clipboard refuses", async () => {
    vi.stubGlobal("navigator", { languages: ["en"] });
    await show({ status: { ...SIGNED_IN, capture: ACTIVE } });
    expect(get('[data-testid="notice"]').textContent?.match(/using Ignis/g)).toHaveLength(1);
    await click('[data-action="copy"]');
    expect(host.textContent).toContain("Select the text and copy it.");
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
    await act(async () => root.render(<Panel bridge={bridge} language="en" />));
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
    expect(host.textContent).not.toContain("I need to");

    await click('[data-action="transcript"]');
    await emit(bridge, { type: "line", line: line("seg_1", "I need to adiar it.", true) });
    await emit(bridge, { type: "line", line: line("seg_1", "stale partial", false) });
    await emit(bridge, { type: "line", line: line("seg_2", "Sure.", true, null) });
    const rows = [...host.querySelectorAll(".line")].map((row) => row.textContent);
    expect(rows).toEqual(["YouI need to adiar it.", "Other speaker 1Sure."]);

    await emit(bridge, { type: "capture", capture: IDLE });
    await emit(bridge, { type: "line", line: line("seg_3", "late line", true) });
    await emit(bridge, { type: "capture", capture: ACTIVE });
    await click('[data-action="transcript"]');
    expect(host.querySelectorAll(".line")).toHaveLength(0);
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

describe("loading", () => {
  it("offers to try again when the shell does not answer", async () => {
    const bridge = new FakeBridge({ status: SIGNED_IN });
    vi.spyOn(bridge, "status").mockRejectedValueOnce(new Error("no shell"));
    await act(async () => root.render(<Panel bridge={bridge} language="en" />));
    expect(find('input[name="token"]')).toBeNull();
    await click('[role="alert"] button');
    expect(find('[data-action="start"]')).not.toBeNull();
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
  const cards = () => [...host.querySelectorAll('[data-testid="card"]')];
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

describe("a company that signs in with SSO (D-077)", () => {
  it("says so when the shell reports the refusal of a sign-in link", async () => {
    const bridge = await show({ status: { signed_in: false, server_url: null } });
    bridge.requestSignInLink = () => Promise.reject({ code: "forbidden" });
    await type('input[name="server"]', "https://api.example.test");
    await type('input[name="email"]', "ana@example.test");
    await click('[data-action="send-link"]');
    expect(get('[role="alert"]').textContent).toContain("single sign-on");
  });
});

describe("a mandatory chat notice (D-046)", () => {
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
  const startButton = () => get<HTMLButtonElement>('[data-action="start"]');

  it("shows the notice and keeps Start off until the person ticks that they posted it", async () => {
    const bridge = await show({ status: SIGNED_IN, data: { me } });
    expect(find('[data-testid="notice"]')).not.toBeNull();
    expect(startButton().disabled).toBe(true);
    await click('input[name="notice_posted"]');
    await click('[data-action="start"]');
    expect(commands(bridge)).toContain("start");
    // The tick is for one meeting: after a stop it is asked again.
    await emit(bridge, { type: "capture", capture: ACTIVE });
    await emit(bridge, { type: "capture", capture: IDLE });
    expect(get<HTMLInputElement>('input[name="notice_posted"]').checked).toBe(false);
  });

  it("reads the setting again before Start, and does not start without the tick", async () => {
    const bridge = await show({ status: SIGNED_IN });
    expect(find('input[name="notice_posted"]')).toBeNull();
    bridge.data.me = me;
    await click('[data-action="start"]');
    expect(commands(bridge)).not.toContain("start");
    expect(startButton().disabled).toBe(true);
  });

  it("does not start when the setting cannot be read", async () => {
    const bridge = await show({ status: SIGNED_IN });
    bridge.me = () => Promise.reject({ code: "server_unreachable" });
    await click('[data-action="start"]');
    expect(commands(bridge)).not.toContain("start");
    expect(find('[role="alert"]')).not.toBeNull();
  });
});
