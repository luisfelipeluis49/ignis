import type { Me } from "@ignis/contracts";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App.tsx";
import { safeRedirect } from "../src/api.ts";
import en from "../src/i18n/en.json";
import es419 from "../src/i18n/es-419.json";
import ptBR from "../src/i18n/pt-BR.json";
import { Start } from "../src/screens/Start.tsx";
import { createSessionStore, isDataLink, takeLinkToken } from "../src/session.ts";
import { TEXT } from "../src/text.ts";

const API = "https://api.example.test";
const LATER = "2099-01-01T00:00:00.000Z";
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
const ADMIN: Me = { ...MEMBER, role: "admin" };

interface Asked {
  route: string;
  headers: Record<string, string>;
  body: unknown;
}

let host: HTMLDivElement;
let root: Root;
let asked: Asked[];
let replies: Record<string, [number, unknown]>;
const navigate = vi.fn();
const writes: Storage[] = [];

const fakeFetch = (async (input: string, init: RequestInit) => {
  const route = `${init.method} ${input.slice(`${API}/v1`.length)}`;
  const body = typeof init.body === "string" ? JSON.parse(init.body) : init.body;
  asked.push({ route, headers: init.headers as Record<string, string>, body });
  const [status, reply] = replies[route] ?? [404, { code: "not_found" }];
  return new Response(status === 204 ? null : JSON.stringify(reply), { status });
}) as typeof fetch;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const setItem = Storage.prototype.setItem;
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key, value) {
    writes.push(this);
    setItem.call(this, key, value);
  });
  asked = [];
  replies = {};
  writes.length = 0;
  navigate.mockReset();
  sessionStorage.clear();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  // The token is never written anywhere that outlives the tab.
  expect(writes.every((storage) => storage === sessionStorage)).toBe(true);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const show = async (linkToken: string | null = null) => {
  await act(async () =>
    root.render(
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

async function signedIn(me: Me) {
  createSessionStore().save({ token: "body.mac", expires_at: LATER });
  replies["GET /me"] = [200, me];
  await show();
}

const find = <T extends Element>(selector: string) => host.querySelector<T>(selector);
const get = <T extends Element = HTMLElement>(selector: string): T => {
  const element = find<T>(selector);
  if (!element) throw new Error(`nothing matches ${selector}`);
  return element;
};
const click = async (selector: string) => {
  await act(async () => get<HTMLElement>(selector).click());
  await act(async () => {
    await vi.dynamicImportSettled();
  });
};
const type = (selector: string, value: string) =>
  act(async () => {
    const input = get<HTMLInputElement>(selector);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
const routes = () => asked.map((request) => request.route);
const last = () => asked.at(-1) as Asked;
const text = () => host.textContent ?? "";

describe("sign-in (D-036, D-044)", () => {
  it("shows the company's logo until there is a session, then the mark beside the name", async () => {
    await show();
    expect(get(".logo").textContent).toBe("IgnisTalks");
    expect(get("h1").textContent).toBe("Ignis");
    expect(find("h1 img")).toBeNull();
    act(() => root.unmount());
    root = createRoot(host);
    await signedIn(MEMBER);
    expect(find(".logo")).toBeNull();
    // Decoration: the name beside it is what is read.
    expect(get<HTMLImageElement>("h1 img").getAttribute("alt")).toBe("");
    expect(get("h1").textContent).toBe("Ignis");
  });

  it("takes the token from the fragment and removes it from the history", () => {
    const history = { replaceState: vi.fn() } as unknown as History;
    const at = (pathname: string, hash: string) => ({ pathname, hash }) as Location;
    expect(takeLinkToken(at("/sign-in", "#token=abc-_1"), history)).toBe("abc-_1");
    expect(history.replaceState).toHaveBeenCalledWith(null, "", "/sign-in");
    expect(takeLinkToken(at("/", "#token=abc"), history)).toBeNull();
    expect(takeLinkToken(at("/sign-in", ""), history)).toBeNull();
  });

  it("exchanges only on a click, then shows the code to copy", async () => {
    replies["POST /auth/magic-link/exchange"] = [200, { token: "body.mac", expires_at: LATER }];
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { clipboard: { writeText }, languages: ["en"] });
    await show("emailed-token");
    expect(asked).toEqual([]);
    await click('[data-action="confirm"]');
    expect(last().body).toEqual({ token: "emailed-token" });
    expect(last().headers.authorization).toBeUndefined();
    expect(get<HTMLTextAreaElement>('textarea[name="code"]').value).toBe("body.mac");
    await click('[data-action="copy"]');
    expect(writeText).toHaveBeenCalledWith("body.mac");
    expect(createSessionStore().token()).toBe("body.mac");
  });

  it("says a used link was not accepted, and offers another", async () => {
    replies["POST /auth/magic-link/exchange"] = [401, { code: "unauthorized" }];
    await show("old");
    await click('[data-action="confirm"]');
    expect(text()).toContain("was not accepted");
    await click('[data-action="other-link"]');
    expect(find('input[name="email"]')).not.toBeNull();
  });

  it("asks for a link and says nothing about the address", async () => {
    replies["POST /auth/magic-link"] = [202, {}];
    await show();
    await type('input[name="email"]', " ana@example.test ");
    await click('[data-form="link"] button[type="submit"]');
    expect(last().body).toEqual({ email: "ana@example.test" });
    expect(text()).toContain("If that address has an account");
  });

  it("forgets a session the server no longer accepts, and an expired one", async () => {
    createSessionStore().save({ token: "body.mac", expires_at: LATER });
    replies["GET /me"] = [401, { code: "unauthorized" }];
    await show();
    expect(find('input[name="email"]')).not.toBeNull();
    expect(sessionStorage.length).toBe(0);
    const store = createSessionStore();
    store.save({ token: "body.mac", expires_at: "2000-01-01T00:00:00.000Z" });
    expect(store.token()).toBeNull();
  });
});

describe("a deactivated person's data link (D-089)", () => {
  it("opens deletion only, asks for no profile and shows no code", async () => {
    const at = (hash: string) => ({ pathname: "/sign-in", hash }) as Location;
    expect(isDataLink(at("#token=abc&for=data"))).toBe(true);
    expect(isDataLink(at("#token=abc"))).toBe(false);

    replies["POST /auth/magic-link/exchange"] = [200, { token: "body.mac", expires_at: LATER }];
    // Left by an export notice's link before the account was closed.
    const notice = { id: "00000000-0000-7000-8000-00000000000a", until: Date.now() + 60_000 };
    localStorage.setItem("ignis.open_job", JSON.stringify(notice));
    // That write is the test's own, not the app's.
    writes.length = 0;
    await act(async () =>
      root.render(
        <App
          apiUrl={API}
          session={createSessionStore()}
          linkToken="emailed-token"
          linkForData
          navigate={navigate}
          fetch={fakeFetch}
          language="en"
        />,
      ),
    );
    await click('[data-action="confirm"]');
    expect(text()).toContain("Your account is closed");
    expect(find('textarea[name="code"]')).toBeNull();
    expect(find("nav")).toBeNull();
    expect(find('[data-action="delete-data"]')).not.toBeNull();
    expect(find('[data-action="export"]')).toBeNull();
    expect(find('[data-testid="job"]')).toBeNull();
    expect(text()).not.toContain("Export first");
    expect(text()).toContain("ask Ignis or your company");
    expect(localStorage.getItem("ignis.open_job")).toBeNull();
    expect(routes()).toEqual(["POST /auth/magic-link/exchange"]);
    // A reload stays on that page.
    expect(createSessionStore().dataOnly()).toBe(true);
    await click('[data-action="sign-out"]');
    expect(find('input[name="email"]')).not.toBeNull();
    expect(createSessionStore().dataOnly()).toBe(false);
  });
});

describe("roles", () => {
  it("shows a member their own screens only", async () => {
    await signedIn(MEMBER);
    for (const view of ["profile", "calendar"]) {
      expect(find(`[data-view="${view}"]`)).not.toBeNull();
    }
    const admin = ["insights", "members", "terms", "integrations", "rooms", "settings"];
    for (const view of [...admin, "sso", "audit"]) {
      expect(find(`[data-view="${view}"]`)).toBeNull();
    }
    // The overview reads their own digest and reports, and nothing of the company.
    expect(routes().sort()).toEqual(["GET /me", "GET /me/digest", "GET /me/reports"]);
  });

  it("counts the person's own week on the overview", async () => {
    const moved = { expression: "postpone", language: "en", from: "ASSISTED" };
    replies["GET /me/digest"] = [
      200,
      {
        week: "2026-W49",
        meetings: 3,
        words_needed: [{ expression: "postpone", meaning: "adiar", times: 2 }],
        moved: [{ ...moved, to: "USED_INDEPENDENTLY" }],
        encouragement: "Well asked.",
      },
    ];
    replies["GET /me/reports"] = [200, { items: [], next_cursor: null }];
    await signedIn(MEMBER);
    const tiles = [...host.querySelectorAll('[data-testid="tiles"] .price')];
    expect(tiles.map((tile) => tile.textContent)).toEqual(["3", "1", "1", "1"]);
    await click('[data-action="go-practice"]');
    expect(find('[data-action="practice"]')).not.toBeNull();
  });

  it("shows the plan and seats to an admin only", async () => {
    replies["GET /company/plan"] = [200, { plan: "pilot", seats_used: 12 }];
    await signedIn(ADMIN);
    await click('[data-view="plan"]');
    expect(get('[data-testid="plan"]').textContent).toContain("12");
    expect(text()).toContain("Nothing is charged here.");
  });

  it("saves the profile", async () => {
    await signedIn(MEMBER);
    await click('[data-view="profile"]');
    replies["PATCH /me"] = [200, { ...MEMBER, display_name: "Ana B" }];
    await type('input[name="display_name"]', "Ana B");
    await click('[data-form="profile"] button[type="submit"]');
    expect(last().body).toEqual({
      display_name: "Ana B",
      native_language: "pt-BR",
      learning_language: "en",
    });
    expect(last().headers.authorization).toBe("Bearer body.mac");
    expect(text()).toContain("Saved");
  });
});

describe("administration", () => {
  const row = {
    user_id: "u2",
    email: "ben@example.test",
    display_name: "<img src=x onerror=alert(1)>",
    role: "member",
    team: null,
    status: "active",
  };

  it("adds a member, changes a role and deactivates after a second click", async () => {
    await signedIn(ADMIN);
    replies["GET /company/members"] = [200, { items: [row], next_cursor: null }];
    await click('[data-view="members"]');
    // The company's data is text, never markup.
    expect(find('img[src="x"]')).toBeNull();
    expect(text()).toContain("<img src=x");

    replies["POST /company/members"] = [409, { code: "email_taken", message: "server words" }];
    await type('[data-form="member"] input[name="email"]', "ben@example.test");
    await type('[data-form="member"] input[name="display_name"]', "Ben");
    await click('[data-form="member"] button[type="submit"]');
    expect(last().body).toEqual({
      email: "ben@example.test",
      display_name: "Ben",
      role: "member",
      native_language: "pt-BR",
      learning_language: "en",
    });
    expect(text()).toContain("already in use");
    expect(text()).not.toContain("server words");

    replies["POST /company/members"] = [422, { code: "domain_not_allowed", message: "refused" }];
    await click('[data-form="member"] button[type="submit"]');
    expect(text()).toContain("not on one of your company's email domains");

    replies["PATCH /company/members/u2"] = [200, { ...row, role: "admin" }];
    await act(async () => {
      const select = get<HTMLSelectElement>('[data-testid="member"] select');
      select.value = "admin";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(last().body).toEqual({ role: "admin" });

    replies["PATCH /company/members/u2"] = [200, { ...row, status: "deactivated" }];
    const before = asked.length;
    await click('[data-action="deactivate"]');
    expect(asked).toHaveLength(before);
    await click('[data-action="deactivate-yes"]');
    expect(last().body).toEqual({ status: "deactivated" });
    expect(find('[data-action="reactivate"]')).not.toBeNull();
  });

  it("approves a term and uploads a CSV as text/csv, listing the skipped lines", async () => {
    await signedIn(ADMIN);
    const term = {
      term_id: "t1",
      surface: "churn",
      language: "en",
      kind: "jargon",
      status: "proposed",
      meaning: "cancelamento",
      meaning_language: "pt-BR",
      plain: null,
    };
    replies["GET /company/terms"] = [200, { items: [term], next_cursor: null }];
    await click('[data-view="terms"]');
    replies["POST /company/terms/t1/approve"] = [200, { ...term, status: "approved" }];
    await click('[data-action="approve"]');
    expect(routes()).toContain("POST /company/terms/t1/approve");
    replies["POST /company/terms/t1/reject"] = [200, { ...term, status: "rejected" }];
    await click('[data-action="reject"]');
    expect(routes()).toContain("POST /company/terms/t1/reject");

    replies["POST /company/terms/import"] = [
      200,
      { imported: 2, skipped: [{ line: 4, reason: "exists" }] },
    ];
    const file = new File(["a,en,jargon,b,pt-BR,"], "terms.csv", {
      type: "application/vnd.ms-excel",
    });
    Object.defineProperty(get('input[type="file"]'), "files", { value: [file] });
    await click('[data-form="csv"] button[type="submit"]');
    const upload = asked.find((request) => request.route === "POST /company/terms/import");
    expect(upload?.headers["content-type"]).toBe("text/csv");
    expect(upload?.body).toBe(file);
    expect(text()).toContain("Imported: 2");
    expect(text()).toContain("Line 4: already in the glossary");
  });

  it("sends the whole settings object, refusing numbers out of range", async () => {
    await signedIn(ADMIN);
    const settings = {
      reports_enabled: true,
      notice_required: false,
      retention_days: 30,
      listener_help_enabled: false,
      listener_help_hours_cap: 20,
      report_retention_months: 12,
      audit_retention_months: 24,
    };
    replies["GET /company/settings"] = [200, settings];
    replies["PUT /company/settings"] = [200, settings];
    await click('[data-view="settings"]');
    await type('input[name="retention_days"]', "91");
    await click('[data-form="settings"] button[type="submit"]');
    expect(routes()).not.toContain("PUT /company/settings");
    await type('input[name="retention_days"]', "0");
    await type('input[name="listener_help_hours_cap"]', "");
    await click('input[name="notice_required"]');
    await click('[data-form="settings"] button[type="submit"]');
    expect(last().body).toEqual({
      ...settings,
      notice_required: true,
      retention_days: 0,
      listener_help_hours_cap: null,
    });
  });

  it("sends the retention months, and says when the plan does not allow them", async () => {
    await signedIn(ADMIN);
    const settings = {
      reports_enabled: true,
      notice_required: false,
      retention_days: 30,
      listener_help_enabled: false,
      listener_help_hours_cap: null,
      report_retention_months: 12,
      audit_retention_months: 24,
    };
    replies["GET /company/settings"] = [200, settings];
    replies["PUT /company/settings"] = [403, { code: "enterprise_only" }];
    await click('[data-view="settings"]');
    const save = () => click('[data-form="settings"] button[type="submit"]');
    for (const [name, value] of [
      ["report_retention_months", "13"],
      ["audit_retention_months", "11"],
    ] as const) {
      await type(`input[name="${name}"]`, value);
      await save();
      expect(routes()).not.toContain("PUT /company/settings");
      await type(`input[name="${name}"]`, "12");
    }
    await type('input[name="report_retention_months"]', "0");
    await type('input[name="audit_retention_months"]', "84");
    await save();
    expect(last().body).toEqual({
      ...settings,
      report_retention_months: 0,
      audit_retention_months: 84,
    });
    expect(text()).toContain("This needs the Enterprise plan.");
  });

  it("connects and disconnects the team's and one's own connections", async () => {
    await signedIn(ADMIN);
    replies["GET /integrations"] = [200, { items: [{ provider: "slack", status: "connected" }] }];
    await click('[data-view="integrations"]');
    replies["DELETE /integrations/slack"] = [204, null];
    await click('[data-provider="slack"] [data-action="disconnect"]');
    expect(routes()).toContain("DELETE /integrations/slack");
    replies["POST /integrations/google/connect"] = [403, { code: "enterprise_only" }];
    await click('[data-provider="google"] [data-action="connect"]');
    expect(text()).toContain("Enterprise plan");

    replies["GET /me/integrations"] = [200, { items: [] }];
    await click('[data-view="calendar"]');
    expect(find('[data-provider="slack"]')).toBeNull();
    replies["POST /me/integrations/google/connect"] = [
      200,
      { redirect_url: "javascript:alert(1)" },
    ];
    await click('[data-provider="google"] [data-action="connect"]');
    expect(navigate).not.toHaveBeenCalled();
    replies["POST /me/integrations/google/connect"] = [
      200,
      { redirect_url: "https://connect.example.test/x" },
    ];
    await click('[data-provider="google"] [data-action="connect"]');
    expect(navigate).toHaveBeenCalledWith("https://connect.example.test/x");
  });

  it("calls POST /auth/sign-out and clears local session even if revocation fails", async () => {
    await signedIn(MEMBER);
    replies["POST /auth/sign-out"] = [503, { code: "not_ready" }];
    await click('[data-action="sign-out"]');
    const calls = asked.filter((entry) => entry.route === "POST /auth/sign-out");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.headers.authorization).toBe("Bearer body.mac");
    expect(find('input[name="email"]')).not.toBeNull();
    expect(createSessionStore().token()).toBeNull();
  });

  it("replaces SSO with password login in the single sign-in card when demoLogin is enabled", async () => {
    await show();
    expect(find('input[name="demoPassword"]')).toBeNull();
    expect(find('[data-action="sso"]')).not.toBeNull();

    act(() => root.unmount());
    root = createRoot(host);
    await act(async () =>
      root.render(
        <App
          apiUrl={API}
          session={createSessionStore()}
          linkToken={null}
          demoLogin
          navigate={navigate}
          fetch={fakeFetch}
          language="en"
        />,
      ),
    );
    expect(host.querySelectorAll("form.card")).toHaveLength(1);
    expect(find('[data-action="sso"]')).toBeNull();
    expect(get<HTMLInputElement>('input[name="email"]').value).toBe("demo_ana@ycombinator.com");
    expect(find('input[name="demoPassword"]')).not.toBeNull();

    await type('input[name="demoPassword"]', "wrong");
    replies["POST /auth/demo"] = [401, { code: "invalid_credentials" }];
    await act(async () => {
      get<HTMLFormElement>('[data-form="link"]').requestSubmit();
    });
    expect(text()).toContain(en.error_invalid_credentials);

    await type('input[name="demoPassword"]', "right-pass");
    replies["POST /auth/demo"] = [200, { token: "demo.mac", expires_at: LATER }];
    await act(async () => {
      get<HTMLFormElement>('[data-form="link"]').requestSubmit();
    });
    expect(last().route).toBe("POST /auth/demo");
    expect(last().body).toEqual({ email: "demo_ana@ycombinator.com", password: "right-pass" });
    expect(createSessionStore().token()).toBe("demo.mac");
  });
});

describe("text and addresses", () => {
  const placeholders = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();

  it("has the same keys and placeholders in every language", () => {
    const keys = Object.keys(en).sort();
    for (const messages of [ptBR, es419]) {
      expect(Object.keys(messages).sort()).toEqual(keys);
      for (const [key, value] of Object.entries(en)) {
        const translated = (messages as Record<string, string>)[key];
        expect(translated).toBeTruthy();
        expect(placeholders(translated ?? "")).toEqual(placeholders(value));
      }
    }
  });

  it("follows only https, or http on this machine", () => {
    expect(safeRedirect("http://localhost:3003/x")).toBe("http://localhost:3003/x");
    for (const bad of ["http://example.test", "data:text/html,x", "/relative"]) {
      expect(safeRedirect(bad)).toBeNull();
    }
  });

  it("shows download link and preview install instructions on Start when configured", () => {
    act(() => root.render(<Start t={TEXT.en} downloadUrl="" />));
    expect(host.textContent).toContain(TEXT.en.startNoDownload);
    expect(find("a")).toBeNull();

    const releaseUrl = "https://github.com/luisfelipeluis49/ignis-releases/releases";
    act(() => root.render(<Start t={TEXT.en} downloadUrl={releaseUrl} />));
    const link = get<HTMLAnchorElement>("a");
    expect(link.href).toBe(releaseUrl);
    expect(link.target).toBe("_blank");
    expect(link.rel).toBe("noreferrer");
    expect(link.textContent).toBe(TEXT.en.startDownload);
    expect(host.textContent).toContain(TEXT.en.startInstallMacTitle);
    expect(host.textContent).toContain(TEXT.en.startInstallWinTitle);
  });
});
