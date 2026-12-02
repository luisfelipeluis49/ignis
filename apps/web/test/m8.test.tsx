import type { Me, SharedTranscript } from "@ignis/contracts";
import { act, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TRANSCRIPT_CONSENT_VERSION as SERVER_CONSENT_VERSION } from "../../../services/core/src/consent-text.ts";
import { App, type AppProps } from "../src/App.tsx";
import { pendingJobId, takeJobId } from "../src/job.ts";
import { pieces, TRANSCRIPT_CONSENT_VERSION } from "../src/screens/Transcripts.tsx";
import { createSessionStore } from "../src/session.ts";
import { takeSsoReturn } from "../src/sso.ts";

const API = "https://api.example.test";
const LATER = "2099-01-01T00:00:00.000Z";
const AT = "2026-11-24T16:00:00.000Z";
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
const writes: [Storage, string][] = [];

const fakeFetch = (async (input: string, init: RequestInit) => {
  const route = `${init.method} ${input.slice(`${API}/v1`.length)}`;
  const body = typeof init.body === "string" ? JSON.parse(init.body) : init.body;
  asked.push({ route, headers: init.headers as Record<string, string>, body });
  const [status, reply] = replies[route] ?? [404, { code: "not_found" }];
  const text = typeof reply === "string" ? reply : JSON.stringify(reply);
  return new Response(status === 204 ? null : text, { status });
}) as typeof fetch;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const setItem = Storage.prototype.setItem;
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key, value) {
    writes.push([this, key]);
    setItem.call(this, key, value);
  });
  asked = [];
  replies = {};
  writes.length = 0;
  navigate.mockReset();
  sessionStorage.clear();
  localStorage.clear();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  // Nothing outlives the tab but the emailed link's job id.
  const kept = writes.filter(([storage]) => storage !== sessionStorage);
  expect(kept.every(([, key]) => key === "ignis.open_job")).toBe(true);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const show = async (props: Partial<AppProps> = {}) => {
  await act(async () =>
    root.render(
      <StrictMode>
        <App
          apiUrl={API}
          session={createSessionStore()}
          linkToken={null}
          navigate={navigate}
          fetch={fakeFetch}
          language="en"
          {...props}
        />
      </StrictMode>,
    ),
  );
  await act(async () => {
    await vi.dynamicImportSettled();
  });
};

async function signedIn(me: Me, view?: string) {
  createSessionStore().save({ token: "body.mac", expires_at: LATER });
  replies["GET /me"] = [200, me];
  await show();
  if (view) await click(`[data-view="${view}"]`);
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
const choose = (selector: string, value: string) =>
  act(async () => {
    const select = get<HTMLSelectElement>(selector);
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
const routes = () => asked.map((request) => request.route);
const sent = (route: string) => asked.filter((request) => request.route === route);
const text = () => host.textContent ?? "";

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
    expect(host.innerHTML).not.toContain("portal.example.test");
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

const MEETING = "00000000-0000-7000-8000-00000000000a";
const transcript = (translation: string | null): SharedTranscript => ({
  meeting_id: MEETING,
  expires_at: LATER,
  lines: [
    {
      segment_id: "s1",
      speaker: { user_id: MEMBER.user_id, label: "Ana" },
      text: "We'll circle back <b>later</b>",
      language: "en",
      at: AT,
      spans: [{ start: 6, end: 17, kind: "idiom", meaning: "retomar", meaning_language: "pt-BR" }],
      translation,
    },
    {
      segment_id: "s2",
      speaker: { user_id: null, label: "server words" },
      text: "",
      language: "en",
      at: AT,
      spans: [],
      translation: null,
    },
  ],
});

describe("shared transcript (D-016, D-069, D-070)", () => {
  async function reading() {
    replies["GET /me/meetings"] = [
      200,
      {
        items: [
          {
            meeting_id: MEETING,
            title: null,
            started_at: AT,
            ended_at: AT,
            participants: [{ user_id: MEMBER.user_id, display_name: "Ana" }],
          },
        ],
        next_cursor: null,
      },
    ];
    await signedIn(MEMBER, "transcripts");
  }

  const consentRoute = "/me/consents/shared_transcript";
  const never = {
    kind: "shared_transcript",
    granted: false,
    at: null,
    text_version: null,
    current_text_version: TRANSCRIPT_CONSENT_VERSION,
  };
  const given = { ...never, granted: true, at: AT, text_version: TRANSCRIPT_CONSENT_VERSION };
  beforeEach(() => {
    replies[`GET ${consentRoute}`] = [200, never];
  });
  const share = async () => {
    await click('input[name="share_agree"]');
    await click('[data-action="share"]');
  };
  const stop = async () => {
    await click('[data-action="unshare"]');
    await click('[data-action="unshare-yes"]');
  };

  it("shows the wording of the version in force on the server (D-083)", () => {
    expect(TRANSCRIPT_CONSENT_VERSION).toBe(SERVER_CONSENT_VERSION);
  });

  it("shares only after agreeing, and stops only after a second click", async () => {
    await reading();
    expect(text()).toContain("DRAFT");
    expect(text()).toContain("You are not sharing.");
    expect(find('[data-action="unshare"]')).toBeNull();
    expect(get<HTMLButtonElement>('[data-action="share"]').disabled).toBe(true);
    replies[`PUT ${consentRoute}`] = [200, given];
    await share();
    expect(text()).toContain("You are sharing");
    expect(find('[data-action="share"]')).toBeNull();
    replies[`PUT ${consentRoute}`] = [200, { ...given, granted: false }];
    await stop();
    expect(sent(`PUT ${consentRoute}`).map((r) => r.body)).toEqual([
      { granted: true, text_version: TRANSCRIPT_CONSENT_VERSION },
      { granted: false, text_version: TRANSCRIPT_CONSENT_VERSION },
    ]);
    expect(text()).toContain("You are not sharing");
  });

  it("reads what the person chose before, with its version", async () => {
    replies[`GET ${consentRoute}`] = [200, given];
    await reading();
    expect(text()).toContain("You are sharing");
    expect(text()).toContain(`text version ${TRANSCRIPT_CONSENT_VERSION}`);
    expect(find('[data-action="unshare"]')).not.toBeNull();
  });

  it("asks again about a consent to an earlier text", async () => {
    replies[`GET ${consentRoute}`] = [200, { ...given, text_version: "2020-01-01" }];
    await reading();
    expect(text()).toContain("an earlier version of this text (2020-01-01)");
    expect(find('[data-action="share"]')).not.toBeNull();
    expect(find('[data-action="unshare"]')).not.toBeNull();
  });

  it("reads again after a refused wording, and agrees to nothing it does not show", async () => {
    await reading();
    replies[`PUT ${consentRoute}`] = [409, { code: "stale_consent_text" }];
    replies[`GET ${consentRoute}`] = [200, { ...given, current_text_version: "2099-01-01" }];
    await share();
    expect(sent(`GET ${consentRoute}`).length).toBeGreaterThan(1);
    expect(text()).toContain("This page shows an older version");
    expect(sent(`PUT ${consentRoute}`).map((r) => r.body)).toEqual([
      { granted: true, text_version: TRANSCRIPT_CONSENT_VERSION },
    ]);
    expect(get<HTMLInputElement>('input[name="share_agree"]').checked).toBe(false);
    expect(get<HTMLInputElement>('input[name="share_agree"]').disabled).toBe(true);
    expect(get<HTMLButtonElement>('[data-action="share"]').disabled).toBe(true);
    await click('[data-action="reload-page"]');
    expect(navigate).toHaveBeenCalledWith(window.location.href);
    // Stopping stays possible, with the wording this page shows.
    replies[`PUT ${consentRoute}`] = [200, { ...given, granted: false }];
    await stop();
    expect(sent(`PUT ${consentRoute}`).at(-1)?.body).toEqual({
      granted: false,
      text_version: TRANSCRIPT_CONSENT_VERSION,
    });
  });

  it("offers to stop even when the choice cannot be read", async () => {
    replies[`GET ${consentRoute}`] = [500, { code: "internal" }];
    await reading();
    expect(find('[data-action="unshare"]')).not.toBeNull();
  });

  it("shows meanings on request, no words of somebody not sharing, and text as text", async () => {
    await reading();
    replies[`GET /meetings/${MEETING}/transcript`] = [200, transcript(null)];
    await click('[data-action="open"]');
    expect(find("b")).toBeNull();
    expect(text()).toContain("<b>later</b>");
    expect(text()).toContain("Someone who isn't sharing spoke");
    expect(text()).not.toContain("server words");
    const word = get<HTMLButtonElement>('[data-span="idiom"]');
    expect(word.textContent).toBe("circle back");
    const tip = host.querySelector(`[id="${word.getAttribute("aria-describedby")}"]`);
    expect(tip?.textContent).toContain("retomar");
    await click('[data-span="idiom"]');
    expect(word.getAttribute("aria-expanded")).toBe("true");

    const translated = `GET /meetings/${MEETING}/transcript?translate=pt-BR`;
    replies[translated] = [200, transcript(null)];
    await choose('select[name="translate"]', "pt-BR");
    replies[translated] = [200, transcript("Vamos retomar depois")];
    await click('[data-action="translate-more"]');
    expect(text()).toContain("Vamos retomar depois");
    expect(get(".translation").getAttribute("lang")).toBe("pt-BR");
    expect(find('[data-action="translate-more"]')).toBeNull();

    // Too many translations: the lines stay.
    replies[`GET /meetings/${MEETING}/transcript?translate=en`] = [429, { code: "rate_limited" }];
    await choose('select[name="translate"]', "en");
    expect(text()).toContain("circle back");
    expect(text()).not.toContain("Vamos retomar depois");
    // Taken back meanwhile: nothing of it stays on screen.
    replies[`GET /meetings/${MEETING}/transcript`] = [404, { code: "not_found" }];
    await choose('select[name="translate"]', "none");
    expect(text()).not.toContain("circle back");
    expect(text()).toContain("nothing here you can read");
    expect(JSON.stringify(sessionStorage)).not.toContain("circle");
  });

  it("leaves out a span that overlaps or does not fit", () => {
    const span = (start: number, end: number) =>
      ({ start, end, kind: "term", meaning: "m", meaning_language: "en" }) as const;
    const found = pieces("abcdef", [span(2, 4), span(0, 3), span(5, 99)]);
    expect(found.map((p) => [p.text, p.span !== null])).toEqual([
      ["abc", true],
      ["def", false],
    ]);
  });
});

describe("the export notice's link", () => {
  const id = "01890000-0000-7000-8000-0000000000e1";
  const ready = {
    job_id: id,
    kind: "export",
    status: "done",
    created_at: AT,
    finished_at: AT,
    download_url: "https://files.example.test/x.zip?sig=1",
    download_expires_at: LATER,
  };
  const history = () => ({ replaceState: vi.fn() }) as unknown as History;
  const at = (pathname: string, search: string) => ({ pathname, search, hash: "" }) as Location;

  it("takes the job from the address, and nothing else", () => {
    const taken = history();
    takeJobId(at("/", `?job=${id}&x=1`), taken);
    expect(taken.replaceState).toHaveBeenCalledWith(null, "", "/?x=1");
    expect(pendingJobId()).toBe(id);
    localStorage.clear();
    takeJobId(at("/", "?job=../../me"), history());
    takeJobId(at("/join", `?job=${id}`), history());
    expect(pendingJobId()).toBeNull();
  });

  it("opens the job after signing in at the identity provider", async () => {
    takeJobId(at("/", `?job=${id}`), history());
    sessionStorage.setItem("ignis.sso_flow", "secret-1");
    replies["POST /auth/sso/exchange"] = [200, { token: "body.mac", expires_at: LATER }];
    replies["GET /me"] = [200, MEMBER];
    replies[`GET /me/jobs/${id}`] = [200, ready];
    await show({ ssoReturned: { code: "c1", state: "s1" } });
    await click('[data-action="continue"]');
    expect(find('[data-action="download"]')).not.toBeNull();
    expect(pendingJobId()).toBeNull();
    expect(sessionStorage.getItem(`ignis.job.${MEMBER.user_id}.export`)).toBe(id);
  });

  it("opens the job after a magic link's new tab, and keeps only the id", async () => {
    takeJobId(at("/", `?job=${id}`), history());
    const held = JSON.parse(localStorage.getItem("ignis.open_job") ?? "{}");
    expect(Object.keys(held)).toEqual(["id", "until"]);
    // A new tab has nothing of the first one's session storage.
    sessionStorage.clear();
    replies["POST /auth/magic-link/exchange"] = [200, { token: "body.mac", expires_at: LATER }];
    replies["GET /me"] = [200, MEMBER];
    replies[`GET /me/jobs/${id}`] = [200, ready];
    await show({ linkToken: "link-1" });
    await click('[data-action="confirm"]');
    await click('[data-action="continue"]');
    expect(find('[data-action="download"]')).not.toBeNull();
    expect(localStorage.getItem("ignis.open_job")).toBeNull();
  });

  it("forgets the id after 24 hours, and on sign-out", async () => {
    takeJobId(at("/", `?job=${id}`), history());
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 24 * 3_600_000 + 1);
    expect(pendingJobId()).toBeNull();
    expect(localStorage.getItem("ignis.open_job")).toBeNull();
    clock.mockRestore();
    takeJobId(at("/", `?job=${id}`), history());
    // Not opened yet: the read fails for now.
    replies[`GET /me/jobs/${id}`] = [500, { code: "internal" }];
    await signedIn(MEMBER);
    expect(pendingJobId()).toBe(id);
    await click('[data-action="sign-out"]');
    expect(localStorage.getItem("ignis.open_job")).toBeNull();
  });

  it("shows nothing of another person's job, and keeps one's own", async () => {
    takeJobId(at("/", `?job=${id}`), history());
    sessionStorage.setItem(`ignis.job.${MEMBER.user_id}.export`, "mine");
    replies[`GET /me/jobs/${id}`] = [404, { code: "job_not_found" }];
    replies["GET /me/jobs/mine"] = [200, { ...ready, job_id: "mine" }];
    await signedIn(MEMBER);
    expect(find('[role="alert"]')).toBeNull();
    expect(host.innerHTML).not.toContain(id);
    expect(routes()).toContain("GET /me/jobs/mine");
    expect(pendingJobId()).toBeNull();
    expect(sessionStorage.getItem(`ignis.job.${MEMBER.user_id}.export`)).toBe("mine");
  });
});

describe("export and deletion (D-073, D-080)", () => {
  const job = {
    job_id: "j1",
    kind: "export",
    status: "done",
    created_at: AT,
    finished_at: AT,
    download_url: "https://files.example.test/x.zip?sig=1",
    download_expires_at: LATER,
  };

  it("lets a guest export, following a fresh link that is never shown", async () => {
    replies["POST /me/export"] = [202, { job_id: "j1" }];
    replies["GET /me/jobs/j1"] = [200, job];
    await signedIn({ ...MEMBER, role: "guest" }, "data");
    await click('[data-action="export"]');
    expect(host.innerHTML).not.toContain("files.example.test");
    replies["GET /me/jobs/j1"] = [
      200,
      { ...job, download_url: "https://files.example.test/x.zip?sig=2" },
    ];
    await click('[data-action="download"]');
    expect(navigate).toHaveBeenCalledWith("https://files.example.test/x.zip?sig=2");
    expect(JSON.stringify(sessionStorage)).not.toContain("files.example.test");
    expect(sessionStorage.getItem(`ignis.job.${MEMBER.user_id}.export`)).toBe("j1");
  });

  it("shows a guest what they said, with the day each line goes, and older ones (D-091)", async () => {
    const line = (segment_id: string, text: string) => ({
      segment_id,
      session_id: "s1",
      meeting_id: null,
      at: AT,
      text,
      language: "en",
      expires_at: "2026-12-24T16:00:00.000Z",
    });
    replies["GET /me/lines"] = [
      200,
      { items: [line("l1", "I need to adiar.")], next_cursor: "c1" },
    ];
    replies["GET /me/lines?cursor=c1"] = [
      200,
      { items: [line("l2", "See you.")], next_cursor: null },
    ];
    await signedIn({ ...MEMBER, role: "guest" });
    expect(get('[data-line="l1"]').textContent).toContain("I need to adiar.");
    const day = new Date("2026-12-24T16:00:00.000Z").toLocaleDateString("en-US");
    expect(get('[data-line="l1"]').textContent).toContain(`Deleted on ${day}`);
    expect(find('[data-view="data"]')).not.toBeNull();
    await click('[data-action="more-lines"]');
    expect(get('[data-line="l2"]').textContent).toContain("See you.");
    expect(find('[data-action="more-lines"]')).toBeNull();
    expect(JSON.stringify(sessionStorage)).not.toContain("adiar");
  });

  it("tells a guest when nothing is kept, and a member has no such page", async () => {
    replies["GET /me/lines"] = [200, { items: [], next_cursor: null }];
    await signedIn({ ...MEMBER, role: "guest" });
    expect(get('[data-testid="no-lines"]').textContent).toContain("Nothing is kept");
    act(() => root.unmount());
    root = createRoot(host);
    asked = [];
    await signedIn(MEMBER);
    expect(find('[data-view="lines"]')).toBeNull();
    expect(routes()).not.toContain("GET /me/lines");
  });

  it("deletes one's data only after confirming", async () => {
    replies["DELETE /me/data"] = [202, { job_id: "j2" }];
    replies["GET /me/jobs/j2"] = [
      200,
      { ...job, job_id: "j2", kind: "delete", download_url: null, download_expires_at: null },
    ];
    await signedIn(MEMBER, "data");
    await click('[data-action="delete-data"]');
    await click('[data-action="delete-data-no"]');
    expect(routes()).not.toContain("DELETE /me/data");
    await click('[data-action="delete-data"]');
    await click('[data-action="delete-data-yes"]');
    expect(sent("DELETE /me/data")[0]?.body).toEqual({ confirm: "delete" });
    expect(get('[data-testid="job"]').textContent).toContain("Deletion: done");
  });

  it("forgets a job the server no longer keeps", async () => {
    sessionStorage.setItem(`ignis.job.${MEMBER.user_id}.export`, "old");
    replies["GET /me/jobs/old"] = [404, { code: "job_not_found" }];
    await signedIn(MEMBER, "data");
    expect(find('[data-testid="job"]')).toBeNull();
    expect(sessionStorage.getItem(`ignis.job.${MEMBER.user_id}.export`)).toBeNull();
  });

  it("lets an admin delete a member's data, asking twice", async () => {
    const row = {
      user_id: "u2",
      email: "ben@example.test",
      display_name: "Ben",
      role: "member",
      team: null,
      status: "active",
    };
    replies["GET /company/members"] = [200, { items: [row], next_cursor: null }];
    replies["POST /company/members/u2/delete-data"] = [202, { job_id: "j3" }];
    await signedIn(ADMIN, "members");
    await click('[data-action="member-delete"]');
    expect(routes()).not.toContain("POST /company/members/u2/delete-data");
    await click('[data-action="member-delete-yes"]');
    expect(sent("POST /company/members/u2/delete-data")[0]?.body).toEqual({ confirm: "delete" });
    expect(find('[data-action="download"]')).toBeNull();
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
