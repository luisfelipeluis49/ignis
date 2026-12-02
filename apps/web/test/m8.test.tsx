import { describe, expect, it, vi } from "vitest";
import { createSessionStore } from "../src/session.ts";
import { takeSsoReturn } from "../src/sso.ts";
import {
  ADMIN,
  AT,
  asked,
  choose,
  click,
  find,
  get,
  LATER,
  navigate,
  replies,
  routes,
  sent,
  setupM8,
  show,
  signedIn,
  state,
  text,
  type,
} from "./m8-harness.tsx";

setupM8();

describe("single sign-on (D-077, D-081)", () => {
  it("takes the provider's reply from the query and removes it from the history", () => {
    const history = { replaceState: vi.fn() } as unknown as History;
    const at = (pathname: string, search: string) => ({ pathname, search }) as Location;
    expect(takeSsoReturn(at("/sign-in", "?code=c1&state=s1"), history)).toEqual({
      code: "c1",
      state: "s1",
    });
    expect(history.replaceState).toHaveBeenCalledWith(null, "", "/sign-in");
    expect(takeSsoReturn(at("/sign-in", "?error=access_denied&state=s1"), history)).toEqual({
      code: null,
      state: null,
    });
    expect(takeSsoReturn(at("/sign-in", ""), history)).toBeNull();
    expect(takeSsoReturn(at("/join", "?code=c1&state=s1"), history)).toBeNull();
  });

  it("offers SSO when it is required, and keeps the flow secret before leaving", async () => {
    replies["POST /auth/magic-link"] = [403, { code: "sso_required" }];
    replies["POST /auth/sso/start"] = [
      200,
      { redirect_url: "https://sso.example.test/a", flow_secret: "secret-1" },
    ];
    await show();
    await type('input[name="email"]', "ana@example.test");
    await click('[data-form="link"] button[type="submit"]');
    expect(text()).toContain("Your company signs in with single sign-on.");
    expect(get('[data-action="sso"]').className).toBe("primary");
    navigate.mockImplementation(() => {
      expect(sessionStorage.getItem("ignis.sso_flow")).toBe("secret-1");
    });
    await click('[data-action="sso"]');
    expect(sent("POST /auth/sso/start")[0]?.body).toEqual({ email: "ana@example.test" });
    expect(navigate).toHaveBeenCalledWith("https://sso.example.test/a");
  });

  it("exchanges once, forgets the secret and signs in", async () => {
    sessionStorage.setItem("ignis.sso_flow", "secret-1");
    replies["POST /auth/sso/exchange"] = [200, { token: "body.mac", expires_at: LATER }];
    await show({ ssoReturned: { code: "c1", state: "s1" } });
    expect(sent("POST /auth/sso/exchange").map((r) => r.body)).toEqual([
      { code: "c1", state: "s1", flow_secret: "secret-1" },
    ]);
    expect(sent("POST /auth/sso/exchange")[0]?.headers.authorization).toBeUndefined();
    expect(sessionStorage.getItem("ignis.sso_flow")).toBeNull();
    expect(createSessionStore().token()).toBe("body.mac");
    expect(get<HTMLTextAreaElement>('textarea[name="code"]').value).toBe("body.mac");
  });

  it("sends nothing without the secret, and offers to start again", async () => {
    await show({ ssoReturned: { code: "c1", state: "s1" } });
    expect(asked).toEqual([]);
    expect(text()).toContain("was not started in this tab");
    await click('[data-action="sso-again"]');
    expect(find('[data-action="sso"]')).not.toBeNull();
  });

  it("forgets the secret of a refused sign-in", async () => {
    sessionStorage.setItem("ignis.sso_flow", "secret-1");
    replies["POST /auth/sso/exchange"] = [401, { code: "unauthorized" }];
    await show({ ssoReturned: { code: "c1", state: "s1" } });
    expect(sessionStorage.getItem("ignis.sso_flow")).toBeNull();
    expect(text()).toContain("was not accepted");
    expect(find('[data-action="sso-again"]')).not.toBeNull();
  });

  it("follows the set-up link at once and never shows it", async () => {
    replies["GET /company/sso"] = [
      200,
      { status: "pending", required: false, domains: ["example.test"] },
    ];
    replies["POST /company/sso/portal-link"] = [200, { url: "https://portal.example.test/k" }];
    await signedIn(ADMIN, "sso");
    expect(get<HTMLInputElement>('input[name="required"]').disabled).toBe(true);
    await click('[data-action="portal"]');
    expect(navigate).toHaveBeenCalledWith("https://portal.example.test/k");
    expect(state.host.innerHTML).not.toContain("portal.example.test");
  });

  it("requires SSO once it works, and says why it cannot", async () => {
    replies["GET /company/sso"] = [200, { status: "active", required: false, domains: [] }];
    replies["PUT /company/sso"] = [409, { code: "sso_not_configured" }];
    await signedIn(ADMIN, "sso");
    await click('input[name="required"]');
    await click('[data-form="sso"] button[type="submit"]');
    expect(sent("PUT /company/sso")[0]?.body).toEqual({ required: true });
    expect(text()).toContain("not set up for this address or company yet");
  });
});

describe("team view (F14, D-074)", () => {
  const insights = {
    from: AT,
    to: AT,
    min_people: 3,
    suppressed: false,
    active_seats: 5,
    meetings: 7,
    needed_expressions: [
      { expression: "postpone", meaning: "adiar", language: "en", people: 3, times: 9 },
    ],
    mistakes: [{ kind: "grammar", topic: "verb_tense", people: 4, times: 6 }],
    terms_explained: [{ expression: "churn", people: 3, times: 3 }],
    learning_states: null,
    weekly: [{ week: "2026-W47", meetings: 7, active_seats: 5 }],
  };

  it("shows counts only, asking for nothing about people", async () => {
    replies["GET /company/insights?days=30"] = [200, insights];
    await signedIn(ADMIN, "insights");
    expect(text()).toContain("postpone");
    expect(text()).toContain("Verb tense");
    expect(text()).toContain("churn");
    expect(text()).not.toContain("Ana");
    expect(routes().filter((r) => r !== "GET /me")).toEqual(
      expect.arrayContaining(["GET /company/insights?days=30"]),
    );
    expect(routes().some((r) => r.includes("/company/members"))).toBe(false);
  });

  it("shows nothing of a suppressed period", async () => {
    replies["GET /company/insights?days=30"] = [200, insights];
    replies["GET /company/insights?days=7"] = [200, { ...insights, suppressed: true }];
    await signedIn(ADMIN, "insights");
    await choose('select[name="days"]', "7");
    expect(find('[data-testid="suppressed"]')).not.toBeNull();
    expect(find("table")).toBeNull();
    expect(text()).not.toContain("postpone");
  });
});

describe("audit log (F16)", () => {
  const event = {
    audit_event_id: "e1",
    at: AT,
    actor: { kind: "scim", user_id: null, display_name: null },
    action: "member.deactivated",
    target: { type: "member", id: "u2" },
    details: { role: "member" },
  };

  it("filters by action and day, and saves the CSV of the period", async () => {
    replies["GET /company/audit"] = [200, { items: [event], next_cursor: null }];
    await signedIn(ADMIN, "audit");
    expect(text()).toContain("Member deactivated");
    expect(text()).toContain("Company directory");

    await choose('select[name="action"]', "term.added");
    await type('input[name="from"]', "2026-11-01");
    const from = encodeURIComponent(new Date("2026-11-01T00:00:00.000").toISOString());
    replies[`GET /company/audit?action=term.added&from=${from}`] = [
      200,
      { items: [], next_cursor: null },
    ];
    await click('[data-form="audit"] button[type="submit"]');
    expect(text()).toContain("No entries.");

    const createObjectURL = vi.fn(() => "blob:x");
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() }));
    const anchor = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    replies[`GET /company/audit/export?from=${from}`] = [200, '"a","b"'];
    await click('[data-action="csv"]');
    expect(createObjectURL).toHaveBeenCalledOnce();
    expect(anchor).toHaveBeenCalledOnce();
    expect(asked.at(-1)?.headers.authorization).toBe("Bearer body.mac");

    replies[`GET /company/audit/export?from=${from}`] = [403, { code: "enterprise_only" }];
    await click('[data-action="csv"]');
    expect(text()).toContain("Enterprise plan");
  });
});

describe("privacy page", () => {
  it("is linked when there is one, and only over a safe address", async () => {
    await show({ privacyUrl: "https://example.test/privacy" });
    expect(get<HTMLAnchorElement>("footer a").href).toBe("https://example.test/privacy");
    await show({ privacyUrl: "javascript:alert(1)" });
    expect(find("footer a")).toBeNull();
  });
});
