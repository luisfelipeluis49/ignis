// Storage against a real Postgres (infra/compose.yaml). DATABASE_URL is a superuser: the test
// makes its own database, migrates it, and then works as a login that is only a member of
// ignis_app, as the backend does. Skipped without DATABASE_URL, except in CI.
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import type { ReportBody } from "@ignis/contracts";
import pg from "pg";
import type { Intervention } from "../src/intelligence/types.ts";
import { meetingProposals, shownExpressions } from "../src/memory/index.ts";
import type { LearningProposal } from "../src/memory/types.ts";
import {
  loadRetentionDays,
  newUuid,
  openStorage,
  type SceneSummary,
  type SentenceToStore,
  type Storage,
} from "../src/storage/index.ts";
import { migrate } from "../src/storage/migrate.ts";

const MIGRATE = new URL("../src/storage/migrate.ts", import.meta.url).pathname;

const adminUrl = process.env.DATABASE_URL;
const enabled = Boolean(adminUrl) || process.env.CI === "true";

const TABLES = [
  "utterances",
  "interventions",
  "word_moments",
  "learning_events",
  "conversation_reports",
  "feedback",
  "practice_scenes",
  "recognised_lines",
  "audit_events",
  "audit_retention_changes",
  "insight_weeks",
  "shared_lines",
  "transcript_consents",
  "data_jobs",
  "erased_sessions",
  "orphaned_exports",
  "companies",
  "company_domains",
  "users",
  "devices",
  "meetings",
  "sessions",
  "terms",
  "term_senses",
  "integration_connections",
  "sign_in_tokens",
  "listener_help_usage",
  "meeting_ends",
  "term_usage",
  "rooms",
  "room_units",
  "device_tokens",
  "consents",
  "voiceprints",
  "company_sso",
  "sso_connections",
  "sso_events",
  "scim_users",
  "sso_flows",
];
/** What the person's own repository holds. */
const PERSONAL = TABLES.slice(0, 7);

const suffix = newUuid().replaceAll("-", "").slice(-12);
const database = `ignis_test_${suffix}`;
const login = `ignis_test_app_${suffix}`;
const PASSWORD = "ignis_test_only";

function urlFor(db: string, user?: string): string {
  const url = new URL(adminUrl as string);
  url.pathname = `/${db}`;
  if (user) {
    url.username = user;
    url.password = PASSWORD;
  }
  return url.toString();
}

async function query(url: string, sql: string, values: unknown[] = []) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await client.query(sql, values);
  } finally {
    await client.end();
  }
}

/** Companies and people, as the database's superuser. */
async function addPeople(
  url: string,
  company_id: string,
  ids: string[],
  role: "admin" | "member" = "member",
) {
  await query(
    url,
    "INSERT INTO companies (id, name, plan, region) VALUES ($1, 'c', 'pilot', 'r') ON CONFLICT DO NOTHING",
    [company_id],
  );
  for (const id of ids)
    await query(
      url,
      `INSERT INTO users (company_id, id, email, display_name, native_language, learning_language,
         role) VALUES ($1, $2, $3, 'p', 'pt-BR', 'en', $4)`,
      [company_id, id, `${id}@test.invalid`, role],
    );
}

const company = newUuid();
const ana = { company_id: company, user_id: newUuid() };
const ben = { company_id: company, user_id: newUuid() };
const admin = { company_id: company, user_id: newUuid() };
/** Ana's user id under another company. */
const elsewhere = { company_id: newUuid(), user_id: ana.user_id };

const session = newUuid();
const NOW = Date.now();
const DAY = 86_400_000;

const sentence = (over: Partial<SentenceToStore> = {}): SentenceToStore => ({
  segment_id: newUuid(),
  source: "mic",
  user_id: ana.user_id,
  text: "I need to adiar my meeting.",
  language: "en",
  started_at: NOW - 2000,
  ended_at: NOW,
  asr_confidence: 0.9,
  ...over,
});

const intervention = (over: Partial<Intervention> = {}): Intervention => {
  const intervention_id = newUuid();
  return {
    intervention_id,
    session_id: session,
    segment_id: newUuid(),
    kind: "word_hint",
    signal: "code_switch",
    target_user_id: ana.user_id,
    expression: "postpone",
    meaning: "adiar",
    plain: null,
    tier: 1,
    latency_ms: 40,
    shown: true,
    dropped_reason: null,
    created_at: new Date(NOW).toISOString(),
    card: {
      intervention_id,
      kind: "word_hint",
      signal: "code_switch",
      targets: [ana.user_id],
      expression: "postpone",
      meaning: "adiar",
      language: "en",
      plain: null,
      meaning_source: null,
      example: null,
      said: "adiar",
      candidates: [{ expression: "delay", meaning: "atrasar" }],
      tier: 1,
      expires_at: new Date(NOW + 8000).toISOString(),
    },
    ...over,
  };
};

const hint = (segment_id: string, over: Partial<LearningProposal> = {}): LearningProposal =>
  ({
    kind: "hint_shown",
    user_id: ana.user_id,
    segment_id,
    language: "en",
    expression: "Umbrella",
    signal: "code_switch",
    meaning: "guarda-chuva",
    at: new Date(NOW).toISOString(),
    ...over,
  }) as LearningProposal;

const use = (
  kind: "used_with_help" | "recalled_in_practice" | "used_on_your_own",
): LearningProposal => ({
  kind,
  user_id: ana.user_id,
  segment_id: newUuid(),
  language: "en",
  expression: "umbrella",
  at: new Date(NOW + 1000).toISOString(),
});

const report: ReportBody = {
  my_sentences: [],
  mistakes: [],
  words_needed: [{ expression: "umbrella", meaning: "guarda-chuva", times: 1 }],
  went_well: ["ok"],
  focus_next: "past tense",
};

const scene = (over: Partial<SceneSummary> = {}): SceneSummary => ({
  session_id: session,
  language: "en",
  person_name: "Priya",
  person_role: "product manager",
  topic_id: "release_delay",
  targets: ["umbrella"],
  ...over,
});

describe("retention setting", () => {
  it("is 30 days by default and accepts 0 to 90", () => {
    expect(loadRetentionDays({})).toBe(30);
    expect(loadRetentionDays({ IGNIS_UTTERANCE_RETENTION_DAYS: "0" })).toBe(0);
    for (const bad of ["-1", "91", "1.5", "x"])
      expect(() => loadRetentionDays({ IGNIS_UTTERANCE_RETENTION_DAYS: bad })).toThrow();
  });
});

describe.skipIf(!enabled)("storage against Postgres", () => {
  let storage: Storage;
  const own = sentence();
  const card = intervention({ segment_id: own.segment_id });
  let reportId = "";

  beforeAll(async () => {
    expect(Boolean(adminUrl), "DATABASE_URL must be set in CI").toBe(true);
    await query(adminUrl as string, `CREATE DATABASE ${database}`);
    expect(await migrate(urlFor(database))).toEqual([
      "0001_personal_data.sql",
      "0002_intervention_retention.sql",
      "0003_practice_scenes.sql",
      "0004_companies.sql",
      "0005_meetings.sql",
      "0006_gate_m6.sql",
      "0007_domains.sql",
      "0008_rooms.sql",
      "0009_room_sessions.sql",
      "0010_room_voice.sql",
      "0011_guests.sql",
      "0012_voice.sql",
      "0013_forgetting.sql",
      "0014_gate_m7.sql",
      "0015_audit.sql",
      "0016_insights.sql",
      "0017_shared_lines.sql",
      "0018_data_jobs.sql",
      "0019_guest_data.sql",
      "0020_transcript_reading.sql",
      "0021_orphaned_exports.sql",
      "0022_sso.sql",
      "0023_sso_flows.sql",
      "0024_guest_retention.sql",
      "0025_consent_at_end.sql",
      "0026_insights_bound.sql",
      "0027_closed_account_data.sql",
      "0028_old_records.sql",
      "0029_closed_account_no_export.sql",
      "0030_region_and_retention.sql",
      "0031_audit_retention_delay.sql",
      "0032_es_419_translations.sql",
      "0033_session_recovery.sql",
    ]);
    await addPeople(urlFor(database), company, [ana.user_id, ben.user_id]);
    await addPeople(urlFor(database), company, [admin.user_id], "admin");
    await addPeople(urlFor(database), elsewhere.company_id, [newUuid()]);
    await query(
      adminUrl as string,
      `CREATE ROLE ${login} LOGIN PASSWORD '${PASSWORD}' IN ROLE ignis_app`,
    );
    storage = openStorage({ databaseUrl: urlFor(database, login), retentionDays: 30, max: 4 });

    const repo = storage.forUser(ana);
    await repo.saveSentence(session, own);
    await repo.saveIntervention(card);
    await repo.applyLearning(session, [hint(own.segment_id)], new Map([[own.segment_id, "x"]]));
    reportId = (await repo.saveReport(session, report)).report_id as string;
    await repo.saveScene(scene());
    expect(await repo.saveFeedback(card.intervention_id, "helpful")).toBe(true);
  });

  afterAll(async () => {
    await storage?.close();
    if (!adminUrl) return;
    await query(adminUrl, `DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
    await query(adminUrl, `DROP ROLE IF EXISTS ${login}`);
  });

  /** One statement as the application's login, with the given settings in its transaction. */
  async function asApp(settings: { company?: string; user?: string }, sql: string) {
    const client = new pg.Client({ connectionString: urlFor(database, login) });
    await client.connect();
    try {
      await client.query("BEGIN");
      if (settings.company)
        await client.query("SELECT set_config('app.company_id', $1, true)", [settings.company]);
      if (settings.user)
        await client.query("SELECT set_config('app.user_id', $1, true)", [settings.user]);
      const result = await client.query(sql);
      await client.query("COMMIT");
      return result;
    } finally {
      await client.end();
    }
  }

  it("works as a role that cannot get around row-level security", async () => {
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
    const unsafe = openStorage({ databaseUrl: urlFor(database), retentionDays: 30 });
    await expect(unsafe.forUser(ana).cards()).rejects.toMatchObject({ code: "unsafe_role" });
    await unsafe.close();
  });

  it("lets the person read their own data", async () => {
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

  it("stores only the person's own microphone sentences", async () => {
    const repo = storage.forUser(ana);
    const s = newUuid();
    for (const over of [{ source: "system" as const }, { user_id: ben.user_id }, { user_id: null }])
      await expect(repo.saveSentence(s, sentence(over))).rejects.toMatchObject({ code: "not_own" });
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
      asApp({ company, user: user_id }, "UPDATE learning_events SET learning_state = 'DISCOVERED'"),
    ).rejects.toMatchObject({ code: "23514" });
    expect(await storage.forUser(ben).cards()).toEqual([]);
  });

  it("deletes expired sentences and reports, and nothing else", async () => {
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

  it("migrates once", async () => {
    expect(await migrate(urlFor(database))).toEqual([]);
  });

  it("removes stored cards with no target when it upgrades", async () => {
    const old = `${database}_up`;
    await query(adminUrl as string, `CREATE DATABASE ${old}`);
    try {
      await migrate(urlFor(old), { until: "0001_personal_data.sql" });
      for (const target of [null, ana.user_id])
        await query(
          urlFor(old),
          `INSERT INTO interventions (company_id, id, session_id, segment_id, kind, target_user_id,
             tier, latency_ms, shown, created_at)
           VALUES ($1, $2, $3, $4, 'word_hint', $5, 1, 1, false, now())`,
          [company, newUuid(), session, newUuid(), target],
        );
      expect(await migrate(urlFor(old))).toEqual([
        "0002_intervention_retention.sql",
        "0003_practice_scenes.sql",
        "0004_companies.sql",
        "0005_meetings.sql",
        "0006_gate_m6.sql",
        "0007_domains.sql",
        "0008_rooms.sql",
        "0009_room_sessions.sql",
        "0010_room_voice.sql",
        "0011_guests.sql",
        "0012_voice.sql",
        "0013_forgetting.sql",
        "0014_gate_m7.sql",
        "0015_audit.sql",
        "0016_insights.sql",
        "0017_shared_lines.sql",
        "0018_data_jobs.sql",
        "0019_guest_data.sql",
        "0020_transcript_reading.sql",
        "0021_orphaned_exports.sql",
        "0022_sso.sql",
        "0023_sso_flows.sql",
        "0024_guest_retention.sql",
        "0025_consent_at_end.sql",
        "0026_insights_bound.sql",
        "0027_closed_account_data.sql",
        "0028_old_records.sql",
        "0029_closed_account_no_export.sql",
        "0030_region_and_retention.sql",
        "0031_audit_retention_delay.sql",
        "0032_es_419_translations.sql",
        "0033_session_recovery.sql",
      ]);
      const rows = await query(
        urlFor(old),
        `SELECT target_user_id, expires_at - created_at = interval '30 days' AS month
           FROM interventions`,
      );
      expect(rows.rows).toEqual([{ target_user_id: ana.user_id, month: true }]);
    } finally {
      await query(adminUrl as string, `DROP DATABASE IF EXISTS ${old} WITH (FORCE)`);
    }
  }, 30_000);

  // As on RDS: the owner is no superuser, and its URL has no credentials (PGUSER, PGPASSWORD).
  it("migrates as a CREATEROLE database owner and makes the backend's login", async () => {
    const admin = adminUrl as string;
    const master = `ignis_test_master_${suffix}`;
    const app = `ignis_test_login_${suffix}`;
    const fresh = `${database}_rds`;
    // Roles are shared by the server, so they exist already: RDS's master would have made them.
    await query(admin, `CREATE ROLE ${master} LOGIN CREATEROLE PASSWORD '${PASSWORD}'`);
    await query(admin, `GRANT ignis_owner, ignis_app TO ${master} WITH ADMIN TRUE, SET FALSE`);
    await query(admin, `CREATE DATABASE ${fresh} OWNER ${master}`);
    try {
      const bare = new URL(urlFor(fresh));
      bare.username = "";
      bare.password = "";
      const appUrl = new URL(urlFor(fresh));
      appUrl.username = app;
      appUrl.password = "p'w %40 word";
      const run = (backendUrl: URL | string) =>
        Bun.spawnSync([process.execPath, "--no-env-file", "--no-install", MIGRATE, "--app-login"], {
          env: {
            DATABASE_URL: bare.toString(),
            PGUSER: master,
            PGPASSWORD: PASSWORD,
            APP_DATABASE_URL: backendUrl.toString(),
          },
        }).exitCode;
      expect(run(appUrl)).toBe(0);
      expect(run(appUrl)).toBe(0);
      const backend = openStorage({ databaseUrl: appUrl.toString(), retentionDays: 30 });
      expect(await backend.forUser(ana).cards()).toEqual([]);
      await backend.close();
      // Never the owner's own role.
      const own = new URL(appUrl);
      own.username = master;
      expect(run(own)).toBe(1);
      expect(run("postgresql://nopassword@localhost/x")).toBe(2);
    } finally {
      await query(admin, `DROP DATABASE IF EXISTS ${fresh} WITH (FORCE)`);
      await query(admin, `DROP ROLE IF EXISTS ${app}`);
      await query(admin, `DROP ROLE IF EXISTS ${master}`);
    }
  });
});
