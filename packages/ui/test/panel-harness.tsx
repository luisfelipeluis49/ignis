import type { TranscriptLinePayload } from "@ignis/contracts";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, vi } from "vitest";
import type { CaptureState } from "../src/bridge.ts";
import { FakeBridge, type FakeBridgeOptions } from "../src/fake-bridge.ts";
import type { UiLanguage } from "../src/i18n/index.ts";
import { Panel } from "../src/Panel.tsx";

export const ACTIVE: CaptureState = { phase: "active", sources: ["mic", "system"], warnings: [] };
export const IDLE: CaptureState = { phase: "idle", sources: [], warnings: [] };
export const SIGNED_IN = { signed_in: true, server_url: "https://api.example.test" };

export const line = (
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

export const state = {
  host: null as unknown as HTMLDivElement,
  root: null as unknown as Root,
};
const stored = vi.fn();

export function setupPanel() {
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(stored);
    state.host = document.createElement("div");
    document.body.append(state.host);
    state.root = createRoot(state.host);
  });

  afterEach(() => {
    act(() => state.root.unmount());
    state.host.remove();
    // Nothing the panel does may write to browser storage.
    expect(stored).not.toHaveBeenCalled();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
}

export async function show(options: FakeBridgeOptions = {}, language: UiLanguage = "en") {
  const bridge = new FakeBridge(options);
  await act(async () => state.root.render(<Panel bridge={bridge} language={language} />));
  return bridge;
}

export const find = <T extends Element>(selector: string) => state.host.querySelector<T>(selector);
export const get = <T extends Element = HTMLElement>(selector: string): T => {
  const element = find<T>(selector);
  if (!element) throw new Error(`nothing matches ${selector}`);
  return element;
};
export const click = (selector: string) => act(async () => get<HTMLElement>(selector).click());
export const emit = (bridge: FakeBridge, event: Parameters<FakeBridge["emit"]>[0]) =>
  act(async () => bridge.emit(event));
export const badge = () => find('[data-testid="badge"]');
export const marked = () => get<HTMLInputElement>('input[name="cross_language"]').checked;
export const commands = (bridge: FakeBridge) => bridge.calls.map((call) => call.command);
export const type = (selector: string, value: string) =>
  act(async () => {
    const input = get<HTMLInputElement>(selector);
    // React tracks the value: the native setter makes it see a change.
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
