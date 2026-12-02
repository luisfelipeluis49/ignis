import { expect } from "bun:test";
import type { ReportBody } from "@ignis/contracts";
import pg from "pg";
import type { Intervention } from "../src/intelligence/types.ts";
import type { LearningProposal } from "../src/memory/types.ts";
import {
  newUuid,
  openStorage,
  type SceneSummary,
  type SentenceToStore,
} from "../src/storage/index.ts";
import { migrate } from "../src/storage/migrate.ts";

export const adminUrl = process.env.DATABASE_URL;
export const storageEnabled = Boolean(adminUrl) || process.env.CI === "true";
export const PASSWORD = "ignis_test_only";

export const TABLES = [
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
export const PERSONAL = TABLES.slice(0, 7);

export function urlFor(db: string, user?: string): string {
  const url = new URL(adminUrl as string);
  url.pathname = `/${db}`;
  if (user) {
    url.username = user;
    url.password = PASSWORD;
  }
  return url.toString();
}

export async function query(url: string, sql: string, values: unknown[] = []) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await client.query(sql, values);
  } finally {
    await client.end();
  }
}

/** Companies and people, as the database's superuser. */
export async function addPeople(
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

export const company = newUuid();
export const ana = { company_id: company, user_id: newUuid() };
export const ben = { company_id: company, user_id: newUuid() };
export const admin = { company_id: company, user_id: newUuid() };
/** Ana's user id under another company. */
export const elsewhere = { company_id: newUuid(), user_id: ana.user_id };

export const session = newUuid();
export const NOW = Date.now();
export const DAY = 86_400_000;

export const sentence = (over: Partial<SentenceToStore> = {}): SentenceToStore => ({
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

export const intervention = (over: Partial<Intervention> = {}): Intervention => {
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

export const hint = (segment_id: string, over: Partial<LearningProposal> = {}): LearningProposal =>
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

export const use = (
  kind: "used_with_help" | "recalled_in_practice" | "used_on_your_own",
): LearningProposal => ({
  kind,
  user_id: ana.user_id,
  segment_id: newUuid(),
  language: "en",
  expression: "umbrella",
  at: new Date(NOW + 1000).toISOString(),
});

export const report: ReportBody = {
  my_sentences: [],
  mistakes: [],
  words_needed: [{ expression: "umbrella", meaning: "guarda-chuva", times: 1 }],
  went_well: ["ok"],
  focus_next: "past tense",
};

export const scene = (over: Partial<SceneSummary> = {}): SceneSummary => ({
  session_id: session,
  language: "en",
  person_name: "Priya",
  person_role: "product manager",
  topic_id: "release_delay",
  targets: ["umbrella"],
  ...over,
});

export async function createStorageHarness(prefix: string, checkMigrationList = false) {
  const suffix = newUuid().replaceAll("-", "").slice(-12);
  const database = `ignis_test_${prefix}_${suffix}`;
  const login = `ignis_test_app_${prefix}_${suffix}`;
  const own = sentence();
  const card = intervention({ segment_id: own.segment_id });

  expect(Boolean(adminUrl), "DATABASE_URL must be set in CI").toBe(true);
  await query(adminUrl as string, `CREATE DATABASE ${database}`);
  const applied = await migrate(urlFor(database));
  if (checkMigrationList) {
    expect(applied).toEqual([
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
  }
  await addPeople(urlFor(database), company, [ana.user_id, ben.user_id]);
  await addPeople(urlFor(database), company, [admin.user_id], "admin");
  await addPeople(urlFor(database), elsewhere.company_id, [newUuid()]);
  await query(
    adminUrl as string,
    `CREATE ROLE ${login} LOGIN PASSWORD '${PASSWORD}' IN ROLE ignis_app`,
  );
  const storage = openStorage({ databaseUrl: urlFor(database, login), retentionDays: 30, max: 4 });

  const repo = storage.forUser(ana);
  await repo.saveSentence(session, own);
  await repo.saveIntervention(card);
  await repo.applyLearning(session, [hint(own.segment_id)], new Map([[own.segment_id, "x"]]));
  const reportId = (await repo.saveReport(session, report)).report_id as string;
  await repo.saveScene(scene());
  expect(await repo.saveFeedback(card.intervention_id, "helpful")).toBe(true);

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

  return {
    suffix,
    database,
    login,
    storage,
    own,
    card,
    reportId,
    asApp,
    close: async () => {
      await storage?.close();
      if (!adminUrl) return;
      await query(adminUrl, `DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
      await query(adminUrl, `DROP ROLE IF EXISTS ${login}`);
    },
  };
}

export type StorageHarness = Awaited<ReturnType<typeof createStorageHarness>>;
