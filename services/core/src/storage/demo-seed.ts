// Idempotent demo data seeder for live/demo environments (18 active seats with realistic usage).
// Never used in unit/integration tests that expect only the 3 minimal seedDev users.
import type { Language } from "@ignis/contracts";
import pg from "pg";
import { devId } from "../dev/ids.ts";
import { words } from "../intelligence/text.ts";
import { DEV_REGION } from "../region.ts";
import {
  buildDemoReportBody,
  buildLearningCards,
  buildMeetingWindows,
  DAY_MS,
  expressionKey,
  HOUR_MS,
  type MeetingWindow,
  MIN_MS,
  utcMondayMs,
} from "./demo-builders.ts";
import {
  DEMO_MEMBERS,
  DEMO_TERMS,
  type DemoExpression,
  type DemoMember,
  type DemoTerm,
  expressionsFor,
} from "./demo-fixtures.ts";
import type { DevSeedOptions } from "./operator.ts";

export { buildDemoReportBody } from "./demo-builders.ts";
export { DEMO_MEMBERS, type DemoMember } from "./demo-fixtures.ts";

const RESET_TABLES = [
  "feedback",
  "word_moments",
  "learning_events",
  "interventions",
  "conversation_reports",
  "utterances",
  "practice_scenes",
  "listener_help_usage",
  "sessions",
  "meetings",
  "insight_weeks",
] as const;

async function upsertCompanyAndMembers(
  client: pg.Client,
  company: string,
  region: string,
  domains: string[],
  adminEmail: string,
  adminNative: Language,
): Promise<void> {
  // Reset prior cmp_dev activity when running as superuser so updated demo cohorts replace stale
  // rows cleanly, then upsert company and 18 active seats as ignis_owner.
  await client.query("BEGIN");
  const roleCheck = await client.query<{ rolsuper: boolean }>(
    "SELECT rolsuper FROM pg_roles WHERE rolname = current_user",
  );
  if (roleCheck.rows[0]?.rolsuper) {
    for (const table of RESET_TABLES) {
      await client.query(`DELETE FROM ${table} WHERE company_id = $1`, [company]);
    }
  }
  await client.query("SET LOCAL ROLE ignis_owner");
  await client.query(
    `INSERT INTO companies (id, name, plan, region, email_domains)
     VALUES ($1, 'Development', 'enterprise', $2, $3::text[])
     ON CONFLICT (id) DO UPDATE SET name = excluded.name, plan = excluded.plan,
       region = excluded.region, email_domains = excluded.email_domains`,
    [company, region, domains],
  );
  for (const member of DEMO_MEMBERS) {
    const email = member.key === "usr_ana" ? adminEmail : member.email;
    const nativeLanguage = member.key === "usr_ana" ? adminNative : member.native_language;
    await client.query(
      `INSERT INTO users (company_id, id, email, display_name, native_language,
         learning_language, role, team, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'active')
       ON CONFLICT (id) DO UPDATE SET email = excluded.email,
         display_name = excluded.display_name, native_language = excluded.native_language,
         learning_language = excluded.learning_language, role = excluded.role,
         team = excluded.team, status = 'active'`,
      [
        company,
        devId(member.key),
        email,
        member.display_name,
        nativeLanguage,
        member.learning_language,
        member.role,
        member.team,
      ],
    );
  }
  await client.query("DELETE FROM insight_weeks WHERE company_id = $1", [company]);
  await client.query("COMMIT");
}

async function seedGlossaryAndMeetings(
  client: pg.Client,
  company: string,
  meetings: readonly MeetingWindow[],
): Promise<void> {
  await client.query("BEGIN");
  await client.query("SET LOCAL ROLE ignis_app");
  await client.query("SELECT set_config('app.company_id', $1, true)", [company]);
  await client.query("SELECT set_config('app.user_id', $1, true)", [devId("usr_ana")]);

  for (const term of DEMO_TERMS) {
    const termId = devId(`term_demo_${term.surface.toLowerCase()}`);
    const senseId = devId(`sense_demo_${term.surface.toLowerCase()}`);
    await client.query(
      `INSERT INTO terms (company_id, id, surface, normalized, language, kind, source, status)
       VALUES ($1, $2, $3, $4, $5, $6, 'admin', 'approved')
       ON CONFLICT DO NOTHING`,
      [company, termId, term.surface, words(term.surface).join(" "), term.language, term.kind],
    );
    await client.query(
      `INSERT INTO term_senses (company_id, id, term_id, meaning, meaning_language, plain, source)
       SELECT $1, $2, t.id, $3, 'en', $4, 'admin'
         FROM terms t WHERE t.company_id = $1 AND t.id = $5
          AND NOT EXISTS (SELECT 1 FROM term_senses s WHERE s.company_id = $1 AND s.id = $2)`,
      [company, senseId, term.meaning, term.plain, termId],
    );
    await client.query(
      `INSERT INTO term_usage (company_id, term_id, uses)
       SELECT $1, t.id, $2 FROM terms t WHERE t.company_id = $1 AND t.id = $3
       ON CONFLICT (company_id, term_id) DO NOTHING`,
      [company, term.uses, termId],
    );
  }

  for (const m of meetings) {
    await client.query(
      `INSERT INTO meetings (company_id, id, calendar_event_id, profile, language_pair,
         started_at, ended_at)
       VALUES ($1, $2, $3, 'team', $4, $5, $6)
       ON CONFLICT DO NOTHING`,
      [
        company,
        devId(`mtg_demo_${m.key}`),
        `cal-demo-${m.key}`,
        m.languagePair,
        m.startedAt.toISOString(),
        m.endedAt.toISOString(),
      ],
    );
  }
  await client.query("COMMIT");
}

async function seedMemberSession(
  client: pg.Client,
  company: string,
  member: DemoMember,
  memberIdx: number,
  memberPool: readonly DemoExpression[],
  window: MeetingWindow,
): Promise<void> {
  const userId = devId(member.key);
  const meetingId = devId(`mtg_demo_${window.key}`);
  const sessionId = devId(`ses_demo_${member.key}_${window.key}`);
  const uttId = devId(`utt_demo_${member.key}_${window.key}`);
  const endedIso = window.endedAt.toISOString();
  const expiresIso = new Date(window.endedAt.getTime() + 60 * DAY_MS).toISOString();
  const month = `${window.startedAt.toISOString().slice(0, 7)}-01`;
  const exprIdx = (memberIdx % 2) * 4 + (window.slot % 4);
  const expr = memberPool[exprIdx] as DemoExpression;
  const term = DEMO_TERMS[exprIdx] as DemoTerm;

  await client.query(
    `INSERT INTO sessions (company_id, id, meeting_id, user_id, mode, started_at,
       ended_at, stop_reason)
     VALUES ($1, $2, $3, $4, 'meeting', $5, $6, 'ended')
     ON CONFLICT DO NOTHING`,
    [company, sessionId, meetingId, userId, window.startedAt.toISOString(), endedIso],
  );
  await client.query(
    `INSERT INTO listener_help_usage (company_id, user_id, month, meeting_id, seconds)
     VALUES ($1, $2, $3::date, $4, $5)
     ON CONFLICT (company_id, user_id, month, meeting_id) DO NOTHING`,
    [company, userId, month, meetingId, 1800 + ((memberIdx * 120 + window.slot * 300) % 2400)],
  );
  await client.query(
    `INSERT INTO utterances (company_id, id, session_id, meeting_id, user_id, mode,
       speaker_label, text, language, started_at, ended_at, asr_confidence, expires_at)
     VALUES ($1, $2, $3, $4, $5, 'meeting', 'You', $6, $7, $8, $9, 0.94, $10)
     ON CONFLICT DO NOTHING`,
    [
      company,
      uttId,
      sessionId,
      meetingId,
      userId,
      expr.heard,
      member.learning_language,
      new Date(window.startedAt.getTime() + 5 * MIN_MS).toISOString(),
      endedIso,
      expiresIso,
    ],
  );
  await client.query(
    `INSERT INTO interventions (company_id, id, session_id, segment_id, kind, signal,
       target_user_id, expression, meaning, plain, language, tier, latency_ms, shown,
       created_at, expires_at)
     VALUES ($1, $2, $3, $4, 'word_hint', $5, $6, $7, $8, NULL, $9, 1, $10, true, $11, $12)
     ON CONFLICT DO NOTHING`,
    [
      company,
      devId(`int_hint_${member.key}_${window.key}`),
      sessionId,
      uttId,
      expr.signal,
      userId,
      expr.expression,
      expr.meaning,
      member.learning_language,
      440 + ((memberIdx * 23 + window.slot * 41) % 380),
      endedIso,
      expiresIso,
    ],
  );
  await client.query(
    `INSERT INTO interventions (company_id, id, session_id, segment_id, kind, signal,
       target_user_id, expression, meaning, plain, language, tier, latency_ms, shown,
       created_at, expires_at)
     VALUES ($1, $2, $3, $4, 'listener_explain', 'term', $5, $6, $7, $8, $9, 1, $10, true,
       $11, $12)
     ON CONFLICT DO NOTHING`,
    [
      company,
      devId(`int_term_${member.key}_${window.key}`),
      sessionId,
      uttId,
      userId,
      term.surface,
      term.meaning,
      term.plain,
      term.language,
      390 + ((memberIdx * 19 + window.slot * 37) % 320),
      endedIso,
      expiresIso,
    ],
  );
  await client.query(
    `INSERT INTO word_moments (company_id, id, user_id, session_id, segment_id,
       expression, expression_key, meaning, language, signal, heard, at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
     ON CONFLICT (company_id, user_id, language, expression_key, segment_id) DO NOTHING`,
    [
      company,
      devId(`wm_demo_${member.key}_${window.key}`),
      userId,
      sessionId,
      uttId,
      expr.expression,
      expressionKey(expr.expression),
      expr.meaning,
      member.learning_language,
      expr.signal,
      expr.heard,
      endedIso,
    ],
  );
  const reportBody = buildDemoReportBody(member, window.weekOffset, window.slot, uttId, memberIdx);
  await client.query(
    `INSERT INTO conversation_reports (company_id, id, user_id, session_id, body, created_at)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (company_id, user_id, session_id) DO NOTHING`,
    [
      company,
      devId(`rep_demo_${member.key}_${window.key}`),
      userId,
      sessionId,
      JSON.stringify(reportBody),
      new Date(window.endedAt.getTime() + MIN_MS).toISOString(),
    ],
  );
}

async function seedMemberPracticeAndCards(
  client: pg.Client,
  company: string,
  member: DemoMember,
  memberIdx: number,
  memberPool: readonly DemoExpression[],
  now: Date,
): Promise<void> {
  const userId = devId(member.key);
  if (memberIdx < 8) {
    const practiceAt = new Date(
      Math.max(utcMondayMs(now.getTime()) + MIN_MS, now.getTime() - (memberIdx + 2) * HOUR_MS),
    );
    const practiceEnded = new Date(
      Math.min(practiceAt.getTime() + 5 * MIN_MS, now.getTime() - 15_000),
    );
    const pSession = devId(`ses_demo_prac_${member.key}`);
    await client.query(
      `INSERT INTO sessions (company_id, id, meeting_id, user_id, mode, started_at,
         ended_at, stop_reason)
       VALUES ($1, $2, NULL, $3, 'practice', $4, $5, 'ended')
       ON CONFLICT DO NOTHING`,
      [company, pSession, userId, practiceAt.toISOString(), practiceEnded.toISOString()],
    );
    await client.query(
      `INSERT INTO practice_scenes (company_id, id, user_id, session_id, language,
         person_name, person_role, topic_id, targets, created_at, expires_at)
       VALUES ($1, $2, $3, $4, $5, 'Jordan', 'Engineering Lead', 'sprint-review', $6, $7, $8)
       ON CONFLICT (company_id, user_id, session_id) DO NOTHING`,
      [
        company,
        devId(`scene_demo_${member.key}`),
        userId,
        pSession,
        member.learning_language,
        JSON.stringify([memberPool[4]?.expression ?? "trade-off"]),
        practiceEnded.toISOString(),
        new Date(practiceEnded.getTime() + 25 * DAY_MS).toISOString(),
      ],
    );
  }

  for (const card of buildLearningCards(member, now, memberIdx)) {
    const lastAt = card.history[card.history.length - 1]?.at ?? now.toISOString();
    await client.query(
      `INSERT INTO learning_events (company_id, id, user_id, expression, expression_key,
         language, meaning, first_signal, learning_state, state_history, last_moment_at,
         created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $11)
       ON CONFLICT (company_id, user_id, language, expression_key) DO NOTHING`,
      [
        company,
        devId(`le_demo_${member.key}_${expressionKey(card.expression.expression)}`),
        userId,
        card.expression.expression,
        expressionKey(card.expression.expression),
        member.learning_language,
        card.expression.meaning,
        card.expression.signal,
        card.state,
        JSON.stringify(card.history),
        lastAt,
        card.history[0]?.at ?? lastAt,
      ],
    );
  }
}

/**
 * Populates `cmp_dev` with 18 active seats and realistic historical/current usage across
 * meetings, reports, word moments, interventions, glossary terms, and weekly company insights.
 */
export async function seedDemoData(
  databaseUrl: string,
  region = DEV_REGION,
  options: DevSeedOptions & { now?: Date } = {},
): Promise<void> {
  const company = devId("cmp_dev");
  const adminEmail = options.adminEmail?.trim().toLowerCase() || "demo_ana@ycombinator.com";
  const adminNative: Language = options.adminNativeLanguage ?? "es-419";
  const adminDomain = adminEmail.split("@")[1];
  const domains = [
    ...new Set(["dev.invalid", "ycombinator.com", ...(adminDomain ? [adminDomain] : [])]),
  ];
  const now = options.now ?? new Date();
  const meetings = buildMeetingWindows(now);

  const client = new pg.Client({ connectionString: databaseUrl, connectionTimeoutMillis: 5000 });
  await client.connect();
  try {
    await upsertCompanyAndMembers(client, company, region, domains, adminEmail, adminNative);
    await seedGlossaryAndMeetings(client, company, meetings);

    for (let memberIdx = 0; memberIdx < DEMO_MEMBERS.length; memberIdx++) {
      const member = DEMO_MEMBERS[memberIdx] as DemoMember;
      const userId = devId(member.key);
      const memberPool = expressionsFor(member.learning_language);
      await client.query("BEGIN");
      await client.query("SET LOCAL ROLE ignis_app");
      await client.query("SELECT set_config('app.company_id', $1, true)", [company]);
      await client.query("SELECT set_config('app.user_id', $1, true)", [userId]);

      const activeMeetings = meetings.filter(
        (m) => m.weekOffset === 0 || m.weekOffset <= member.joined_weeks_ago,
      );
      for (const m of activeMeetings) {
        await seedMemberSession(client, company, member, memberIdx, memberPool, m);
      }
      await seedMemberPracticeAndCards(client, company, member, memberIdx, memberPool, now);
      await client.query("COMMIT");
    }

    await client.query("BEGIN");
    await client.query("SET LOCAL ROLE ignis_app");
    await client.query("SELECT set_config('app.company_id', $1, true)", [company]);
    await client.query("SELECT set_config('app.user_id', $1, true)", [devId("usr_ana")]);
    await client.query("SELECT ignis_freeze_insights($1)", [company]);
    await client.query("COMMIT");
  } finally {
    await client.end();
  }
}
