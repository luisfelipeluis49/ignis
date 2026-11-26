import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CaptureState } from "../src/bridge.ts";
import { FakeBridge, type FakeBridgeOptions } from "../src/fake-bridge.ts";
import { MESSAGES, type UiLanguage } from "../src/i18n/index.ts";
import { Panel } from "../src/Panel.tsx";

const IDLE: CaptureState = { phase: "idle", sources: [], warnings: [] };
const SIGNED_IN = { signed_in: true, server_url: "https://api.example.test" };

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function show(options: FakeBridgeOptions = {}, language: UiLanguage = "en") {
  const bridge = new FakeBridge({ status: SIGNED_IN, ...options });
  await act(async () => root.render(<Panel bridge={bridge} language={language} />));
  return bridge;
}

const find = <T extends Element>(selector: string) => host.querySelector<T>(selector);
const click = (selector: string) =>
  act(async () => {
    const element = find<HTMLElement>(selector);
    if (!element) throw new Error(`nothing matches ${selector}`);
    element.click();
  });
const emit = (bridge: FakeBridge, event: Parameters<FakeBridge["emit"]>[0]) =>
  act(async () => bridge.emit(event));
const text = () => host.textContent ?? "";
const turn = () => find('[data-testid="turn"]')?.textContent;

describe("practice (F11)", () => {
  it("starts on a click only, shows the badge, Stop and that Ignis is an AI", async () => {
    const bridge = await show();
    await click('[data-view="practice"]');
    expect(bridge.calls).toEqual([]);
    await click('[data-action="practice"]');
    expect(bridge.calls).toEqual([{ command: "practice" }]);
    expect(find('[data-testid="badge"]')?.textContent).toBe("Ignis on");
    expect(find('[data-action="stop"]')).not.toBeNull();
    expect(text()).toContain("You are talking with Ignis, an AI.");
    expect(turn()).toBe("Your turn.");
    await emit(bridge, { type: "speaking", speaking: true });
    expect(turn()).toContain("Ignis is speaking");
    await emit(bridge, { type: "speaking", speaking: false });
    expect(turn()).toBe("Your turn.");
  });

  it("has no hints, transcript or meeting notice", async () => {
    const bridge = await show();
    await click('[data-view="practice"]');
    await click('[data-action="practice"]');
    await emit(bridge, {
      type: "line",
      line: {
        segment_id: "seg_1",
        speaker: { user_id: "usr_ana", label: "Ana" },
        text: "words that stay unseen",
        language: "en",
        at: "2026-11-26T10:00:00.000Z",
        final: true,
      },
    });
    expect(text()).not.toContain("words that stay unseen");
    expect(text()).not.toContain(MESSAGES.en.showTranscript);
    expect(text()).not.toContain(MESSAGES.en.noticeTitle);
    expect(find('input[name="say_asked_words"]')).toBeNull();
  });

  it("can start again as soon as it has ended, by Stop or by itself", async () => {
    const bridge = await show();
    await click('[data-view="practice"]');
    await click('[data-action="practice"]');
    await click('[data-action="stop"]');
    expect(find('[data-testid="badge"]')).toBeNull();
    expect(text()).toContain("The practice has ended.");
    await click('[data-action="practice"]');
    // The server ends it after its feedback.
    await emit(bridge, { type: "capture", capture: IDLE });
    await click('[data-action="practice"]');
    expect(bridge.calls.filter((call) => call.command === "practice")).toHaveLength(3);
  });

  it("is not taken for a call that ended", async () => {
    const bridge = await show();
    await emit(bridge, { type: "call_detected", call: { app: null } });
    await click('[data-action="not-now"]');
    await click('[data-view="practice"]');
    await click('[data-action="practice"]');
    await click('[data-action="stop"]');
    await emit(bridge, { type: "call_ended" });
    expect(text()).not.toContain(MESSAGES.en.endedWithCall);
  });

  it("speaks Portuguese too", async () => {
    await show({}, "pt-BR");
    await click('[data-view="practice"]');
    await click('[data-action="practice"]');
    expect(text()).toContain("Você está falando com Ignis, uma IA.");
  });

  it("uses no words about feelings or scores", () => {
    for (const messages of Object.values(MESSAGES)) {
      const copy = Object.entries(messages)
        .filter(([key]) => /^(practice|ear|viewPractice|listeningPractice)/.test(key))
        .map(([, value]) => value)
        .join(" ");
      expect(copy).not.toMatch(/score|nervous|confiden|emotion|nota|pontua|nervos|emoç|confian/i);
    }
  });
});

describe("asked words in my ear (D-032)", () => {
  const box = () => find<HTMLInputElement>('input[name="say_asked_words"]');

  it("is off until the person switches it on, also during a meeting", async () => {
    const bridge = await show();
    expect(box()?.checked).toBe(false);
    await click('[data-action="start"]');
    expect(box()?.checked).toBe(false);
    await click('input[name="say_asked_words"]');
    expect(box()?.checked).toBe(true);
    expect(bridge.calls.at(-1)).toEqual({ command: "setSayAskedWords", request: { on: true } });
  });

  it("shows what the shell kept", async () => {
    await show({ status: { ...SIGNED_IN, say_asked_words: true } });
    expect(box()?.checked).toBe(true);
  });
});
