import type { LearningEvent, Report } from "@ignis/contracts";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CaptureState } from "../src/bridge.ts";
import { FakeBridge, type FakeBridgeOptions } from "../src/fake-bridge.ts";
import type { UiLanguage } from "../src/i18n/index.ts";
import { Panel } from "../src/Panel.tsx";
import { REPORT_RETRY_MS } from "../src/use-review.ts";

const ACTIVE: CaptureState = { phase: "active", sources: ["mic"], warnings: [] };
const IDLE: CaptureState = { phase: "idle", sources: [], warnings: [] };
const SIGNED_IN = { signed_in: true, server_url: "https://api.example.test" };

const WORD: LearningEvent = {
  learning_event_id: "le_1",
  user_id: "usr_ana",
  language: "en",
  expression: "umbrella",
  meaning: "guarda-chuva",
  first_signal: "code_switch",
  learning_state: "ASSISTED",
  state_history: [],
  moments: 2,
};

const REPORT: Report = {
  report_id: "rep_1",
  session_id: "ses_1",
  created_at: "2026-11-24T17:00:00.000Z",
  body: {
    my_sentences: [],
    mistakes: [
      {
        kind: "grammar",
        topic: "verb_tense",
        said: "I finish yesterday.",
        better: "I finished yesterday.",
        why: "Passado.",
        count: 1,
      },
    ],
    words_needed: [{ expression: "postpone", meaning: "adiar", times: 1 }],
    went_well: ["Clear."],
    focus_next: "Past tense.",
  },
};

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
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function show(
  options: FakeBridgeOptions = {},
  language: UiLanguage = "en",
  prepare: (bridge: FakeBridge) => void = () => {},
) {
  act(() => root.unmount());
  root = createRoot(host);
  const bridge = new FakeBridge({ status: SIGNED_IN, ...options });
  prepare(bridge);
  await act(async () => root.render(<Panel bridge={bridge} language={language} />));
  return bridge;
}

const find = (selector: string) => host.querySelector<HTMLElement>(selector);
const click = (selector: string) =>
  act(async () => {
    const element = find(selector);
    if (!element) throw new Error(`nothing matches ${selector}`);
    element.click();
  });
const text = () => host.textContent ?? "";
const emit = (bridge: FakeBridge, capture: CaptureState) =>
  act(async () => bridge.emit({ type: "capture", capture }));
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const asked = (bridge: FakeBridge, command: string) =>
  bridge.fetches.filter((f) => f.command === command).length;
const choose = (state: string) =>
  act(async () => {
    const select = find('select[name="state"]') as HTMLSelectElement;
    select.value = state;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });

describe("a report without quotes (D-085, D-088)", () => {
  it("shows kinds, topics and counts, and no empty quote", async () => {
    const report = {
      report_id: "rep_2",
      session_id: "ses_2",
      created_at: "2026-11-24T17:00:00.000Z",
      body: {
        my_sentences: [],
        mistakes: [
          {
            kind: "grammar" as const,
            topic: "verb_tense" as const,
            said: "",
            better: "",
            why: "",
            count: 2,
          },
        ],
        words_needed: [],
        went_well: [],
        focus_next: "",
      },
    };
    await show({ data: { reports: [report] } });
    await click('[data-view="reports"]');
    await click('[data-report="rep_2"]');
    expect(text()).toContain("does not quote your sentences");
    expect(text()).not.toContain("You said");
    expect(text()).not.toContain("Next time");
  });
});

describe("fetching (D-019)", () => {
  it("fetches at launch and on demand, and nothing while signed out", async () => {
    const bridge = await show();
    expect(bridge.fetches.map((f) => f.command).sort()).toEqual([
      "digest",
      "me",
      "nextMeeting",
      "reports",
      "sharedTranscriptConsent",
      "words",
    ]);
    await click('[data-view="words"]');
    await click('[data-action="refresh"]');
    expect(asked(bridge, "words")).toBe(2);
    expect((await show({ status: {} })).fetches).toEqual([]);
    expect(find("nav")).toBeNull();
  });

  it("looks again after a stop until the report arrives", async () => {
    vi.useFakeTimers();
    const bridge = await show();
    await emit(bridge, ACTIVE);
    expect(find("nav")).toBeNull();
    await emit(bridge, IDLE);
    expect(asked(bridge, "reports")).toBe(2);
    expect(asked(bridge, "words")).toBe(2);
    await wait(REPORT_RETRY_MS[0] as number);
    expect(asked(bridge, "reports")).toBe(3);
    bridge.data.reports = [REPORT];
    await wait(REPORT_RETRY_MS[1] as number);
    expect(asked(bridge, "reports")).toBe(4);
    await wait(600_000);
    expect(asked(bridge, "reports")).toBe(4);
    await click('[data-view="reports"]');
    expect(find('[data-report="rep_1"]')).not.toBeNull();
  });

  it("gives up quietly when no report comes, after longer than the model's budget", async () => {
    expect(REPORT_RETRY_MS.reduce((a, b) => a + b, 0)).toBeGreaterThan(90_000);
    vi.useFakeTimers();
    const bridge = await show();
    await emit(bridge, ACTIVE);
    await emit(bridge, IDLE);
    for (const ms of [...REPORT_RETRY_MS, 600_000]) await wait(ms);
    expect(asked(bridge, "reports")).toBe(2 + REPORT_RETRY_MS.length);
    expect(find('[role="alert"]')).toBeNull();
  });

  it("drops everything at sign-out, also a reply still on its way", async () => {
    vi.useFakeTimers();
    let arrive: () => void = () => {};
    const bridge = await show({ data: { words: [WORD] } });
    await emit(bridge, ACTIVE);
    vi.spyOn(bridge, "words").mockImplementation(
      () =>
        new Promise((resolve) => {
          arrive = () => resolve({ items: [WORD], next_cursor: null });
        }),
    );
    await emit(bridge, IDLE);
    await click('[data-action="sign-out"]');
    await act(async () => arrive());
    const before = bridge.fetches.length;
    await wait(600_000);
    expect(bridge.fetches.length).toBe(before);
    expect(find("nav")).toBeNull();
    expect(text()).not.toContain("umbrella");
  });
});

describe("My words (F10)", () => {
  it("shows the state in the contract's labels and filters by it", async () => {
    const bridge = await show({ data: { words: [WORD] } });
    await click('[data-view="words"]');
    expect(find('[data-testid="word"]')?.textContent).toContain("Used with help");
    const labels = ["Hint shown", "Used with help", "Recalled in practice", "Used on your own"];
    for (const label of labels) expect(text()).toContain(label);
    await choose("REINFORCED");
    expect(bridge.fetches.at(-1)).toEqual({ command: "words", request: { state: "REINFORCED" } });
    expect(find('[data-testid="word"]')).toBeNull();
    expect(text()).toContain("No words here.");
  });

  it("asks for the next page and keeps the first", async () => {
    const second = { ...WORD, learning_event_id: "le_2", expression: "receipt" };
    const bridge = await show({}, "en", (fake) => {
      vi.spyOn(fake, "words").mockImplementation(async ({ cursor }) =>
        cursor ? { items: [second], next_cursor: null } : { items: [WORD], next_cursor: "c1" },
      );
    });
    await click('[data-view="words"]');
    await click('[data-action="more"]');
    expect(bridge.words).toHaveBeenLastCalledWith({ cursor: "c1" });
    expect(host.querySelectorAll('[data-testid="word"]')).toHaveLength(2);
    expect(find('[data-action="more"]')).toBeNull();
  });
});

describe("reports and digest (F9, F12)", () => {
  it("opens a report and goes back", async () => {
    const bridge = await show({ data: { reports: [REPORT] } }, "pt-BR");
    await click('[data-view="reports"]');
    await click('[data-report="rep_1"]');
    expect(bridge.fetches.at(-1)).toEqual({ command: "report", request: { report_id: "rep_1" } });
    for (const part of ["I finished yesterday.", "Passado.", "postpone", "Tempo verbal"]) {
      expect(text()).toContain(part);
    }
    await click('[data-action="back"]');
    expect(find('[data-report="rep_1"]')).not.toBeNull();
  });

  it("shows the week", async () => {
    await show({
      data: {
        digest: {
          week: "2026-W48",
          meetings: 3,
          words_needed: [],
          moved: [{ expression: "umbrella", language: "en", from: "DISCOVERED", to: "ASSISTED" }],
          encouragement: "Keep going.",
        },
      },
    });
    await click('[data-view="digest"]');
    for (const part of ["2026-W48", "Hint shown → Used with help", "Keep going."]) {
      expect(text()).toContain(part);
    }
  });

  it.each([
    ["words", "No words yet."],
    ["reports", "No reports yet."],
    ["digest", "Nothing for this week yet."],
  ] as const)("has loading, error and empty states: %s", async (view, empty) => {
    await show({}, "en", (fake) => {
      vi.spyOn(fake, view as "digest").mockReturnValue(new Promise(() => {}));
    });
    await click(`[data-view="${view}"]`);
    expect(text()).toContain("Loading…");
    expect(text()).not.toContain(empty);

    await show({}, "en", (fake) => {
      vi.spyOn(fake, view as "digest").mockRejectedValueOnce({ code: "server_unreachable" });
    });
    await click(`[data-view="${view}"]`);
    expect(find('[role="alert"]')?.textContent).toBe("The server could not be reached.");
    expect(text()).not.toContain(empty);
    await click('[data-action="refresh"]');
    expect(find('[role="alert"]')).toBeNull();
    expect(text()).toContain(empty);
  });

  it("comes back to the meeting view when a call is offered", async () => {
    const bridge = await show();
    await click('[data-view="digest"]');
    await act(async () => bridge.emit({ type: "call_detected", call: { app: "Zoom" } }));
    expect(find('[data-view="home"]')?.getAttribute("aria-current")).toBe("page");
    expect(text()).toContain("Zoom is using your microphone");
  });
});
