// Guest invitation, voice consent and enrolment, with a fake server, socket and microphone.
import type { Me } from "@ignis/contracts";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App.tsx";
import en from "../src/i18n/en.json";
import { createSessionStore } from "../src/session.ts";
import { type EnrolSocketEvents, VOICE_CONSENT_VERSION, type VoiceDevices } from "../src/voice.ts";

const API = "https://api.example.test";
const MEMBER: Me = {
  user_id: "00000000-0000-7000-8000-000000000001",
  company_id: "00000000-0000-7000-8000-000000000002",
  email: "ana@example.test",
  display_name: "Ana",
  role: "member",
  native_language: "pt-BR",
  learning_language: "en",
  team: null,
  notice_required: false,
};
const NONE = { enrolled: false, consent_at: null, delete_after: null };

let host: HTMLDivElement;
let root: Root;
let asked: { route: string; body: unknown }[];
let replies: Record<string, [number, unknown]>;
let events: EnrolSocketEvents;
let sent: (string | Uint8Array)[];
let packet: (opus: Uint8Array) => void;
let micStopped: boolean;
let closed: boolean;

const devices: VoiceDevices = {
  socket: (_url, _token, given) => {
    events = given;
    return {
      send: (data) => sent.push(data),
      close: () => {
        closed = true;
      },
    };
  },
  mic: async (take) => {
    packet = take;
    return {
      stop: () => {
        micStopped = true;
      },
    };
  },
};

const fakeFetch = (async (input: string, init: RequestInit) => {
  const route = `${init.method} ${input.slice(`${API}/v1`.length)}`;
  asked.push({ route, body: typeof init.body === "string" ? JSON.parse(init.body) : undefined });
  const [status, reply] = replies[route] ?? [404, { code: "not_found" }];
  return new Response(status === 204 ? null : JSON.stringify(reply), { status });
}) as typeof fetch;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  asked = [];
  sent = [];
  micStopped = false;
  closed = false;
  replies = {};
  sessionStorage.clear();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const settle = () => act(() => new Promise((done) => setTimeout(done, 0)));
const find = <T extends Element = HTMLElement>(selector: string) => host.querySelector<T>(selector);
const click = async (selector: string) => {
  await act(async () => find<HTMLButtonElement>(selector)?.click());
  await settle();
};

async function show(me: Me) {
  replies["GET /me"] = [200, me];
  const session = createSessionStore();
  session.save({ token: "tok.en", expires_at: "2999-01-01T00:00:00.000Z" });
  await act(async () =>
    root.render(
      <App
        apiUrl={API}
        session={session}
        linkToken={null}
        navigate={() => {}}
        fetch={fakeFetch}
        language="en"
        voiceDevices={devices}
      />,
    ),
  );
  await act(async () => {
    await vi.dynamicImportSettled();
  });
  await settle();
}

let seq = 0;
const event = async (type: string, payload: unknown) => {
  const envelope = {
    v: "1.0",
    event_id: "evt_1",
    seq: ++seq,
    type,
    session_id: "ses_1",
    at: new Date().toISOString(),
    payload,
  };
  await act(async () => events.message(JSON.stringify(envelope)));
  await settle();
};
const state = (status: string) =>
  event("session.state", {
    status,
    mode: "voice_enrol",
    profile: "team",
    meeting_id: null,
    participants: [],
  });

describe("voice recognition", () => {
  it("is all a guest has, and records only after consent", async () => {
    replies["GET /me/voiceprint"] = [200, NONE];
    replies["POST /me/voiceprint"] = [
      200,
      { session_id: "ses_1", stream_url: "wss://api.example.test/s" },
    ];
    await show({ ...MEMBER, role: "guest" });
    const views = [...host.querySelectorAll("[data-view]")].map((b) => b.getAttribute("data-view"));
    // Their sentences (D-091), voice recognition, and their own data (D-080).
    expect(views).toEqual(["lines", "voice", "data"]);
    await click('[data-view="voice"]');
    expect(find('[data-testid="draft"]')?.textContent).toContain("DRAFT");
    expect(find('[data-testid="draft"]')?.textContent).toContain(VOICE_CONSENT_VERSION);
    // The server's constant (services/core/src/voice) says the same.
    expect(VOICE_CONSENT_VERSION).toBe("2026-11-26-draft");

    expect(find<HTMLButtonElement>('[data-action="enrol"]')?.disabled).toBe(true);
    expect(find<HTMLInputElement>('input[name="agree"]')?.checked).toBe(false);
    await click('input[name="agree"]');
    await click('[data-action="enrol"]');
    expect(asked.at(-1)).toEqual({
      route: "POST /me/voiceprint",
      body: { consent_text_version: VOICE_CONSENT_VERSION },
    });

    await act(async () => events.open());
    expect(JSON.parse(sent[0] as string)).toMatchObject({ mode: "voice_enrol", sources: ["mic"] });
    // No audio before the server says it is listening.
    expect(packet).toBeUndefined();
    await state("active");
    packet(new Uint8Array([1, 2, 3]));
    expect(sent[1]).toBeInstanceOf(Uint8Array);

    await click('[data-action="done"]');
    expect(micStopped).toBe(true);
    expect(JSON.parse(sent.at(-1) as string)).toEqual({ type: "session.stop", reason: "user" });
    const count = sent.length;
    packet(new Uint8Array([4]));
    expect(sent).toHaveLength(count);

    replies["GET /me/voiceprint"] = [
      200,
      { enrolled: true, consent_at: "2026-11-26T12:00:00Z", delete_after: "2029-11-26T12:00:00Z" },
    ];
    await state("stopped");
    expect(closed).toBe(true);
    expect(find('[data-testid="enrolled"]')?.textContent).toContain("2029");

    replies["DELETE /me/voiceprint"] = [204, null];
    replies["GET /me/voiceprint"] = [200, NONE];
    await click('[data-action="delete-voice"]');
    expect(asked.some((a) => a.route === "DELETE /me/voiceprint")).toBe(true);
    expect(find('[data-testid="enrolled"]')).toBeNull();
  });

  it("says when it is switched off", async () => {
    await show(MEMBER);
    await click('[data-view="voice"]');
    expect(host.textContent).toContain(en.voiceOff);
    expect(find('[data-action="enrol"]')).toBeNull();
  });
});

describe("guests", () => {
  it("are invited by any member", async () => {
    replies["POST /company/guests"] = [201, { user_id: MEMBER.user_id }];
    await show(MEMBER);
    await click('[data-view="guests"]');
    for (const [name, value] of [
      ["email", " gil@outside.test "],
      ["display_name", "Gil"],
    ]) {
      const input = find<HTMLInputElement>(`input[name="${name}"]`) as HTMLInputElement;
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      await act(async () => {
        set?.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
    }
    await click('[data-form="guest"] button[type="submit"]');
    expect(asked.at(-1)).toEqual({
      route: "POST /company/guests",
      body: {
        email: "gil@outside.test",
        display_name: "Gil",
        native_language: "en",
        learning_language: "pt-BR",
      },
    });
    expect(host.textContent).toContain("Gil was added");
  });
});
