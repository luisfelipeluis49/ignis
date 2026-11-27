// Export and deletion jobs (D-073, D-078), through the functions of 0018. An export reads under
// the person's own scope, so row-level security gives their data and nobody else's. Never log
// anything read here.
import type { Job as DataJob, JobKind } from "@ignis/contracts";
import { audit } from "./audit.ts";
import { type Db, newUuid, type Scope, StorageError, type Tx, uuid } from "./db.ts";

/** A job as stored: the link is made when it is asked for, never kept. */
export type StoredJob = Omit<DataJob, "download_url">;

export interface DataJobRepository {
  /** A job over the scope's person's own data; one still waiting is handed back. */
  request(kind: JobKind): Promise<string>;
  /**
   * Admin ("forbidden"): a deletion of that person's data, recorded in the audit log. Null for
   * somebody who is not of the company.
   */
  requestDeletionOf(user_id: string): Promise<string | null>;
  /** A job the scope's person asked for, of the last 7 days. */
  job(job_id: string): Promise<StoredJob | null>;
  finish(job_id: string, outcome: "done" | "failed" | "queued"): Promise<void>;
  /** Everything of the scope's person, as the files of the export (M8-formats). */
  exportFiles(): Promise<Record<string, unknown>>;
  /**
   * Deletes the person's personal data for their running delete job. `queued` are sessions with
   * something still on its way. Returns the sessions whose caches go and the export jobs whose
   * files go.
   */
  erase(job_id: string, queued: string[]): Promise<{ sessions: string[]; exports: string[] }>;
  dropExports(job_ids: string[]): Promise<void>;
  /** Whether the person deleted this session's data: nothing of it is made any more. */
  erased(session_id: string): Promise<boolean>;
}

/** Across companies, for the workers: ids only. */
export interface DataJobQueue {
  claim(): Promise<{ company_id: string; user_id: string; job_id: string; kind: JobKind } | null>;
  staleExports(): Promise<{ company_id: string; job_id: string }[]>;
  /** Export files whose job's row is gone (a closed account): to be deleted. */
  orphanedExports(): Promise<{ company_id: string; job_id: string }[]>;
  /** After the file was deleted; it is asked for again until it is surely gone. */
  orphanDeleted(job_id: string): Promise<void>;
  swept(job_id: string): Promise<void>;
  purge(): Promise<void>;
}

export function dataJobQueue(db: Db): DataJobQueue {
  return {
    claim: () =>
      db.unscoped(async (tx) => {
        const found = await tx.query("SELECT * FROM ignis_claim_data_job()");
        return found.rows[0] ?? null;
      }),
    staleExports: () =>
      db.unscoped(async (tx) => (await tx.query("SELECT * FROM ignis_stale_exports()")).rows),
    orphanedExports: () =>
      db.unscoped(async (tx) => (await tx.query("SELECT * FROM ignis_orphaned_exports()")).rows),
    orphanDeleted: (job_id) =>
      db.unscoped(async (tx) => {
        await tx.query("SELECT ignis_orphan_deleted($1)", [uuid(job_id, "job_id")]);
      }),
    swept: (job_id) =>
      db.unscoped(async (tx) => {
        await tx.query("SELECT ignis_export_swept($1)", [uuid(job_id, "job_id")]);
      }),
    purge: () =>
      db.unscoped(async (tx) => {
        await tx.query("SELECT ignis_purge_data_jobs()");
      }),
  };
}

// One file each. `$1` is the person: some policies also let in what is not theirs (an admin reads
// every account, an attendee every shared line).
const FILES: Record<string, string> = {
  "profile.json": `SELECT id AS user_id, email, display_name, role, team, status,
      native_language, learning_language, working_languages, created_at
    FROM users WHERE id = $1`,
  "words.json": `SELECT id AS learning_event_id, language, expression, meaning, first_signal,
      learning_state, state_history, last_moment_at, created_at, updated_at
    FROM learning_events WHERE user_id = $1 ORDER BY created_at, id`,
  "moments.json": `SELECT session_id, segment_id, expression, meaning, language, signal, heard, at
    FROM word_moments WHERE user_id = $1 ORDER BY at, id`,
  "reports.json": `SELECT id AS report_id, session_id, created_at, body
    FROM conversation_reports WHERE user_id = $1 AND NOT ignis_report_expired(company_id, created_at)
    ORDER BY created_at, id`,
  "my_lines.json": `SELECT id AS segment_id, session_id, meeting_id, mode, text, language,
      started_at, ended_at
    FROM utterances WHERE user_id = $1 AND expires_at > now() ORDER BY ended_at, id`,
  "shared_lines.json": `SELECT segment_id, meeting_id, text, language, at, expires_at
    FROM shared_lines WHERE user_id = $1 AND expires_at > now() ORDER BY at, segment_id`,
  "practice.json": `SELECT session_id, language, person_name, person_role, topic_id, targets,
      created_at
    FROM practice_scenes WHERE user_id = $1 AND expires_at > now() ORDER BY created_at, id`,
  "consents.json": `SELECT kind, text_version, consented_at, withdrawn_at FROM consents
      WHERE user_id = $1
    UNION ALL
    SELECT 'shared_transcript', text_version, consented_at, withdrawn_at FROM transcript_consents
      WHERE user_id = $1
    ORDER BY consented_at`,
  "feedback.json": `SELECT intervention_id, verdict, at FROM feedback WHERE user_id = $1
    ORDER BY at, id`,
};

export function dataJobRepository(db: Db, scope: Scope): DataJobRepository {
  const company = uuid(scope.company_id, "company_id");
  const user = uuid(scope.user_id, "user_id");
  const run = <T>(work: (tx: Tx) => Promise<T>) =>
    db.scoped({ company_id: company, user_id: user }, work);

  async function requested(tx: Tx, subject: string, kind: JobKind): Promise<string | null> {
    try {
      const found = await tx.query<{ id: string | null }>(
        "SELECT ignis_request_data_job($1, $2, $3) AS id",
        [newUuid(), subject, kind],
      );
      return found.rows[0]?.id ?? null;
    } catch (error) {
      if ((error as { code?: string }).code === "42501")
        throw new StorageError("forbidden", "not allowed");
      throw error;
    }
  }

  return {
    request: (kind) => run(async (tx) => (await requested(tx, user, kind)) as string),

    requestDeletionOf(user_id) {
      const subject = uuid(user_id, "user_id");
      return run(async (tx) => {
        const admin = await tx.query("SELECT ignis_is_admin() AS admin");
        if (admin.rows[0]?.admin !== true) throw new StorageError("forbidden", "admins only");
        const id = await requested(tx, subject, "delete");
        if (id)
          await audit(tx, {
            action: "member.data_deleted",
            target: { type: "member", id: subject },
          });
        return id;
      });
    },

    job: (job_id) =>
      run(async (tx) => {
        const found = await tx.query(
          `SELECT id, kind, status, created_at, finished_at, download_expires_at FROM data_jobs
            WHERE id = $1`,
          [uuid(job_id, "job_id")],
        );
        const row = found.rows[0];
        if (!row) return null;
        return {
          job_id: row.id,
          kind: row.kind,
          status: row.status,
          created_at: row.created_at.toISOString(),
          finished_at: row.finished_at?.toISOString() ?? null,
          download_expires_at: row.download_expires_at?.toISOString() ?? null,
        };
      }),

    finish: (job_id, outcome) =>
      run(async (tx) => {
        await tx.query("SELECT ignis_finish_data_job($1, $2)", [uuid(job_id, "job_id"), outcome]);
      }),

    exportFiles: () =>
      run(async (tx) => {
        const files: Record<string, unknown> = {};
        for (const [name, sql] of Object.entries(FILES))
          files[name] = (await tx.query(sql, [user])).rows;
        files["profile.json"] = (files["profile.json"] as unknown[])[0] ?? null;
        const voice = await tx.query("SELECT * FROM ignis_voice_status()");
        files["consents.json"] = {
          consents: files["consents.json"],
          // Dates only: the voiceprint itself is a key of the voice, not the person's to carry.
          voiceprint: voice.rows[0] ?? null,
        };
        return files;
      }),

    erase: (job_id, queued) =>
      run(async (tx) => {
        const found = await tx.query("SELECT ignis_erase_person($1, $2::uuid[]) AS gone", [
          uuid(job_id, "job_id"),
          queued.map((id) => uuid(id, "session_id")),
        ]);
        return found.rows[0].gone;
      }),

    dropExports: (job_ids) =>
      run(async (tx) => {
        await tx.query("SELECT ignis_drop_exports($1::uuid[])", [
          job_ids.map((id) => uuid(id, "job_id")),
        ]);
      }),

    erased: (session_id) =>
      run(async (tx) => {
        const found = await tx.query("SELECT ignis_erased($1) AS erased", [
          uuid(session_id, "session_id"),
        ]);
        return found.rows[0].erased === true;
      }),
  };
}
