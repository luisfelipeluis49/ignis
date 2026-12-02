// Company isolation, integrations, meetings, settings, sign-in tokens and retention (D-089,
// D-090) against a real Postgres. Skipped without DATABASE_URL, except in CI.
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { newUuid, type Scope } from "../src/storage/index.ts";
import {
  type CompanyHarness,
  companyEnabled,
  createCompanyHarness,
  person,
  query,
  term,
  urlFor,
} from "./company-helpers.ts";

describe.skipIf(!companyEnabled)(
  "company isolation, integrations, and retention against Postgres",
  () => {
    let h: CompanyHarness;

    beforeAll(async () => {
      h = await createCompanyHarness("iso");
    });

    afterAll(async () => {
      await h?.close();
    });

    it("never lets one company read or write another's rows", async () => {
      const { repo, boss, ana, other, storage, asApp } = h;
      await repo(boss).addTerm(term);
      await repo(boss).startIntegration("company", "slack");
      await repo(ana).startIntegration("me", "google");
      const meeting = await repo(ana).meetingFor({
        calendar_event_id: "uid|1",
        profile: "team",
        language_pair: "en|pt-BR",
      });
      await repo(ana).startSession({ session_id: newUuid(), meeting_id: meeting, mode: "meeting" });
      await repo(ana).addListenerTime({ meeting_id: meeting, seconds: 60, sharedBy: 2 });

      expect((await repo(other).members()).items).toHaveLength(1);
      expect((await repo(other).terms()).items).toEqual([]);
      expect(await repo(other).companyIntegrations()).toEqual([]);
      expect(await repo(other).updateMember(ana.user_id, { status: "deactivated" })).toBeNull();
      // A scope that mixes the two is nobody.
      const mixed = { company_id: other.company_id, user_id: boss.user_id };
      expect(await repo(mixed).account()).toBeNull();
      await expect(repo(mixed).members()).rejects.toMatchObject({ code: "forbidden" });

      for (const table of [
        "users",
        "meetings",
        "sessions",
        "terms",
        "term_senses",
        "integration_connections",
        "listener_help_usage",
      ]) {
        const seen = await asApp(other, `SELECT company_id FROM ${table}`);
        for (const row of seen.rows) expect(row.company_id).toBe(other.company_id);
      }
      expect((await asApp(other, "SELECT id FROM companies")).rows).toEqual([
        { id: other.company_id },
      ]);
      for (const sql of [
        "UPDATE users SET display_name = 'x' WHERE company_id = $1",
        "UPDATE terms SET status = 'rejected' WHERE company_id = $1",
        "UPDATE meetings SET ended_at = now() WHERE company_id = $1",
        "UPDATE companies SET settings = '{}' WHERE id = $1",
        "DELETE FROM integration_connections WHERE company_id = $1",
      ])
        expect((await asApp(other, sql, [boss.company_id])).rowCount).toBe(0);
      await expect(
        asApp(
          other,
          `INSERT INTO meetings (company_id, id, profile, language_pair)
         VALUES ($1, gen_random_uuid(), 'team', 'x')`,
          [boss.company_id],
        ),
      ).rejects.toMatchObject({ code: "42501" });
      // Nor can a row point at a person of another company.
      await expect(
        storage.forUser({ company_id: other.company_id, user_id: ana.user_id }).saveScene({
          session_id: newUuid(),
          language: "en",
          person_name: "a",
          person_role: "b",
          topic_id: "c",
          targets: [],
        }),
      ).rejects.toMatchObject({ code: "23503" });
    });

    it("gives admins nobody's personal rows, and members approved terms only", async () => {
      const { repo, boss, ana, asApp } = h;
      expect(await repo(boss).myIntegrations()).toEqual([]);
      expect(await repo(ana).myIntegrations()).toMatchObject([
        { provider: "google", status: "pending" },
      ]);
      for (const table of ["sessions", "listener_help_usage"])
        expect((await asApp(boss, `SELECT * FROM ${table}`)).rows).toEqual([]);
      expect((await asApp(boss, "SELECT owner_user_id FROM integration_connections")).rows).toEqual(
        [{ owner_user_id: null }],
      );
      expect(await repo(ana).listenerSeconds()).toBe(30);
      expect(await repo(boss).listenerSeconds()).toBe(0);

      const proposed = await repo(boss).addTerm({ ...term, surface: "QBR", source: "slack" });
      expect(proposed.status).toBe("proposed");
      await expect(repo(boss).addTerm({ ...term, surface: "atlas!" })).rejects.toMatchObject({
        code: "term_exists",
      });
      expect((await repo(ana).approvedTerms()).map((t) => t.surface)).toEqual(["Atlas"]);
      expect((await asApp(ana, "SELECT * FROM term_senses")).rows).toHaveLength(1);
      expect((await repo(boss).terms({ status: "proposed" })).items).toEqual([proposed]);
      await repo(boss).setTermStatus(proposed.term_id, "approved");
      expect(await repo(ana).approvedTerms()).toHaveLength(2);
      await repo(boss).setTermStatus(proposed.term_id, "rejected");
      expect(await repo(ana).approvedTerms()).toHaveLength(1);
    });

    it("connects team calendars for Enterprise only, and applies the webhook", async () => {
      const { repo, boss, ana, other, storage } = h;
      await expect(repo(other).startIntegration("company", "google")).rejects.toMatchObject({
        code: "forbidden",
      });
      const id = await repo(boss).startIntegration("company", "google");
      expect(await repo(boss).startIntegration("company", "google")).toBe(id);
      expect(await repo(ana).teamCalendars()).toEqual([]);
      const event = (connection: string, by: Scope, external: string | null) => {
        const status = external ? "connected" : "error";
        return storage.signIn.integrationEvent(
          connection,
          by.company_id,
          by.user_id,
          external,
          status,
        );
      };
      expect(await event(id, boss, "ext-1")).toBe(true);
      expect(await event(newUuid(), boss, null)).toBe(false);
      // The tags' company and person must be the connection's.
      expect(await event(id, other, null)).toBe(false);
      expect(await event(id, { ...boss, user_id: other.user_id }, null)).toBe(false);
      const own = await repo(ana).startIntegration("me", "google");
      expect(await event(own, boss, "ext-2")).toBe(false);
      expect(await event(own, { ...ana, company_id: other.company_id }, "ext-2")).toBe(false);
      expect(await event(own, ana, "ext-2")).toBe(true);
      expect(await repo(ana).teamCalendars()).toEqual([
        { integration_id: id, provider: "google", external_id: "ext-1" },
      ]);
      expect(await repo(other).teamCalendars()).toEqual([]);
      expect(await repo(boss).removeIntegration("company", "google")).toBe(true);
      expect(await repo(ana).removeIntegration("me", "google")).toBe(true);
      expect(await repo(ana).removeIntegration("me", "google")).toBe(false);
    });

    it("makes one meeting of one calendar key per company", async () => {
      const { repo, boss, ana, other } = h;
      const key = { calendar_event_id: "k", profile: "team" as const, language_pair: "en|pt-BR" };
      const [a, b] = await Promise.all([repo(ana).meetingFor(key), repo(boss).meetingFor(key)]);
      expect(a).toBe(b);
      expect(await repo(other).meetingFor(key)).not.toBe(a);
      const none = { ...key, calendar_event_id: null };
      expect(await repo(ana).meetingFor(none)).not.toBe(await repo(ana).meetingFor(none));
    });

    it("lets only a person with a session in a meeting end or reopen it", async () => {
      const { repo, boss, ana, asApp, database } = h;
      const meeting = await repo(ana).meetingFor({
        calendar_event_id: null,
        profile: "team",
        language_pair: "en|pt-BR",
      });
      const session_id = newUuid();
      await repo(ana).startSession({ session_id, meeting_id: meeting, mode: "meeting" });
      const ended = async () =>
        (await query(urlFor(database), `SELECT ended_at FROM meetings WHERE id = '${meeting}'`))
          .rows[0].ended_at;

      await repo(boss).endMeeting(meeting);
      expect(await ended()).toBeNull();
      await repo(ana).endMeeting(meeting);
      const at = await ended();
      expect(at).not.toBeNull();
      // A session id that is already somebody's makes no row, so it reopens nothing.
      await repo(boss).startSession({ session_id, meeting_id: meeting, mode: "meeting" });
      expect(await ended()).toEqual(at);

      // The policy alone says the same.
      const reopen = async (scope: Scope) =>
        (await asApp(scope, "UPDATE meetings SET ended_at = NULL WHERE id = $1", [meeting]))
          .rowCount;
      expect(await reopen(boss)).toBe(0);
      expect(await reopen(ana)).toBe(1);
    });

    it("keeps settings, and a company's retention for its people's sentences", async () => {
      const { repo, boss, ana, storage, database } = h;
      expect(await repo(ana).settings()).toEqual({
        reports_enabled: true,
        notice_required: false,
        retention_days: 30,
        listener_help_enabled: false,
        listener_help_hours_cap: null,
        report_retention_months: 12,
        audit_retention_months: 24,
      });
      const settings = { ...(await repo(boss).settings()), retention_days: 0 };
      await repo(boss).saveSettings(settings);
      expect(await repo(ana).settings()).toEqual(settings);
      await expect(repo(boss).saveSettings({ ...settings, retention_days: 91 })).rejects.toThrow();
      const sentence = {
        segment_id: newUuid(),
        source: "mic" as const,
        user_id: ana.user_id,
        text: "x",
        language: "en" as const,
        started_at: Date.now(),
        ended_at: Date.now(),
        asr_confidence: null,
      };
      expect(await storage.forUser(ana).saveSentence(newUuid(), sentence)).toBe("not_stored");
      await repo(boss).saveSettings({ ...settings, retention_days: 7 });
      expect(await storage.forUser(ana).saveSentence(newUuid(), sentence)).toBe("stored");
      const kept = await query(
        urlFor(database),
        "SELECT expires_at - ended_at = interval '7 days' AS week FROM utterances WHERE id = $1",
        [sentence.segment_id],
      );
      expect(kept.rows).toEqual([{ week: true }]);
    });

    it("never loses the last admin, even to two at once", async () => {
      const { repo, boss, ana, database } = h;
      const last = { code: "last_admin" };
      await expect(repo(boss).updateMember(boss.user_id, { role: "member" })).rejects.toMatchObject(
        last,
      );
      await expect(
        repo(boss).updateMember(boss.user_id, { status: "deactivated" }),
      ).rejects.toMatchObject(last);
      await expect(
        query(urlFor(database), "DELETE FROM users WHERE id = $1", [boss.user_id]),
      ).rejects.toMatchObject({ constraint: "last_admin" });

      await repo(boss).updateMember(ana.user_id, { role: "admin" });
      const results = await Promise.allSettled([
        repo(boss).updateMember(ana.user_id, { role: "member" }),
        repo(ana).updateMember(boss.user_id, { role: "member" }),
      ]);
      // Under READ COMMITTED, the winner updates its target and the loser either hits the
      // `last_admin` trigger or sees RLS hide the row (`null`) once its own admin role is revoked.
      expect(results.filter((r) => r.status === "fulfilled" && r.value !== null)).toHaveLength(1);
      const loser = results.find((r) => !(r.status === "fulfilled" && r.value !== null));
      if (loser?.status === "rejected") expect(loser.reason).toMatchObject(last);
      else expect(loser).toEqual({ status: "fulfilled", value: null });
      const admins = await query(
        urlFor(database),
        "SELECT id FROM users WHERE company_id = $1 AND role = 'admin' AND status = 'active'",
        [boss.company_id],
      );
      expect(admins.rows).toHaveLength(1);
    });

    it("signs in once with a link, by a hashed token; a deactivated one for data only", async () => {
      const { repo, other, storage, database } = h;
      expect(await storage.signIn.issueSignIn("nobody@acme.test", "sa-east-1")).toBeNull();
      const link = await storage.signIn.issueSignIn(" BOSS@globex.test ", "sa-east-1");
      expect(link).toMatchObject({ user_id: other.user_id, company_id: other.company_id });
      const token = link?.token as string;
      const stored = await query(
        urlFor(database),
        "SELECT token_hash = sha256($1::bytea) AS hashed FROM sign_in_tokens",
        [Buffer.from(token)],
      );
      expect(stored.rows).toEqual([{ hashed: true }]);
      const twice = await Promise.all([
        storage.signIn.exchangeSignIn(token),
        storage.signIn.exchangeSignIn(token),
      ]);
      expect(twice.filter(Boolean)).toEqual([
        { company_id: other.company_id, user_id: other.user_id, role: "admin", data_only: false },
      ]);
      expect(await storage.signIn.exchangeSignIn("unknown")).toBeNull();

      const late = (await storage.signIn.issueSignIn("boss@globex.test", "sa-east-1"))
        ?.token as string;
      await query(
        urlFor(database),
        `UPDATE sign_in_tokens SET created_at = now() - interval '1 hour',
         expires_at = now() - interval '45 minutes'`,
      );
      expect(await storage.signIn.exchangeSignIn(late)).toBeNull();
      await storage.purgeExpired();
      expect((await query(urlFor(database), "SELECT 1 FROM sign_in_tokens")).rowCount).toBe(0);

      const gone = { ...person("gone"), email: "gone@globex.test" };
      const added = await repo(other).addMember(gone);
      const theirs = (await storage.signIn.issueSignIn("gone@globex.test", "sa-east-1"))
        ?.token as string;
      await repo(other).updateMember(added.user_id, { status: "deactivated" });
      // The link made before stays dead; a new one is for their data only (D-089).
      expect(await storage.signIn.exchangeSignIn(theirs)).toBeNull();
      const closed = await storage.signIn.issueSignIn("gone@globex.test", "sa-east-1");
      expect(closed).toMatchObject({ user_id: added.user_id, data_only: true });
      const stale = (await storage.signIn.issueSignIn("gone@globex.test", "sa-east-1"))
        ?.token as string;
      expect(await storage.signIn.exchangeSignIn(closed?.token as string)).toMatchObject({
        user_id: added.user_id,
        data_only: true,
      });
      // Not once the account is active again.
      await repo(other).updateMember(added.user_id, { status: "active" });
      expect(await storage.signIn.exchangeSignIn(stale)).toBeNull();
      await repo(other).updateMember(added.user_id, { status: "deactivated" });
      expect(await repo(other).colleagues([added.user_id])).toEqual([]);
    });

    it("drops records 12 months old, and keeps the words and the weekly counts (D-090)", async () => {
      const { ana, storage, database } = h;
      const db = urlFor(database);
      const { company_id, user_id } = ana;
      const count = async (table: string, id: string, column = "id") =>
        (await query(db, `SELECT 1 FROM ${table} WHERE ${column} = $1`, [id])).rowCount;
      /** A meeting, a device and a session on it, all that many days ago. */
      async function past(days: number, ended: boolean) {
        const [meeting, device, session] = [newUuid(), newUuid(), newUuid()];
        const when = `now() - interval '${days} days'`;
        await query(
          db,
          `INSERT INTO meetings (company_id, id, profile, language_pair, started_at, ended_at)
         VALUES ($1, $2, 'team', 'en__pt-BR', ${when}, ${ended ? when : "NULL"})`,
          [company_id, meeting],
        );
        await query(
          db,
          `INSERT INTO devices (company_id, id, kind, owner_user_id, name, created_at)
         VALUES ($1, $2, 'desktop', $3, 'd', ${when})`,
          [company_id, device, user_id],
        );
        await query(
          db,
          `INSERT INTO sessions (company_id, id, meeting_id, device_id, user_id, mode, started_at,
           ended_at)
         VALUES ($1, $2, $3, $4, $5, 'meeting', ${when}, ${ended ? when : "NULL"})`,
          [company_id, session, meeting, device, user_id],
        );
        return { meeting, device, session };
      }
      const old = await past(367, true);
      const crashed = await past(367, false);
      const recent = await past(360, true);
      const month = (months: number) =>
        `date_trunc('month', now() - interval '${months} months')::date`;
      for (const months of [13, 12, 2])
        await query(
          db,
          `INSERT INTO listener_help_usage (company_id, user_id, month, meeting_id, seconds)
         VALUES ($1, $2, ${month(months)}, $3, 60)`,
          [company_id, user_id, old.meeting],
        );
      // Devices with no session: one seen lately, one not.
      const [seen, unused] = [newUuid(), newUuid()];
      await query(
        db,
        `INSERT INTO devices (company_id, id, kind, name, created_at, last_seen_at)
       VALUES ($1, $2, 'room', 'seen', now() - interval '2 years', now()),
              ($1, $3, 'room', 'unused', now() - interval '2 years',
               now() - interval '13 months')`,
        [company_id, seen, unused],
      );
      // The word, its moment and its states, of that old session.
      const word = newUuid();
      await query(
        db,
        `INSERT INTO learning_events (company_id, id, user_id, expression, expression_key, language,
         meaning, first_signal, learning_state, state_history, last_moment_at, created_at)
       VALUES ($1, $2, $3, 'old word', 'old word', 'en', 'm', 'code_switch', 'DISCOVERED', '[]',
         now() - interval '367 days', now() - interval '367 days')`,
        [company_id, word, user_id],
      );
      await query(
        db,
        `INSERT INTO word_moments (company_id, id, user_id, session_id, segment_id, expression,
         expression_key, language, signal, at)
       VALUES ($1, $2, $3, $4, $2, 'old word', 'old word', 'en', 'code_switch',
         now() - interval '367 days')`,
        [company_id, newUuid(), user_id, old.session],
      );
      await query(
        db,
        `INSERT INTO insight_weeks (company_id, week_start, figures)
       VALUES ($1, date_trunc('week', now() - interval '3 weeks')::date, '{}')
       ON CONFLICT DO NOTHING`,
        [company_id],
      );
      const weeks = async () => (await count("insight_weeks", company_id, "company_id")) ?? 0;
      const before = await weeks();

      await storage.purgeExpired();
      await storage.purgeExpired();

      for (const gone of [old, crashed]) {
        expect(await count("sessions", gone.session)).toBe(0);
        expect(await count("meetings", gone.meeting)).toBe(0);
        expect(await count("meeting_ends", gone.meeting, "meeting_id")).toBe(0);
        expect(await count("devices", gone.device)).toBe(0);
      }
      expect(await count("sessions", recent.session)).toBe(1);
      expect(await count("meetings", recent.meeting)).toBe(1);
      expect(await count("devices", recent.device)).toBe(1);
      expect([await count("devices", seen), await count("devices", unused)]).toEqual([1, 0]);
      expect(await count("listener_help_usage", old.meeting, "meeting_id")).toBe(1);
      expect(await count("learning_events", word)).toBe(1);
      expect(await count("word_moments", old.session, "session_id")).toBe(1);
      expect(await weeks()).toBeGreaterThanOrEqual(before);
    });
  },
);
