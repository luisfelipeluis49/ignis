import { act } from "react";
import { describe, expect, it } from "vitest";
import { App } from "../src/App.tsx";
import en from "../src/i18n/en.json";
import { createSessionStore } from "../src/session.ts";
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
} from "./app-harness.tsx";

setupApp();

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

    remount();
    await act(async () =>
      state.root.render(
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
    expect(state.host.querySelectorAll("form.card")).toHaveLength(1);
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
