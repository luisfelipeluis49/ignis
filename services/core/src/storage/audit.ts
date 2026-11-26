// The audit log (F16, D-075): written inside the transaction of the action it records, read by
// admins only. `details` holds ids, enum values and numbers: the database refuses anything else.
import type { AuditAction, AuditEvent, AuditPage } from "@ignis/contracts";
import { type Db, type Scope, StorageError, type Tx, uuid } from "./db.ts";

export interface AuditEntry {
  action: AuditAction;
  target: { type: string; id: string };
  details?: Record<string, string>;
  /** The system did it on an admin's behalf, not the admin. */
  automatic?: boolean;
}

/** In the scope of the transaction: the database takes the company and the person from it. */
export async function audit(tx: Tx, entry: AuditEntry): Promise<void> {
  await tx.query("SELECT ignis_audit($1, $2, $3, $4, $5)", [
    entry.action,
    entry.target.type,
    entry.target.id,
    JSON.stringify(entry.details ?? {}),
    entry.automatic ?? false,
  ]);
}

export interface AuditFilter {
  /** `next_cursor` of the page before. */
  cursor?: string | null;
  action?: AuditAction | null;
  /** From this time on, and before `to`. */
  from?: Date | null;
  to?: Date | null;
  limit?: number;
}

export interface AuditRepository {
  /** Admin ("forbidden"). Newest first. */
  page(filter?: AuditFilter): Promise<AuditPage>;
}

const PAGE = 50;
export const MAX_AUDIT_PAGE = 500;

interface Row {
  id: string;
  at: Date;
  actor_kind: AuditEvent["actor"]["kind"];
  actor_user_id: string | null;
  display_name: string | null;
  action: AuditAction;
  target_type: string;
  target_id: string;
  details: Record<string, string>;
}

export function auditRepository(db: Db, scope: Scope): AuditRepository {
  const company = uuid(scope.company_id, "company_id");
  const user = uuid(scope.user_id, "user_id");
  return {
    page: (filter = {}) =>
      db.scoped({ company_id: company, user_id: user }, async (tx) => {
        const admin = await tx.query("SELECT ignis_is_admin() AS admin");
        if (admin.rows[0]?.admin !== true) throw new StorageError("forbidden", "admins only");
        const limit = Math.max(1, Math.min(filter.limit ?? PAGE, MAX_AUDIT_PAGE));
        const cursor = filter.cursor ? uuid(filter.cursor, "cursor") : null;
        const found = await tx.query<Row>(
          `SELECT a.id, a.at, a.actor_kind, a.actor_user_id, u.display_name, a.action,
                  a.target_type, a.target_id, a.details
             FROM audit_events a
             LEFT JOIN users u ON u.company_id = a.company_id AND u.id = a.actor_user_id
            WHERE ($1::uuid IS NULL
                     OR (a.at, a.id) < (SELECT c.at, c.id FROM audit_events c WHERE c.id = $1))
              AND ($2::text IS NULL OR a.action = $2)
              AND ($3::timestamptz IS NULL OR a.at >= $3)
              AND ($4::timestamptz IS NULL OR a.at < $4)
            ORDER BY a.at DESC, a.id DESC LIMIT $5`,
          [cursor, filter.action ?? null, filter.from ?? null, filter.to ?? null, limit + 1],
        );
        const items: AuditEvent[] = found.rows.slice(0, limit).map((row) => ({
          audit_event_id: row.id,
          at: row.at.toISOString(),
          actor: {
            kind: row.actor_kind,
            user_id: row.actor_user_id,
            display_name: row.display_name,
          },
          action: row.action,
          target: { type: row.target_type, id: row.target_id },
          details: row.details,
        }));
        const last = found.rows.length > limit ? items.at(-1) : undefined;
        return { items, next_cursor: last?.audit_event_id ?? null };
      }),
  };
}
