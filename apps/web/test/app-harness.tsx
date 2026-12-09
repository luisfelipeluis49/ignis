import type { Me } from "@ignis/contracts";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, vi } from "vitest";
import { App } from "../src/App.tsx";
import { createSessionStore } from "../src/session.ts";

export const API = "https://api.example.test";
export const LATER = "2099-01-01T00:00:00.000Z";
export const MEMBER: Me = {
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
export const ADMIN: Me = { ...MEMBER, role: "admin" };

export interface Asked {
  route: string;
  headers: Record<string, string>;
  body: unknown;
}

export const state = {
  host: null as unknown as HTMLDivElement,
  root: null as unknown as Root,
};
export const asked: Asked[] = [];
export const replies: Record<string, [number, unknown]> = {};
export const navigate = vi.fn();
export const writes: Storage[] = [];

export const fakeFetch = (async (input: string, init: RequestInit) => {
  const route = `${init.method} ${input.slice(`${API}/v1`.length)}`;
  const body = typeof init.body === "string" ? JSON.parse(init.body) : init.body;
  asked.push({ route, headers: init.headers as Record<string, string>, body });
  const [status, reply] = replies[route] ?? [404, { code: "not_found" }];
  return new Response(status === 204 ? null : JSON.stringify(reply), { status });
}) as typeof fetch;

export function setupApp() {
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const setItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key, value) {
      writes.push(this);
      setItem.call(this, key, value);
    });
    asked.length = 0;
    for (const key of Object.keys(replies)) delete replies[key];
    writes.length = 0;
    navigate.mockReset();
    sessionStorage.clear();
    state.host = document.createElement("div");
    document.body.append(state.host);
    state.root = createRoot(state.host);
  });

  afterEach(() => {
    act(() => state.root.unmount());
    state.host.remove();
    // The token is never written anywhere that outlives the tab.
    expect(writes.every((storage) => storage === sessionStorage)).toBe(true);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
}

export function remount() {
  act(() => state.root.unmount());
  state.root = createRoot(state.host);
}

export const show = async (linkToken: string | null = null) => {
  await act(async () =>
    state.root.render(
      <App
        apiUrl={API}
        session={createSessionStore()}
        linkToken={linkToken}
        navigate={navigate}
        fetch={fakeFetch}
        language="en"
      />,
    ),
  );
  await act(async () => {
    await vi.dynamicImportSettled();
  });
};

export async function signedIn(me: Me) {
  createSessionStore().save({ token: "body.mac", expires_at: LATER });
  replies["GET /me"] = [200, me];
  await show();
}

export const find = <T extends Element>(selector: string) => state.host.querySelector<T>(selector);
export const get = <T extends Element = HTMLElement>(selector: string): T => {
  const element = find<T>(selector);
  if (!element) throw new Error(`nothing matches ${selector}`);
  return element;
};
export const click = async (selector: string) => {
  await act(async () => get<HTMLElement>(selector).click());
  await act(async () => {
    await vi.dynamicImportSettled();
  });
};
export const type = (selector: string, value: string) =>
  act(async () => {
    const input = get<HTMLInputElement>(selector);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
export const routes = () => asked.map((request) => request.route);
export const last = () => asked.at(-1) as Asked;
export const text = () => state.host.textContent ?? "";
