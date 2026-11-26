// Postgres storage (AGENTS.md 8.4, 9.1, 11). The backend connects as a member of ignis_app; the
// migrations (migrate.ts) are run separately by the database's owner.
import { openDb, type Scope, StorageError } from "./db.ts";
import { type Repository, repository } from "./repository.ts";

export { isUuid, newUuid, type Scope, StorageError } from "./db.ts";
export type {
  ReportSummary,
  Repository,
  SceneSummary,
  SentenceToStore,
  StoredReport,
  StoredSentence,
  WordMoment,
} from "./repository.ts";

/** IGNIS_UTTERANCE_RETENTION_DAYS: 30 by default; a company may set 0 to 90 (8.4). */
export function loadRetentionDays(env: Record<string, string | undefined>): number {
  return retention(Number(env.IGNIS_UTTERANCE_RETENTION_DAYS || 30));
}

function retention(days: number): number {
  if (!Number.isInteger(days) || days < 0 || days > 90)
    throw new StorageError(
      "invalid_retention",
      "IGNIS_UTTERANCE_RETENTION_DAYS must be a whole number from 0 to 90",
    );
  return days;
}

export interface Storage {
  /** `scope` comes from the verified token. Throws when its ids are not UUIDs. */
  forUser(scope: Scope): Repository;
  /**
   * Deletes expired sentences and interventions (the same retention), reports (12 months) and
   * practice scenes (30 days), of every company. Returns counts only, none of scenes. A worker
   * calls it on a timer.
   */
  purgeExpired(): Promise<{ utterances: number; reports: number; interventions: number }>;
  close(): Promise<void>;
}

export function openStorage(options: {
  databaseUrl: string;
  /** Days a person's own sentences are kept; 0 stores none. */
  retentionDays: number;
  max?: number;
  /** An idle connection failed. The code only. */
  onError?: (code: string) => void;
}): Storage {
  const days = retention(options.retentionDays);
  const db = openDb(options);
  return {
    forUser: (scope) => repository(db, scope, days),
    async purgeExpired() {
      const found = await db.unscoped((tx) => tx.query("SELECT * FROM ignis_purge_expired()"));
      const row = found.rows[0];
      return {
        utterances: Number(row.utterances),
        reports: Number(row.reports),
        interventions: Number(row.interventions),
      };
    },
    close: () => db.close(),
  };
}
