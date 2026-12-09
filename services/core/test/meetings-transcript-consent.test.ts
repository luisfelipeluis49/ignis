// Shared transcript consent, retention, and sitting rules (D-069 to D-072, D-083, D-084).
// Skipped without DATABASE_URL, except in CI.
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { validateSharedTranscriptConsent } from "@ignis/contracts";
import { signToken } from "../src/auth.ts";
import { TRANSCRIPT_CONSENT_VERSION } from "../src/consent-text.ts";
import { storagePeople } from "../src/gateway/auth.ts";
import type { ModelPort } from "../src/models/types.ts";
import { newUuid } from "../src/storage/index.ts";
import { KEY, startGateway } from "./helpers.ts";
import {
  createMeetingsHarness,
  type MeetingPerson,
  type MeetingsHarness,
  meetingsPgEnabled,
} from "./meetings-helpers.ts";

describe.skipIf(!meetingsPgEnabled)(
  "the shared transcript consent & lifecycle (D-069 to D-072)",
  () => {
    let h: MeetingsHarness;

    beforeAll(async () => {
      h = await createMeetingsHarness("stc");
    }, 30_000);

    afterAll(async () => {
      await h?.close();
    });

    it("reads one's own consent, and agrees only to the wording in force (D-083)", async () => {
      const { gateway, ana, ben, sql, urlFor, database } = h;
      const ask = async (person: MeetingPerson, body?: object) => {
        const auth = signToken({ ...person, role: "member" }, KEY, "sa-east-1", "dev");
        const response = await fetch(`${gateway.base}/v1/me/consents/shared_transcript`, {
          method: body ? "PUT" : "GET",
          headers: { authorization: `Bearer ${auth}`, "content-type": "application/json" },
          ...(body ? { body: JSON.stringify(body) } : {}),
        });
        // biome-ignore lint/suspicious/noExplicitAny: a JSON reply, checked field by field below
        const reply = (await response.json()) as any;
        if (response.ok) expect(validateSharedTranscriptConsent(reply)).toBe(true);
        return { status: response.status, body: reply };
      };
      const rows = () =>
        sql(
          urlFor(database),
          `SELECT text_version, withdrawn_at FROM transcript_consents
          WHERE user_id = '${ana.user_id}' ORDER BY consented_at`,
        );
      const current = TRANSCRIPT_CONSENT_VERSION;
      const never = {
        kind: "shared_transcript",
        granted: false,
        at: null,
        text_version: null,
        current_text_version: current,
      };
      const stale = { granted: true, text_version: "2020-01-01" };
      const refused = { status: 409, body: { code: "stale_consent_text" } };

      expect((await ask(ana)).body).toEqual(never);
      expect(await ask(ana, stale)).toMatchObject(refused);
      expect((await ask(ana, { granted: true })).status).toBe(422);
      expect(await rows()).toEqual([]);

      const agreed = (await ask(ana, { granted: true, text_version: current })).body;
      expect(agreed).toMatchObject({ granted: true, text_version: current });
      expect((await ask(ana)).body).toEqual(agreed);
      // Hers alone.
      expect((await ask(ben)).body).toEqual(never);
      expect(await ask(ana, stale)).toMatchObject(refused);
      expect(await rows()).toEqual([{ text_version: current, withdrawn_at: null }]);

      // A page still open on an earlier wording can always stop.
      const stopped = (await ask(ana, { ...stale, granted: false })).body;
      expect(stopped).toMatchObject({ granted: false, text_version: current });
      expect(Date.parse(stopped.at)).toBeGreaterThanOrEqual(Date.parse(agreed.at));
      expect((await ask(ana)).body).toEqual(stopped);

      // A consent to an earlier wording is read as such.
      await sql(
        urlFor(database),
        `INSERT INTO transcript_consents (company_id, id, user_id, text_version)
         VALUES ('${ana.company_id}', '${newUuid()}', '${ana.user_id}', '2020-01-01')`,
      );
      expect((await ask(ana)).body).toMatchObject({
        granted: true,
        text_version: "2020-01-01",
        current_text_version: current,
      });
      expect((await ask(ana, { granted: false, text_version: current })).body.granted).toBe(false);
    });

    it("keeps words of consenting microphones only, for the people who attended", async () => {
      const { ana, ben, eve, acme, jobs, consent, meet, lines, reads, all, sql, urlFor, database } =
        h;
      jobs.length = 0;
      await consent(ana, true);
      await consent(eve, true);
      const meeting = await meet("uid-shared", async (a, b) => {
        // D-071: nothing of it reaches a live panel.
        expect(JSON.stringify(b.events)).not.toContain("invoices");
        expect(JSON.stringify(a.events)).not.toContain("budget worry");
        expect(lines(a).length).toBe(1);
      });
      const kept = await reads(ana, meeting);
      expect(kept.map((l) => [l.user_id, l.text])).toEqual([
        [ana.user_id, "We ship the invoices on Friday."],
        [null, ""],
        [null, ""],
      ]);
      expect(Math.round(Number(kept[0]?.days))).toBe(30);
      // Nobody else's words are stored anywhere in the transcript.
      expect(JSON.stringify(await all(meeting))).not.toMatch(/budget|client says/);
      // Ben shares nothing, Eve was not there, an admin is nobody special.
      expect(await reads(ben, meeting)).toEqual([]);
      expect(await reads(eve, meeting)).toEqual([]);
      expect(await reads(acme, meeting)).toEqual([]);
      // A session on the meeting's row after it is over is not attendance.
      await sql(
        urlFor(database),
        `INSERT INTO sessions (company_id, id, meeting_id, user_id, mode, started_at)
       VALUES ('${eve.company_id}', '${newUuid()}', '${meeting}', '${eve.user_id}', 'meeting',
               now() + interval '5 minutes')`,
      );
      expect(await reads(eve, meeting)).toEqual([]);
      // Ben opts in after the meeting ended: he was there, and still reads nothing of it (D-084).
      await consent(ben, true);
      expect(await reads(ben, meeting)).toEqual([]);

      // Withdrawing removes the person's lines, and their reading (D-018).
      await consent(ana, false);
      expect(await reads(ana, meeting)).toEqual([]);
      expect((await all(meeting)).map((l) => l.user_id)).toEqual([null, null]);
      await consent(ben, false);
    }, 30_000);

    it("removes a deactivated person's lines, and keeps none with a retention of 0", async () => {
      const { ana, ben, acme, jobs, consent, meet, all, storage, reads } = h;
      jobs.length = 0;
      await consent(ana, true);
      await consent(ben, true);
      const meeting = await meet("uid-shared-gone");
      expect((await all(meeting)).filter((l) => l.user_id === ben.user_id).length).toBe(1);
      await storage.forCompany(acme).updateMember(ben.user_id, { status: "deactivated" });
      expect((await all(meeting)).filter((l) => l.user_id === ben.user_id).length).toBe(0);
      expect((await all(meeting)).filter((l) => l.user_id === ana.user_id).length).toBe(1);
      await storage.forCompany(acme).updateMember(ben.user_id, { status: "active" });

      const settings = await storage.forCompany(acme).settings();
      await storage.forCompany(acme).saveSettings({ ...settings, retention_days: 7 });
      const week = await meet("uid-shared-week");
      expect(Math.round(Number((await reads(ana, week))[0]?.days))).toBe(7);
      await storage.forCompany(acme).saveSettings({ ...settings, retention_days: 0 });
      const none = await meet("uid-shared-none");
      expect(await all(none)).toEqual([]);
      await storage.forCompany(acme).saveSettings(settings);

      await h.sql(
        h.urlFor(h.database),
        "UPDATE shared_lines SET at = at - interval '8 days', expires_at = expires_at - interval '8 days'",
      );
      await storage.purgeExpired();
      expect(await all(week)).toEqual([]);
      await consent(ana, false);
    }, 40_000);

    it("is read only by those sharing when it ended, sitting by sitting (D-084)", async () => {
      const { ana, ben, jobs, storage, queue, consent, meet, reads, sql, urlFor, database } = h;
      jobs.length = 0;
      const reader = await startGateway("dev", undefined, {
        people: storagePeople(storage, "sa-east-1"),
        slow: { storage, queue },
        model: { translate: async () => "x" } as Pick<ModelPort, "translate"> as ModelPort,
      });
      const status = async (who: MeetingPerson, path: string) => {
        const auth = signToken({ ...who, role: "member" }, KEY, "sa-east-1", "dev");
        const response = await fetch(`${reader.base}/v1${path}`, {
          headers: { authorization: `Bearer ${auth}` },
        });
        return { status: response.status, text: await response.text() };
      };
      await consent(ana, true);
      await consent(ben, true);
      // Ben stops sharing before the end, and agrees again after it.
      const meeting = await meet("uid-shared-at-end", async () => {
        await consent(ben, false);
      });
      const path = `/meetings/${meeting}/transcript`;
      await consent(ben, true);
      expect(await reads(ben, meeting)).toEqual([]);
      expect((await status(ben, path)).status).toBe(404);
      expect((await status(ben, `${path}?translate=pt-BR`)).status).toBe(404);
      expect((await status(ben, "/me/meetings")).text).not.toContain(meeting);
      // Ana shared throughout. Ben is not named: he cannot read it.
      expect((await reads(ana, meeting)).length).toBeGreaterThan(0);
      const listed = JSON.parse((await status(ana, "/me/meetings")).text).items.find(
        (m: { meeting_id: string }) => m.meeting_id === meeting,
      );
      expect(listed.participants.map((p: { display_name: string }) => p.display_name)).toEqual([
        "ana",
      ]);
      // Withdrawing and agreeing again after the end keeps the reading: she shared at the end.
      await consent(ana, false);
      await consent(ana, true);
      const before = (await reads(ana, meeting)).length;
      expect(before).toBeGreaterThan(0);

      // The meeting is reopened and ends again: that opens nothing of the first sitting.
      await sql(
        urlFor(database),
        `UPDATE meetings SET ended_at = now() + interval '1 hour' WHERE id = '${meeting}'`,
      );
      expect(await reads(ben, meeting)).toEqual([]);
      expect((await reads(ana, meeting)).length).toBe(before);
      await reader.close();
      await consent(ana, false);
      await consent(ben, false);
    }, 30_000);
  },
);
