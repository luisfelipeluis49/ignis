import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { BridgeEvent } from "@ignis/ui";
import { beforeEach, describe, expect, it, vi } from "vitest";

const tauri = vi.hoisted(() => ({
  invoked: [] as unknown[][],
  handlers: new Map<string, (event: { payload: unknown }) => void>(),
  inShell: false,
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (...args: unknown[]) => void tauri.invoked.push(args),
  isTauri: () => tauri.inShell,
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (name: string, handler: (event: { payload: unknown }) => void) => {
    tauri.handlers.set(name, handler);
    return () => tauri.handlers.delete(name);
  },
}));

const { createBridge } = await import("./bridge.ts");
const { EVENTS, tauriBridge } = await import("./tauri-bridge.ts");

beforeEach(() => {
  tauri.invoked.length = 0;
  tauri.handlers.clear();
});

describe("Tauri bridge", () => {
  // These names are what the Rust shell must implement.
  it("invokes the shell's commands with one request argument", async () => {
    await tauriBridge.signIn({ server_url: "https://x.test", token: "t" });
    await tauriBridge.start({ cross_language: true, sources: ["mic"] });
    await tauriBridge.practice();
    await tauriBridge.setSayAskedWords({ on: true });
    await tauriBridge.setScreenSharing({ on: true });
    await tauriBridge.stop();
    await tauriBridge.status();
    await tauriBridge.feedback({ intervention_id: "int_1", verdict: "wrong" });
    await tauriBridge.words({ state: "ASSISTED" });
    await tauriBridge.reports({});
    await tauriBridge.report({ report_id: "rep_1" });
    await tauriBridge.digest();
    await tauriBridge.nextMeeting();
    await tauriBridge.requestSignInLink({ server_url: "https://x.test", email: "a@b.test" });
    await tauriBridge.me();
    await tauriBridge.updateMe({ display_name: "Ana" });
    await tauriBridge.sharedTranscriptConsent();
    await tauriBridge.signOut();
    expect(tauri.invoked).toEqual([
      ["sign_in", { request: { server_url: "https://x.test", token: "t" } }],
      ["start_session", { request: { cross_language: true, sources: ["mic"] } }],
      ["start_practice"],
      ["set_say_asked_words", { request: { on: true } }],
      ["set_screen_sharing", { request: { on: true } }],
      ["stop_session"],
      ["get_status"],
      ["send_feedback", { request: { intervention_id: "int_1", verdict: "wrong" } }],
      ["get_words", { request: { state: "ASSISTED" } }],
      ["get_reports", { request: {} }],
      ["get_report", { request: { report_id: "rep_1" } }],
      ["get_digest"],
      ["get_next_meeting"],
      ["request_sign_in_link", { request: { server_url: "https://x.test", email: "a@b.test" } }],
      ["get_me"],
      ["update_me", { request: { display_name: "Ana" } }],
      ["get_shared_transcript_consent"],
      ["sign_out"],
    ]);
  });

  it("maps the shell's events and stops listening", async () => {
    const events: BridgeEvent[] = [];
    const unsubscribe = await tauriBridge.subscribe((event) => events.push(event));
    expect([...tauri.handlers.keys()].sort()).toEqual(Object.values(EVENTS).sort());
    tauri.handlers.get("ignis://call-detected")?.({ payload: { app: "Zoom" } });
    tauri.handlers.get("ignis://call-ended")?.({ payload: null });
    tauri.handlers.get("ignis://stopped-by-person")?.({ payload: null });
    tauri.handlers.get("ignis://speaking")?.({ payload: true });
    tauri.handlers.get("ignis://screen-sharing")?.({ payload: true });
    tauri.handlers.get("ignis://card-shown")?.({ payload: { seq: 1 } });
    tauri.handlers.get("ignis://card-cleared")?.({ payload: { intervention_id: "int_1" } });
    tauri.handlers.get("ignis://suggestion-shown")?.({ payload: { seq: 2 } });
    expect(events).toEqual([
      { type: "call_detected", call: { app: "Zoom" } },
      { type: "call_ended" },
      { type: "stopped_by_person" },
      { type: "speaking", speaking: true },
      { type: "screen_sharing", on: true },
      { type: "card", event: { seq: 1 } },
      { type: "card_cleared", cleared: { intervention_id: "int_1" } },
      { type: "suggestion", event: { seq: 2 } },
    ]);
    unsubscribe();
    expect(tauri.handlers.size).toBe(0);
  });

  it("uses the fake, marked as a demo, only outside the shell", () => {
    expect(createBridge().demo).toBe(true);
    tauri.inShell = true;
    expect(createBridge()).toEqual({ bridge: tauriBridge, demo: false });
    tauri.inShell = false;
  });
});

describe("webview code", () => {
  // The contracts' runtime validators need `unsafe-eval`, which the CSP forbids.
  it("imports only types from @ignis/contracts, logs nothing and stores nothing", () => {
    const sources = ["./", "../../../packages/ui/src/"].flatMap((dir) => {
      const path = fileURLToPath(new URL(dir, import.meta.url));
      return readdirSync(path, { recursive: true, encoding: "utf8" })
        .filter((file) => /\.tsx?$/.test(file) && !file.includes(".test."))
        .map((file) => readFileSync(`${path}${file}`, "utf8"));
    });
    const imports = sources.flatMap(
      (source) => source.match(/^(import|export)[^;]*?from "@ignis\/contracts[^"]*"/gm) ?? [],
    );
    expect(imports.length).toBeGreaterThan(0);
    for (const statement of imports) expect(statement).toMatch(/^(import|export) type /);
    for (const source of sources) {
      expect(source).not.toMatch(/console\.|localStorage|sessionStorage|indexedDB/);
    }
  });
});
