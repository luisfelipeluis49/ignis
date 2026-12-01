// Cross-company session recovery lookup (Issue #25), through the functions of 0033 only.
// Returns ids and start timestamps only, never user text.
import { type Db, type Scope, uuid } from "./db.ts";

export interface OrphanedSession {
  company_id: string;
  user_id: string;
  session_id: string;
  meeting_id: string | null;
  started_at: Date;
}

export interface RecoveryRepository {
  /** Open meeting sessions whose start time is at or before `staleBefore`. Ids and start time only. */
  orphanedSessions(staleBefore: Date): Promise<OrphanedSession[]>;
  /** Marks a meeting ended when no open sessions remain in it. */
  closeOrphanedMeeting(scope: Scope, meetingId: string): Promise<void>;
}

export function recoveryRepository(db: Db): RecoveryRepository {
  return {
    orphanedSessions: (staleBefore) =>
      db.unscoped(async (tx) => {
        const found = await tx.query<OrphanedSession>(
          "SELECT company_id, user_id, session_id, meeting_id, started_at FROM ignis_orphaned_sessions($1)",
          [staleBefore],
        );
        return found.rows;
      }),

    closeOrphanedMeeting: (scope, meetingId) =>
      db.scoped(scope, async (tx) => {
        await tx.query("SELECT ignis_close_orphaned_meeting($1)", [uuid(meetingId, "meeting_id")]);
      }),
  };
}
