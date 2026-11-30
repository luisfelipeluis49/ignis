import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { BridgeEvent } from "../src/bridge.ts";
import { FakeBridge } from "../src/fake-bridge.ts";
import { Panel } from "../src/Panel.tsx";

beforeEach(() => vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true));
afterEach(() => vi.unstubAllGlobals());

const live: BridgeEvent = {
  type: "capture",
  capture: { phase: "active", sources: ["mic"], warnings: [], practice: false },
};
const idle: BridgeEvent = {
  type: "capture",
  capture: { phase: "idle", sources: [], warnings: [] },
};

async function show(floatingCards: boolean) {
  const bridge = new FakeBridge({
    status: { signed_in: true },
    data: { nextMeeting: { starts_at: "2026-12-02T17:00:00.000Z" } },
  });
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () =>
    root.render(<Panel bridge={bridge} language="en" floatingCards={floatingCards} />),
  );
  return { bridge, host, root };
}

it("shows the next meeting, and what to do after one ends", async () => {
  const { bridge, host, root } = await show(true);
  expect(host.querySelector('[data-testid="next-meeting"]')?.textContent).toContain("Next meeting");
  expect(host.querySelector('[data-testid="ended"]')).toBeNull();
  await act(async () => bridge.emit(live));
  await act(async () => bridge.emit(idle));
  expect(host.querySelector('[data-testid="ended"]')).not.toBeNull();
  act(() => root.unmount());
});

it("draws no card where the cards have their own window, and no transcript while sharing", async () => {
  const { bridge, host, root } = await show(true);
  await act(async () => bridge.emit(live));
  await act(async () =>
    bridge.emit({
      type: "line",
      line: {
        segment_id: "seg_1",
        speaker: { user_id: null, label: "Ben" },
        text: "Where are we?",
        language: "en",
        at: "2026-12-02T17:00:00.000Z",
        final: true,
      },
    } as never),
  );
  expect(host.querySelector(".cards")).toBeNull();
  await act(async () =>
    host.querySelector<HTMLButtonElement>('[data-action="transcript"]')?.click(),
  );
  expect(host.textContent).toContain("Where are we?");
  await act(async () => bridge.setScreenSharing({ on: true }));
  expect(host.textContent).not.toContain("Where are we?");
  act(() => root.unmount());
});
