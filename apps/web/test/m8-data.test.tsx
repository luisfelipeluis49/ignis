import type { SharedTranscript } from "@ignis/contracts";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TRANSCRIPT_CONSENT_VERSION as SERVER_CONSENT_VERSION } from "../../../services/core/src/consent-text.ts";
import { pendingJobId, takeJobId } from "../src/job.ts";
import { pieces, TRANSCRIPT_CONSENT_VERSION } from "../src/screens/Transcripts.tsx";
import {
  ADMIN,
  AT,
  asked,
  choose,
  click,
  find,
  get,
  LATER,
  MEMBER,
  navigate,
  remount,
  replies,
  routes,
  sent,
  setupM8,
  show,
  signedIn,
  state,
  text,
} from "./m8-harness.tsx";

setupM8();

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
    const tip = state.host.querySelector(`[id="${word.getAttribute("aria-describedby")}"]`);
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
    expect(state.host.innerHTML).not.toContain(id);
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
    expect(state.host.innerHTML).not.toContain("files.example.test");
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
    remount();
    asked.length = 0;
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
