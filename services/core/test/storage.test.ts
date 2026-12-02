// Storage row-level security, ownership, idempotent learning, and retention against a real
// Postgres (infra/compose.yaml). Skipped without DATABASE_URL, except in CI.
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import pg from "pg";
import type { Intervention } from "../src/intelligence/types.ts";
import { meetingProposals, shownExpressions } from "../src/memory/index.ts";
import type { LearningProposal } from "../src/memory/types.ts";
import { loadRetentionDays, newUuid, openStorage } from "../src/storage/index.ts";
import {
  addPeople,
  admin,
  ana,
  ben,
  company,
  createStorageHarness,
  DAY,
  elsewhere,
  hint,
  intervention,
  NOW,
  PERSONAL,
  query,
  report,
  type StorageHarness,
  scene,
  sentence,
  session,
  storageEnabled,
  TABLES,
  urlFor,
  use,
} from "./storage-helpers.ts";

describe("retention setting", () => {
  it("is 30 days by default and accepts 0 to 90", () => {
    expect(loadRetentionDays({})).toBe(30);
    expect(loadRetentionDays({ IGNIS_UTTERANCE_RETENTION_DAYS: "0" })).toBe(0);
    for (const bad of ["-1", "91", "1.5", "x"])
      expect(() => loadRetentionDays({ IGNIS_UTTERANCE_RETENTION_DAYS: bad })).toThrow();
  });
});

describe.skipIf(!storageEnabled)("storage RLS and isolation against Postgres", () => {
  let h: StorageHarness;

  beforeAll(async () => {
    h = await createStorageHarness("rls", true);
  });

  afterAll(async () => {
    await h?.close();
  });

  it("works as a role that cannot get around row-level security", async () => {
    const { asApp, database } = h;
    const role = await asApp(
      {},
      `SELECT rolsuper, rolbypassrls, pg_has_role(current_user, 'ignis_owner', 'MEMBER') AS owner
         FROM pg_roles WHERE rolname = current_user`,
    );
    expect(role.rows[0]).toEqual({ rolsuper: false, rolbypassrls: false, owner: false });
    const tables = await query(
      urlFor(database),
      `SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity, c.relowner::regrole::text AS owner,
              EXISTS (SELECT 1 FROM pg_attribute a
                       WHERE a.attrelid = c.oid AND a.attname = 'company_id') AS company
         FROM pg_class c
        WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
          AND c.relname <> 'schema_migrations'`,
    );
    expect(tables.rows.map((r) => r.relname).sort()).toEqual([...TABLES].sort());
    for (const row of tables.rows)
      expect(row).toMatchObject({
        relrowsecurity: true,
        relforcerowsecurity: true,
        owner: "ignis_owner",
        company: row.relname !== "companies",
      });
  });

  it("refuses to work with an owner or superuser connection", async () => {
    const unsafe = openStorage({ databaseUrl: urlFor(h.database), retentionDays: 30 });
    await expect(unsafe.forUser(ana).cards()).rejects.toMatchObject({ code: "unsafe_role" });
    await unsafe.close();
  });

  it("lets the person read their own data", async () => {
    const { storage, own, reportId } = h;
    const repo = storage.forUser(ana);
    expect(await repo.sentences(session)).toHaveLength(1);
    const [stored] = await repo.interventions(session);
    expect(stored?.card?.language).toBe("en");
    expect([...shownExpressions([stored as Intervention])]).toEqual(["postpone", "delay"]);
    // What the learning rules need survives the round trip.
    expect(
      meetingProposals([stored as Intervention], await repo.sentences(session), ana.user_id),
    ).toMatchObject([{ kind: "hint_shown", language: "en", segment_id: own.segment_id }]);
    expect(await repo.cards()).toHaveLength(1);
    expect(await repo.moments({ session_id: session })).toMatchObject([{ heard: "x" }]);
    expect(await repo.reports()).toMatchObject([{ report_id: reportId, session_id: session }]);
    expect((await repo.report(reportId))?.body).toEqual(report);
    expect(await repo.saveReport(session, report)).toEqual({
      report_id: reportId,
      created: false,
    });
  });

  for (const [who, scope] of [
    ["another user", ben],
    ["an admin", admin],
    ["the same user id in another company", elsewhere],
  ] as const) {
    it(`shows ${who} nothing`, async () => {
      const { storage, card, reportId, asApp } = h;
      const repo = storage.forUser(scope);
      expect(await repo.sentences(session)).toEqual([]);
      expect(await repo.interventions(session)).toEqual([]);
      expect(await repo.cards()).toEqual([]);
      expect(await repo.moments()).toEqual([]);
      expect(await repo.reports()).toEqual([]);
      expect(await repo.report(reportId)).toBeNull();
      expect(await repo.recentScenes()).toEqual([]);
      expect(await repo.recentMistakes(5)).toEqual([]);
      expect(await repo.saveFeedback(card.intervention_id, "wrong")).toBe(false);
      for (const table of PERSONAL) {
        const rows = await asApp(
          { company: scope.company_id, user: scope.user_id },
          `SELECT * FROM ${table}`,
        );
        expect(rows.rows).toEqual([]);
      }
    });
  }

  it("lets nobody write in someone else's name", async () => {
    const { card, asApp } = h;
    const asBen = { company: company, user: ben.user_id };
    await expect(
      asApp(
        asBen,
        `INSERT INTO feedback (company_id, id, user_id, intervention_id, verdict)
         VALUES ('${company}', '${newUuid()}', '${ben.user_id}', '${card.intervention_id}', 'wrong')`,
      ),
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      asApp(
        asBen,
        `INSERT INTO conversation_reports (company_id, id, user_id, session_id, body)
         VALUES ('${company}', '${newUuid()}', '${ana.user_id}', '${newUuid()}', '{}')`,
      ),
    ).rejects.toMatchObject({ code: "42501" });
    const updated = await asApp(asBen, "UPDATE learning_events SET meaning = 'x'");
    expect(updated.rowCount).toBe(0);
    // No delete at all for the application.
    await expect(
      asApp({ company, user: ana.user_id }, "DELETE FROM utterances"),
    ).rejects.toMatchObject({ code: "42501" });
  });

  it("fails closed without a company or a user", async () => {
    const { asApp, database, login } = h;
    for (const table of PERSONAL) {
      await expect(asApp({ user: ana.user_id }, `SELECT * FROM ${table}`)).rejects.toMatchObject({
        code: "42704",
      });
      await expect(asApp({ company }, `SELECT * FROM ${table}`)).rejects.toMatchObject({
        code: "42704",
      });
    }
    // On a pooled connection the settings of the transaction before are gone, not kept.
    const client = new pg.Client({ connectionString: urlFor(database, login) });
    await client.connect();
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.company_id', $1, true)", [company]);
    await client.query("SELECT set_config('app.user_id', $1, true)", [ana.user_id]);
    await client.query("COMMIT");
    await expect(client.query("SELECT * FROM utterances")).rejects.toMatchObject({
      code: "22P02",
    });
    await client.end();
    // Two new connections for every table: slow on a busy machine.
  }, 30_000);
});

describe.skipIf(!storageEnabled)(
  "storage ownership, learning, and retention against Postgres",
  () => {
    let h: StorageHarness;

    beforeAll(async () => {
      h = await createStorageHarness("ret");
    });

    afterAll(async () => {
      await h?.close();
    });

    it("stores only the person's own microphone sentences", async () => {
      const { storage } = h;
      const repo = storage.forUser(ana);
      const s = newUuid();
      for (const over of [
        { source: "system" as const },
        { user_id: ben.user_id },
        { user_id: null },
      ])
        await expect(repo.saveSentence(s, sentence(over))).rejects.toMatchObject({
          code: "not_own",
        });
      await expect(
        repo.saveIntervention(intervention({ target_user_id: ben.user_id })),
      ).rejects.toMatchObject({ code: "not_own" });
      await expect(
        repo.applyLearning(s, [hint(newUuid(), { user_id: ben.user_id })]),
      ).rejects.toMatchObject({ code: "not_own" });
      expect(await repo.sentences(s)).toEqual([]);
      expect(() => storage.forUser({ company_id: "cmp_dev", user_id: ana.user_id })).toThrow(
        "company_id must be a UUID",
      );
    });

    it("never stores a card with no target", async () => {
      const { storage, asApp, database } = h;
      const s = newUuid();
      const unowned = intervention({ session_id: s, target_user_id: null, shown: false });
      expect(await storage.forUser(ana).saveIntervention(unowned)).toBe("not_stored");
      const count = "SELECT 1 FROM interventions WHERE session_id = $1";
      expect((await query(urlFor(database), count, [s])).rowCount).toBe(0);
      // The database refuses it too.
      await expect(
        asApp(
          { company, user: ana.user_id },
          `INSERT INTO interventions (company_id, id, session_id, segment_id, kind, tier, latency_ms,
           shown, created_at, expires_at)
         VALUES ('${company}', '${newUuid()}', '${s}', '${newUuid()}', 'word_hint', 1, 1, false,
           now(), now())`,
        ),
      ).rejects.toMatchObject({ code: expect.stringMatching(/^(23502|42501)$/) });
    });

    it("keeps interventions as long as sentences, then purges them and their feedback", async () => {
      const { storage, card, asApp, database, login } = h;
      const s = newUuid();
      const repo = storage.forUser(ana);
      const at = (days: number) =>
        intervention({ session_id: s, created_at: new Date(NOW - days * DAY).toISOString() });
      const old = at(31);
      const recent = at(29);
      expect(await repo.saveIntervention(old)).toBe("stored");
      await repo.saveIntervention(recent);
      // Expired: not readable and no new feedback, even before the purge.
      expect((await repo.interventions(s)).map((i) => i.intervention_id)).toEqual([
        recent.intervention_id,
      ]);
      expect(await repo.saveFeedback(old.intervention_id, "wrong")).toBe(false);
      await asApp(
        { company, user: ana.user_id },
        `INSERT INTO feedback (company_id, id, user_id, intervention_id, verdict)
       VALUES ('${company}', '${newUuid()}', '${ana.user_id}', '${old.intervention_id}', 'wrong')`,
      );

      const short = openStorage({ databaseUrl: urlFor(database, login), retentionDays: 7 });
      await short.forUser(ana).saveIntervention(at(8));
      const none = openStorage({ databaseUrl: urlFor(database, login), retentionDays: 0 });
      expect(await none.forUser(ana).saveIntervention(at(0))).toBe("not_stored");
      await short.close();
      await none.close();

      expect(await storage.purgeExpired()).toEqual({ utterances: 0, reports: 0, interventions: 2 });
      const left = await query(
        urlFor(database),
        "SELECT id FROM interventions WHERE session_id = $1",
        [s],
      );
      expect(left.rows).toEqual([{ id: recent.intervention_id }]);
      const verdicts = await query(urlFor(database), "SELECT intervention_id FROM feedback");
      expect(verdicts.rows).toEqual([{ intervention_id: card.intervention_id }]);
    });

    it("learns idempotently by segment and never moves a state down", async () => {
      const { storage, asApp, database } = h;
      const user_id = newUuid();
      await addPeople(urlFor(database), company, [user_id]);
      const person = storage.forUser({ company_id: company, user_id });
      const mine = (p: LearningProposal): LearningProposal => ({ ...p, user_id });
      const segment = newUuid();

      // The same segment from several workers at once: one card, one moment.
      const results = await Promise.all(
        Array.from({ length: 4 }, () => person.applyLearning(session, [mine(hint(segment))])),
      );
      expect(results.flat()).toHaveLength(1);
      expect(await person.cards()).toMatchObject([{ moments: 1, learning_state: "DISCOVERED" }]);

      // Another segment, written another way, is a second moment of the same card.
      await person.applyLearning(session, [mine(hint(newUuid(), { expression: "umbrella." }))]);
      await person.applyLearning(session, [mine(use("used_on_your_own"))]);
      expect(await person.applyLearning(session, [mine(use("used_with_help"))])).toEqual([]);
      await person.applyLearning(session, [mine(hint(newUuid()))]);
      const [after] = await person.cards();
      expect(after).toMatchObject({
        expression: "Umbrella",
        moments: 3,
        learning_state: "USED_INDEPENDENTLY",
      });
      expect(after?.state_history.map((h) => h.learning_state)).toEqual([
        "DISCOVERED",
        "USED_INDEPENDENTLY",
      ]);
      expect(await person.cards("DISCOVERED")).toEqual([]);
      await expect(
        asApp(
          { company, user: user_id },
          "UPDATE learning_events SET learning_state = 'DISCOVERED'",
        ),
      ).rejects.toMatchObject({ code: "23514" });
      expect(await storage.forUser(ben).cards()).toEqual([]);
    });

    it("deletes expired sentences and reports, and nothing else", async () => {
      const { storage, own, reportId, database, login } = h;
      const s = newUuid();
      const repo = storage.forUser(ana);
      const old = sentence({ started_at: NOW - 31 * DAY, ended_at: NOW - 31 * DAY });
      const recent = sentence({ started_at: NOW - 29 * DAY, ended_at: NOW - 29 * DAY });
      await repo.saveSentence(s, old);
      await repo.saveSentence(s, recent);
      const practised = newUuid();
      await repo.saveSentence(practised, sentence({ mode: "practice" }));
      expect(await repo.sentences(practised)).toMatchObject([{ mode: "practice" }]);
      const oldReport = await repo.saveReport(s, report, new Date(NOW - 400 * DAY));
      // Expired data is not readable even before the purge.
      expect((await repo.sentences(s)).map((r) => r.segment_id)).toEqual([recent.segment_id]);
      expect(await repo.report(oldReport.report_id as string)).toBeNull();

      const short = openStorage({ databaseUrl: urlFor(database, login), retentionDays: 7 });
      const aged = sentence({ started_at: NOW - 8 * DAY, ended_at: NOW - 8 * DAY });
      await short.forUser(ana).saveSentence(s, aged);
      const none = openStorage({ databaseUrl: urlFor(database, login), retentionDays: 0 });
      expect(await none.forUser(ana).saveSentence(s, sentence())).toBe("not_stored");
      await short.close();
      await none.close();

      expect(await storage.purgeExpired()).toEqual({ utterances: 2, reports: 1, interventions: 0 });
      expect(await storage.purgeExpired()).toEqual({ utterances: 0, reports: 0, interventions: 0 });
      const left = await query(urlFor(database), "SELECT id FROM utterances ORDER BY ended_at");
      expect(left.rows).toHaveLength(3);
      expect(left.rows.map((r) => r.id)).toContain(recent.segment_id);
      expect(left.rows.map((r) => r.id)).toContain(own.segment_id);
      const reports = await query(urlFor(database), "SELECT id FROM conversation_reports");
      expect(reports.rows).toEqual([{ id: reportId }]);
    });

    it("keeps a practice scene for 30 days, for the person only", async () => {
      const { storage, asApp, database } = h;
      const repo = storage.forUser(ana);
      expect(await repo.recentScenes()).toEqual([scene()]);
      // One per session.
      await repo.saveScene(scene({ person_name: "Other" }));
      const old = scene({ session_id: newUuid() });
      await repo.saveScene(old, new Date(NOW - 31 * DAY));
      expect(await repo.recentScenes()).toEqual([scene()]);
      await expect(
        asApp(
          { company, user: ben.user_id },
          `INSERT INTO practice_scenes (company_id, id, user_id, session_id, language, person_name,
           person_role, topic_id, targets, expires_at)
         VALUES ('${company}', '${newUuid()}', '${ana.user_id}', '${newUuid()}', 'en', 'a', 'b',
           'c', '[]', now())`,
        ),
      ).rejects.toMatchObject({ code: "42501" });
      await storage.purgeExpired();
      const left = await query(urlFor(database), "SELECT session_id FROM practice_scenes");
      expect(left.rows).toEqual([{ session_id: session }]);
    });
  },
);
