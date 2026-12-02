import { describe, expect, it } from "bun:test";
import pg from "pg";
import { createLog } from "../src/log.ts";
import { newUuid, openStorage, type Storage } from "../src/storage/index.ts";
import { migrate } from "../src/storage/migrate.ts";
import { recoverOrphanedSessions } from "../src/workers/recovery.ts";
import { slowPath } from "../src/workers/slowpath.ts";
import { eventually } from "./helpers.ts";
import { ADIAR, reportModel, USED, WRONG } from "./recovery-helpers.ts";

const adminUrl = process.env.DATABASE_URL;
const pgEnabled = Boolean(adminUrl) || process.env.CI === "true";

describe.skipIf(!pgEnabled)("orphan recovery against Postgres (0033)", () => {
  const suffix = newUuid().replaceAll("-", "").slice(-12);
  const database = `ignis_rec_${suffix}`;
  const login = `ignis_rec_app_${suffix}`;
  const PASSWORD = "ignis_test_only";

  const urlFor = (db: string, user?: string): string => {
    const url = new URL(adminUrl as string);
    url.pathname = `/${db}`;
    if (user) {
      url.username = user;
      url.password = PASSWORD;
    }
    return url.toString();
  };

  const query = async (url: string, sql: string, values: unknown[] = []) => {
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    try {
      return await client.query(sql, values);
    } finally {
      await client.end();
    }
  };

  it("recovers orphaned Postgres sessions via RLS-safe SECURITY DEFINER discovery and prevents duplicate reports", async () => {
    await query(adminUrl as string, `CREATE DATABASE ${database}`);
    let storage: Storage | undefined;
    try {
      await migrate(urlFor(database));
      await query(
        urlFor(database),
        `CREATE ROLE ${login} LOGIN PASSWORD '${PASSWORD}' IN ROLE ignis_app`,
      );
      const companyId = newUuid();
      const userId = newUuid();
      const meetingId = newUuid();
      const sessionId = newUuid();
      const activeSessionId = newUuid();
      const practiceSessionId = newUuid();
      const deviceSessionId = newUuid();
      const deviceId = newUuid();
      const nowMs = Date.now();
      const staleAt = new Date(nowMs - 200 * 60_000);

      await query(
        urlFor(database),
        "INSERT INTO companies (id, name, plan, region) VALUES ($1, 'Recovery Co', 'team', 'sa-east-1')",
        [companyId],
      );
      await query(
        urlFor(database),
        `INSERT INTO users (company_id, id, email, display_name, native_language, learning_language, role)
         VALUES ($1, $2, 'rec@recovery.test', 'Rec', 'pt-BR', 'en', 'member')`,
        [companyId, userId],
      );
      await query(
        urlFor(database),
        `INSERT INTO devices (company_id, id, kind, name) VALUES ($1, $2, 'room', 'Room 1')`,
        [companyId, deviceId],
      );
      await query(
        urlFor(database),
        `INSERT INTO meetings (company_id, id, profile, language_pair, started_at)
         VALUES ($1, $2, 'team', 'en__pt-BR', $3)`,
        [companyId, meetingId, staleAt],
      );
      await query(
        urlFor(database),
        `INSERT INTO sessions (company_id, id, meeting_id, user_id, mode, started_at)
         VALUES
           ($1, $2, $3, $4, 'meeting', $5),
           ($1, $6, NULL, $4, 'meeting', $7),
           ($1, $8, NULL, $4, 'practice', $5)`,
        [
          companyId,
          sessionId,
          meetingId,
          userId,
          staleAt,
          activeSessionId,
          new Date(nowMs - 5 * 60_000),
          practiceSessionId,
        ],
      );
      await query(
        urlFor(database),
        `INSERT INTO sessions (company_id, id, meeting_id, device_id, user_id, mode, started_at)
         VALUES ($1, $2, $3, $4, NULL, 'meeting', $5)`,
        [companyId, deviceSessionId, meetingId, deviceId, staleAt],
      );

      storage = openStorage({ databaseUrl: urlFor(database, login), retentionDays: 30 });
      const scope = { company_id: companyId, user_id: userId };
      const repo = storage.forUser(scope);

      const seg1 = newUuid();
      const seg2 = newUuid();
      const seg3 = newUuid();
      for (const [id, text, offset] of [
        [seg1, ADIAR, 1000],
        [seg2, USED, 3000],
        [seg3, WRONG, 5000],
      ] as const) {
        await repo.saveSentence(sessionId, {
          segment_id: id,
          source: "mic",
          user_id: userId,
          text,
          language: "en",
          started_at: staleAt.getTime() + offset,
          ended_at: staleAt.getTime() + offset + 1000,
          asr_confidence: 0.95,
          meeting_id: meetingId,
          mode: "meeting",
        });
      }
      await repo.saveIntervention({
        intervention_id: newUuid(),
        session_id: sessionId,
        segment_id: seg1,
        kind: "word_hint",
        signal: "code_switch",
        target_user_id: userId,
        expression: "postpone",
        meaning: "adiar",
        plain: null,
        tier: 1,
        latency_ms: 30,
        shown: true,
        dropped_reason: null,
        created_at: new Date(staleAt.getTime() + 2100).toISOString(),
        card: {
          intervention_id: newUuid(),
          kind: "word_hint",
          signal: "code_switch",
          targets: [userId],
          expression: "postpone",
          meaning: "adiar",
          language: "en",
          plain: null,
          meaning_source: null,
          example: null,
          said: null,
          candidates: [],
          tier: 1,
          expires_at: new Date(staleAt.getTime() + 10_000).toISOString(),
        },
      });

      const model = reportModel();
      const log = createLog(() => {});
      const handle = slowPath({ storage, model, log });

      const summary = await recoverOrphanedSessions({
        storage,
        log,
        now: () => nowMs,
        triggerStopped: (job) => handle(job, async () => {}),
      });

      expect(summary).toEqual({ scanned: 1, recovered: 1, skipped: 0, failed: 0 });
      expect(model.calls).toHaveLength(1);

      const sessionRow = await query(
        urlFor(database),
        "SELECT stop_reason, ended_at FROM sessions WHERE id = $1",
        [sessionId],
      );
      expect(sessionRow.rows[0]?.stop_reason).toBe("recovered");
      expect(sessionRow.rows[0]?.ended_at).not.toBeNull();

      // Meeting remains open because the device session still has ended_at IS NULL.
      const meetingRow = await query(
        urlFor(database),
        "SELECT ended_at FROM meetings WHERE id = $1",
        [meetingId],
      );
      expect(meetingRow.rows[0]?.ended_at).toBeNull();

      const reports = await repo.reports();
      expect(reports).toHaveLength(1);
      const cards = await repo.cards();
      expect(Object.fromEntries(cards.map((c) => [c.expression, c.learning_state]))).toEqual({
        postpone: "ASSISTED",
      });

      // Second sweep finds nothing to recover.
      const second = await recoverOrphanedSessions({
        storage,
        log,
        now: () => nowMs + 60_000,
        triggerStopped: (job) => handle(job, async () => {}),
      });
      expect(second).toEqual({ scanned: 0, recovered: 0, skipped: 0, failed: 0 });
      expect(model.calls).toHaveLength(1);

      await eventually(async () => expect(reports).toHaveLength(1));
    } finally {
      await storage?.close();
      await query(adminUrl as string, `DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
      await query(adminUrl as string, `DROP ROLE IF EXISTS ${login}`);
    }
  });
});
