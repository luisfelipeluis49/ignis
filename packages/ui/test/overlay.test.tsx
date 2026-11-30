import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { CardOverlay } from "../src/CardOverlay.tsx";
import { FakeBridge } from "../src/fake-bridge.ts";

afterEach(() => vi.unstubAllGlobals());

const at = "2026-11-30T12:00:00.000Z";
const card = {
  v: "1.0",
  event_id: "evt_1",
  seq: 1,
  type: "card.shown",
  session_id: "ses_1",
  at,
  payload: {
    intervention_id: "int_1",
    kind: "word_hint",
    signal: "code_switch",
    targets: ["usr_1"],
    expression: "postpone",
    meaning: "adiar",
    language: "en",
    plain: null,
    meaning_source: null,
    example: null,
    said: "adiar",
    candidates: null,
    tier: 1,
    expires_at: "2026-11-30T12:00:08.000Z",
  },
} as const;

it("asks for room while it has a card, and for none once the card is answered", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const bridge = new FakeBridge({ status: { signed_in: true } });
  const heights: number[] = [];
  const onHeight = (height: number) => heights.push(height);
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () =>
    root.render(<CardOverlay bridge={bridge} onHeight={onHeight} language="en" />),
  );
  expect(new Set(heights)).toEqual(new Set([0]));

  await act(async () => {
    bridge.emit({
      type: "capture",
      capture: { phase: "active", sources: ["mic"], warnings: [], practice: false },
    });
    bridge.emit({ type: "card", event: card as never });
  });
  expect(host.textContent).toContain("postpone");
  expect(heights.at(-1)).toBeGreaterThan(0);

  await act(async () => host.querySelector<HTMLButtonElement>('[data-verdict="helpful"]')?.click());
  expect(heights.at(-1)).toBe(0);
  expect(bridge.calls).toContainEqual({
    command: "feedback",
    request: { intervention_id: "int_1", verdict: "helpful" },
  });
  // No card is drawn while the person shares their screen (D-135), also one already up.
  const next = { ...card, payload: { ...card.payload, intervention_id: "int_2" } };
  await act(async () => bridge.emit({ type: "card", event: next as never }));
  expect(heights.at(-1)).toBeGreaterThan(0);
  await act(async () => bridge.setScreenSharing({ on: true }));
  expect(heights.at(-1)).toBe(0);
  expect(host.textContent).not.toContain("postpone");
  const third = { ...card, payload: { ...card.payload, intervention_id: "int_3" } };
  await act(async () => bridge.emit({ type: "card", event: third as never }));
  expect(host.textContent).not.toContain("postpone");
  act(() => root.unmount());
});
