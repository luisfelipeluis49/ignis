// The phone in a room and the admin's rooms screens, with a fake server and a fake socket.
import type { Me, Room, ServerEvent } from "@ignis/contracts";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App.tsx";
import en from "../src/i18n/en.json";
import ptBR from "../src/i18n/pt-BR.json";
import { pendingJoinCode, takeJoinCode } from "../src/join.ts";
import type { OpenRoomSocket, RoomSocketEvents } from "../src/room.ts";
import { createSessionStore } from "../src/session.ts";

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
const ROOM: Room = {
  room_id: "00000000-0000-7000-8000-0000000000aa",
  name: "Ipê",
  profile: "team",
  interpreter_allowed: false,
  greeting_on: false,
  join_code: "ABCD1234",
  device_id: null,
};
const DEVICE_ID = "00000000-0000-7000-8000-0000000000bb";
const JOINED = {
  session_id: "ses_1",
  stream_url: "wss://api.example.test/v1/stream?session=ses_1",
  meeting_id: "mtg_1",
  profile: "boardroom",
};

let host: HTMLDivElement;
let root: Root;
let asked: { route: string; body: unknown }[];
type Reply = [number, unknown];
let replies: Record<string, Reply | Promise<Reply>>;
let sockets: {
  url: string;
  token: string;
  events: RoomSocketEvents;
  sent: Record<string, unknown>[];
  closed: boolean;
}[];
let seq: number;

const fakeFetch = (async (input: string, init: RequestInit) => {
  const route = `${init.method} ${input.slice(`${API}/v1`.length)}`;
  asked.push({ route, body: typeof init.body === "string" ? JSON.parse(init.body) : init.body });
  const [status, reply] = await (replies[route] ?? [404, { code: "not_found" }]);
  return new Response(status === 204 ? null : JSON.stringify(reply), { status });
}) as typeof fetch;

const open: OpenRoomSocket = (url, token, events) => {
  const socket = { url, token, events, sent: [] as Record<string, unknown>[], closed: false };
  sockets.push(socket);
  return {
    send: (data) => socket.sent.push(JSON.parse(data)),
    close: () => {
      socket.closed = true;
    },
  };
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  asked = [];
  sockets = [];
  seq = 0;
  replies = {};
  sessionStorage.clear();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function signedIn(me: Me, options: { code?: string; socket?: OpenRoomSocket | null } = {}) {
  createSessionStore().save({ token: "body.mac", expires_at: "2099-01-01T00:00:00.000Z" });
  replies["GET /me"] = [200, me];
  const socket = options.socket === undefined ? open : options.socket;
  await act(async () =>
    root.render(
      <App
        apiUrl={API}
        session={createSessionStore()}
        linkToken={null}
        joinCode={options.code ?? null}
        {...(socket ? { openRoomSocket: socket } : {})}
        navigate={() => {}}
        fetch={fakeFetch}
        language="en"
      />,
    ),
  );
  await act(async () => {
    await vi.dynamicImportSettled();
  });
}

const find = <T extends Element>(selector: string) => host.querySelector<T>(selector);
const get = <T extends Element = HTMLElement>(selector: string): T => {
  const element = find<T>(selector);
  if (!element) throw new Error(`nothing matches ${selector}`);
  return element;
};
const click = (selector: string) => act(async () => get<HTMLElement>(selector).click());
const type = (selector: string, value: string) =>
  act(async () => {
    const input = get<HTMLInputElement>(selector);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
const text = () => host.textContent ?? "";
const socket = () => {
  const last = sockets.at(-1);
  if (!last) throw new Error("no socket");
  return last;
};

async function server(type: ServerEvent["type"], payload: unknown, at = new Date()) {
  seq++;
  const envelope = { v: "1.0", event_id: `evt_${seq}`, seq, session_id: "ses_1" };
  const event = { ...envelope, type, at: at.toISOString(), payload };
  await act(async () => socket().events.message(JSON.stringify(event)));
}

const state = (status: "active" | "stopped") =>
  server("session.state", {
    status,
    mode: "meeting",
    profile: "boardroom",
    meeting_id: "mtg_1",
    participants: [],
  });

const card = (id: string) =>
  server("card.shown", {
    intervention_id: id,
    kind: "word_hint",
    signal: "code_switch",
    targets: [MEMBER.user_id],
    expression: "postpone",
    meaning: "adiar",
    language: "en",
    plain: null,
    example: null,
    said: "adiar",
    candidates: null,
    meaning_source: null,
    tier: 1,
    expires_at: new Date(Date.now() + 8000).toISOString(),
  });

async function joinRoom() {
  replies["POST /rooms/ABCD1234/join"] = [200, JOINED];
  await signedIn(MEMBER, { code: "ABCD1234" });
  await click('[data-form="join"] button[type="submit"]');
  await act(async () => socket().events.open());
  await state("active");
}

describe("the join link", () => {
  it("takes the code from the fragment, out of the address, for this tab", () => {
    const history = { replaceState: vi.fn() } as unknown as History;
    const at = (pathname: string, hash: string) => ({ pathname, hash }) as Location;
    expect(takeJoinCode(at("/join", "#code=ABCD1234"), history)).toBe("ABCD1234");
    expect(history.replaceState).toHaveBeenCalledWith(null, "", "/join");
    expect(pendingJoinCode()).toBe("ABCD1234");
    expect(takeJoinCode(at("/", "#code=x"), history)).toBeNull();
  });
});

describe("a phone in a room", () => {
  it("joins only on a tap, then starts with no audio source", async () => {
    replies["POST /rooms/ABCD1234/join"] = [200, JOINED];
    await signedIn(MEMBER, { code: "ABCD1234" });
    expect(get<HTMLInputElement>('input[name="join_code"]').value).toBe("ABCD1234");
    expect(asked.map((a) => a.route)).toEqual(["GET /me"]);
    await click('[data-form="join"] button[type="submit"]');
    expect(socket()).toMatchObject({ url: JOINED.stream_url, token: "body.mac" });
    expect(get<HTMLButtonElement>('[data-action="claim"]').disabled).toBe(true);
    await act(async () => socket().events.open());
    expect(socket().sent).toEqual([
      {
        type: "session.start",
        mode: "meeting",
        profile: "boardroom",
        meeting_hint: { calendar_event_id: null, join_code: null },
        sources: [],
        client: { kind: "phone", version: "web", os: "web" },
      },
    ]);
    await state("active");
    expect(text()).toContain(en.inRoom);
  });

  it("asks for the room button while waiting, and can try again after the time is up", async () => {
    let answer: (reply: Reply) => void = () => {};
    replies["POST /rooms/ABCD1234/join"] = new Promise((resolve) => {
      answer = resolve;
    });
    await signedIn(MEMBER, { code: "ABCD1234" });
    await click('[data-form="join"] button[type="submit"]');
    expect(get('[role="status"]').textContent).toBe(en.askForButton);
    await act(async () => answer([403, { code: "not_admitted", message: "no" }]));
    expect(text()).toContain(en.error_not_admitted);
    expect(text()).not.toContain(en.askForButton);
    expect(sockets).toHaveLength(0);
    replies["POST /rooms/ABCD1234/join"] = [200, JOINED];
    await click(".error button");
    expect(sockets).toHaveLength(1);
  });

  it("claims a seat and shows what the server says of it", async () => {
    await joinRoom();
    await click('[data-action="claim"]');
    expect(socket().sent.at(-1)).toEqual({ type: "seat.claim" });
    await server("seat.state", { bound: false, angle_deg: null });
    expect(get('[data-testid="seat"]').textContent).toBe(en.seatFree);
    await server("seat.state", { bound: true, angle_deg: 40 });
    expect(get('[data-testid="seat"]').textContent).toBe(en.seatBound);
  });

  it("shows its cards with feedback, and nothing anybody said", async () => {
    await joinRoom();
    await server("transcript.line", {
      segment_id: "seg_1",
      speaker: { user_id: null, label: "Other speaker 1" },
      text: "a colleague's words",
      language: "en",
      at: new Date().toISOString(),
      final: true,
    });
    await server("translation", {
      segment_id: "seg_1",
      text: "palavras de outra pessoa",
      language: "pt-BR",
      spoken: true,
    });
    await card("int_1");
    expect(text()).toContain("postpone");
    expect(text()).not.toContain("colleague");
    expect(text()).not.toContain("outra pessoa");
    await click('[data-verdict="helpful"]');
    expect(socket().sent.at(-1)).toEqual({
      type: "card.feedback",
      intervention_id: "int_1",
      verdict: "helpful",
    });
    expect(find('[data-testid="card"]')).toBeNull();
  });

  it("removes a card at its end, and ignores an event it already applied", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    await joinRoom();
    await card("int_1");
    seq -= 1;
    await server("card.cleared", { intervention_id: "int_1" });
    expect(find('[data-testid="card"]')).not.toBeNull();
    await act(async () => vi.advanceTimersByTime(9000));
    expect(find('[data-testid="card"]')).toBeNull();
  });

  it("leaves on a tap, and when the person goes elsewhere in the app", async () => {
    await joinRoom();
    await click('[data-action="leave"]');
    expect(socket().sent.at(-1)).toEqual({ type: "session.stop", reason: "user" });
    expect(socket().closed).toBe(true);
    await type('input[name="join_code"]', "ABCD1234");
    await click('[data-form="join"] button[type="submit"]');
    await act(async () => socket().events.open());
    await click('[data-view="profile"]');
    expect(socket().sent.at(-1)).toEqual({ type: "session.stop", reason: "user" });
    expect(socket().closed).toBe(true);
  });

  it("says when the meeting ended and when the connection was lost", async () => {
    await joinRoom();
    await card("int_1");
    await state("stopped");
    expect(text()).toContain(en.roomEnded);
    expect(text()).not.toContain("postpone");
    await type('input[name="join_code"]', "ABCD1234");
    await click('[data-form="join"] button[type="submit"]');
    await act(async () => socket().events.closed());
    expect(text()).toContain(en.roomLost);
  });

  it("says that there is no active meeting, or no such room", async () => {
    replies["POST /rooms/ABCD1234/join"] = [409, { code: "no_active_meeting", message: "x" }];
    await signedIn(MEMBER, { code: "ABCD1234" });
    await click('[data-form="join"] button[type="submit"]');
    expect(text()).toContain(en.error_no_active_meeting);
    await type('input[name="join_code"]', "NOPE");
    await click('[data-form="join"] button[type="submit"]');
    expect(text()).toContain(en.unknownCode);
    expect(sockets).toHaveLength(0);
  });

  it("keeps the screen awake while joined, where the browser allows", async () => {
    const release = vi.fn(async () => {});
    const request = vi.fn(async () => ({ release }));
    vi.stubGlobal("navigator", { languages: ["en"], wakeLock: { request } });
    await joinRoom();
    expect(request).toHaveBeenCalledWith("screen");
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    expect(request).toHaveBeenCalledTimes(2);
    expect(text()).not.toContain(en.keepAwake);
    await click('[data-action="leave"]');
    expect(release).toHaveBeenCalled();
  });

  it("says when it cannot keep the screen awake", async () => {
    vi.stubGlobal("navigator", { languages: ["en"] });
    await joinRoom();
    expect(text()).toContain(en.keepAwake);
  });

  it("opens the browser's socket with the token as a subprotocol (D-063)", async () => {
    const opened: unknown[] = [];
    vi.stubGlobal(
      "WebSocket",
      class {
        constructor(url: string, protocols: string[]) {
          opened.push([url, protocols]);
        }
        close() {}
      },
    );
    replies["POST /rooms/ABCD1234/join"] = [200, JOINED];
    await signedIn(MEMBER, { code: "ABCD1234", socket: null });
    await click('[data-form="join"] button');
    const token = expect.stringMatching(/^ignis\.token\./);
    expect(opened).toEqual([[expect.stringContaining("session="), ["ignis.v1", token]]]);
  });
});

describe("rooms (admins)", () => {
  const admin: Me = { ...MEMBER, role: "admin" };
  const row = () => get('[data-testid="room"]');
  const check = (name: string) => get<HTMLInputElement>(`input[name="${name}"]`);

  async function rooms(room: Room = ROOM) {
    replies["GET /rooms"] = [200, { items: [room] }];
    await signedIn(admin);
    await click('[data-view="rooms"]');
  }

  it("lists and creates rooms, with the join code and link", async () => {
    await rooms();
    expect(row().textContent).toContain("ABCD1234");
    expect(row().textContent).toContain("/join#code=ABCD1234");
    replies["POST /rooms"] = [201, ROOM];
    await type('input[name="room_name"]', " Ipê ");
    await click('[data-form="room"] button[type="submit"]');
    expect(asked.find((a) => a.route === "POST /rooms")?.body).toEqual({ name: "Ipê" });
  });

  it("sets the profile and greeting, and shows the room as the server left it", async () => {
    await rooms();
    expect(check("interpreter_allowed").disabled).toBe(true);
    const route = `PATCH /rooms/${ROOM.room_id}`;
    replies[route] = [200, { ...ROOM, greeting_on: true }];
    await click('input[name="greeting_on"]');
    expect(asked.at(-1)?.body).toEqual({ greeting_on: true });
    expect(check("greeting_on").checked).toBe(true);
    replies[route] = [200, { ...ROOM, profile: "boardroom" }];
    await act(async () => {
      const select = get<HTMLSelectElement>('select[name="room_profile"]');
      select.value = "boardroom";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(asked.at(-1)?.body).toEqual({ profile: "boardroom" });
    expect(check("interpreter_allowed").disabled).toBe(false);
    expect(check("greeting_on").disabled).toBe(true);
    replies[route] = [200, { ...ROOM, profile: "boardroom", interpreter_allowed: true }];
    await click('input[name="interpreter_allowed"]');
    expect(asked.at(-1)?.body).toEqual({ interpreter_allowed: true });
  });

  it("pairs with the code, and revokes only after a confirmation", async () => {
    await rooms();
    await type('input[name="pairing_code"]', "WRONG");
    await click('[data-form="pair"] button');
    expect(text()).toContain(en.pairingRefused);
    replies["POST /devices/room/pair"] = [201, { device_id: DEVICE_ID }];
    await type('input[name="pairing_code"]', " 123456 ");
    await click('[data-form="pair"] button');
    expect(asked.at(-1)?.body).toEqual({ room_id: ROOM.room_id, pairing_code: "123456" });
    replies[`DELETE /devices/${DEVICE_ID}`] = [204, null];
    await click('[data-action="revoke"]');
    expect(asked.at(-1)?.route).toBe("POST /devices/room/pair");
    await click('[data-action="revoke-yes"]');
    expect(asked.at(-1)?.route).toBe(`DELETE /devices/${DEVICE_ID}`);
    expect(find('[data-form="pair"]')).not.toBeNull();
  });
});

it("has every text in both languages", () => {
  expect(Object.keys(ptBR).sort()).toEqual(Object.keys(en).sort());
});
