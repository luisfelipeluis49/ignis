import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import { App } from "../src/App.tsx";
import { safeRedirect } from "../src/api.ts";
import en from "../src/i18n/en.json";
import es419 from "../src/i18n/es-419.json";
import ptBR from "../src/i18n/pt-BR.json";
import { Start } from "../src/screens/Start.tsx";
import { createSessionStore, isDataLink, takeLinkToken } from "../src/session.ts";
import { TEXT } from "../src/text.ts";
import {
  ADMIN,
  API,
  asked,
  click,
  fakeFetch,
  find,
  get,
  LATER,
  last,
  MEMBER,
  navigate,
  remount,
  replies,
  routes,
  setupApp,
  show,
  signedIn,
  state,
  text,
  type,
  writes,
} from "./app-harness.tsx";

setupApp();

describe("sign-in (D-036, D-044)", () => {
  it("shows the company's logo until there is a session, then the mark beside the name", async () => {
    await show();
    expect(get(".logo").textContent).toBe("IgnisTalks");
    expect(get("h1").textContent).toBe("Ignis");
    expect(find("h1 img")).toBeNull();
    remount();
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
      state.root.render(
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
    const tiles = [...state.host.querySelectorAll('[data-testid="tiles"] .price')];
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
    act(() => state.root.render(<Start t={TEXT.en} downloadUrl="" />));
    expect(state.host.textContent).toContain(TEXT.en.startNoDownload);
    expect(find("a")).toBeNull();

    const releaseUrl = "https://github.com/luisfelipeluis49/ignis-releases/releases";
    act(() => state.root.render(<Start t={TEXT.en} downloadUrl={releaseUrl} />));
    const link = get<HTMLAnchorElement>("a");
    expect(link.href).toBe(releaseUrl);
    expect(link.target).toBe("_blank");
    expect(link.rel).toBe("noreferrer");
    expect(link.textContent).toBe(TEXT.en.startDownload);
    expect(state.host.textContent).toContain(TEXT.en.startInstallMacTitle);
    expect(state.host.textContent).toContain(TEXT.en.startInstallWinTitle);
  });
});
