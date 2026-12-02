import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import { FakeBridge } from "../src/fake-bridge.ts";
import { Panel } from "../src/Panel.tsx";
import {
  ACTIVE,
  badge,
  click,
  commands,
  emit,
  find,
  get,
  IDLE,
  marked,
  SIGNED_IN,
  setupPanel,
  show,
  state,
  type,
} from "./panel-harness.tsx";

setupPanel();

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
    expect(state.host.innerHTML).not.toContain("abc.def");
  });

  it("asks for a sign-in link and says nothing about the address", async () => {
    const bridge = await show();
    await type('input[name="server"]', "http://localhost:8080");
    await click('[data-action="send-link"]');
    expect(state.host.textContent).toContain("Enter your email address.");
    await type('input[name="email"]', " ana@example.test ");
    await click('[data-action="send-link"]');
    expect(bridge.calls).toEqual([
      {
        command: "requestSignInLink",
        request: { server_url: "http://localhost:8080", email: "ana@example.test" },
      },
    ]);
    expect(state.host.textContent).toContain("If that address has an account");
  });

  it("lets the address be empty where the shell can find it, and sends the email", async () => {
    const bridge = await show({
      status: { signed_in: false, server_url: null, finds_server: true },
    });
    expect(state.host.textContent).toContain("Only the part of your email address after the @");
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
    expect(state.host.textContent).toContain("Saved");
  });

  it("refuses an address that is not http or https, and an empty token", async () => {
    const bridge = await show();
    await type('input[name="server"]', "file:///tmp");
    await click('button[type="submit"]');
    expect(state.host.textContent).toContain("starts with http://");
    await type('input[name="server"]', "https://api.example.test");
    await click('button[type="submit"]');
    expect(state.host.textContent).toContain("Paste your code.");
    expect(bridge.calls).toEqual([]);
  });

  it("shows a refused token in the person's language, not the server's message", async () => {
    const bridge = await show({}, "pt-BR");
    vi.spyOn(bridge, "signIn").mockRejectedValue({ code: "unauthorized", message: "server text" });
    await type('input[name="server"]', "https://api.example.test");
    await type('input[name="token"]', "x");
    await click('button[type="submit"]');
    expect(get('[role="alert"]').textContent).toContain("O código ou o acesso não foi aceito");
    expect(state.host.textContent).not.toContain("server text");
    expect(find('input[name="token"]')).not.toBeNull();
  });
});

describe("start and stop (F1)", () => {
  it("never starts by itself, also when a call is detected and marked", async () => {
    const bridge = await show({ status: SIGNED_IN });
    await emit(bridge, { type: "call_detected", call: { app: "Zoom" } });
    expect(state.host.textContent).toContain("Zoom is using your microphone");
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
    expect(state.host.textContent).toContain("Reconnecting");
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
    expect(state.host.textContent).toContain("The call ended, so Ignis was stopped.");
  });

  it("says nothing about stopping when Ignis was never on during the call", async () => {
    const bridge = await show({ status: SIGNED_IN });
    await emit(bridge, { type: "call_detected", call: { app: null } });
    await emit(bridge, { type: "call_ended" });
    expect(state.host.textContent).not.toContain("so Ignis was stopped");
  });

  it("does not claim the call end stopped Ignis after the person had stopped it", async () => {
    const bridge = await show({ status: SIGNED_IN });
    await emit(bridge, { type: "call_detected", call: { app: null } });
    await click('input[name="cross_language"]');
    await click('[data-action="start"]');
    await click('[data-action="stop"]');
    await emit(bridge, { type: "call_ended" });
    expect(state.host.textContent).not.toContain("so Ignis was stopped");
  });

  it("takes a stop from outside the panel (the tray) as the person's own", async () => {
    const bridge = await show({ status: SIGNED_IN });
    await emit(bridge, { type: "call_detected", call: { app: null } });
    await emit(bridge, { type: "capture", capture: ACTIVE });
    await emit(bridge, { type: "stopped_by_person" });
    await emit(bridge, { type: "capture", capture: IDLE });
    await emit(bridge, { type: "call_ended" });
    expect(commands(bridge)).toEqual([]);
    expect(state.host.textContent).not.toContain("so Ignis was stopped");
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

describe("loading", () => {
  it("offers to try again when the shell does not answer", async () => {
    const bridge = new FakeBridge({ status: SIGNED_IN });
    vi.spyOn(bridge, "status").mockRejectedValueOnce(new Error("no shell"));
    await act(async () => state.root.render(<Panel bridge={bridge} language="en" />));
    expect(find('input[name="token"]')).toBeNull();
    await click('[role="alert"] button');
    expect(find('[data-action="start"]')).not.toBeNull();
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
