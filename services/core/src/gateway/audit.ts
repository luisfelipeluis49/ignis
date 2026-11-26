// The audit log for admins (F16): a page at a time, or as CSV for Enterprise companies. Nothing
// of it is logged.
import { AUDIT_ACTIONS, type AuditAction, type AuditEvent } from "@ignis/contracts";
import { isUuid } from "../ids.ts";
import type { AuditFilter, Storage } from "../storage/index.ts";
import type { Caller } from "./auth.ts";
import { adminOnly, type Reply } from "./company.ts";

const RFC3339 = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)$/;
const EXPORT_PAGE = 500;
const COLUMNS = [
  "audit_event_id",
  "at",
  "actor_kind",
  "actor_user_id",
  "actor_display_name",
  "action",
  "target_type",
  "target_id",
  "details",
];

/**
 * One CSV cell, quoted. A cell a spreadsheet would run as a formula starts with an apostrophe,
 * and no cell holds a line break: a member chooses their own display name.
 */
export function csvCell(value: string): string {
  const formula = /^[\t\r\n]|^\s*[=+\-@\uFF1D\uFF0B\uFF0D\uFF20]/.test(value);
  // biome-ignore lint/suspicious/noControlCharactersInRegex: they are what is removed
  const flat = value.replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, " ");
  return `"${formula ? "'" : ""}${flat.replaceAll('"', '""')}"`;
}

const csvRow = (cells: string[]) => `${cells.map(csvCell).join(",")}\r\n`;

const row = (event: AuditEvent) =>
  csvRow([
    event.audit_event_id,
    event.at,
    event.actor.kind,
    event.actor.user_id ?? "",
    event.actor.display_name ?? "",
    event.action,
    event.target.type,
    event.target.id,
    JSON.stringify(event.details),
  ]);

/** Null when `from` or `to` is not a time. */
function range(query: URLSearchParams): Pick<AuditFilter, "from" | "to"> | null {
  const found: Pick<AuditFilter, "from" | "to"> = {};
  for (const name of ["from", "to"] as const) {
    const value = query.get(name);
    if (value === null) continue;
    const at = new Date(value);
    if (!RFC3339.test(value) || Number.isNaN(at.getTime())) return null;
    found[name] = at;
  }
  return found;
}

export function auditRoutes(storage: Storage) {
  const of = ({ identity }: Caller) => storage.forAudit(identity);

  return {
    list: (caller: Caller, query: URLSearchParams) =>
      adminOnly(caller, async () => {
        const times = range(query);
        const action = query.get("action");
        const cursor = query.get("cursor");
        if (!times || (cursor !== null && !isUuid(cursor))) return { status: 400 };
        if (action !== null && !AUDIT_ACTIONS.includes(action as AuditAction))
          return { status: 400 };
        const filter = { ...times, cursor, action: action as AuditAction | null };
        return { body: await of(caller).page(filter) };
      }),

    /** `body` is the CSV. */
    export: (caller: Caller, query: URLSearchParams): Promise<Reply> =>
      adminOnly(caller, async () => {
        if ((await storage.forCompany(caller.identity).company()).plan !== "enterprise") {
          const message = "exporting the audit log needs the Enterprise plan";
          return { status: 403, code: "enterprise_only", message };
        }
        const times = range(query);
        if (!times) return { status: 400 };
        let csv = csvRow(COLUMNS);
        let cursor: string | null = null;
        do {
          const found = await of(caller).page({ ...times, cursor, limit: EXPORT_PAGE });
          csv += found.items.map(row).join("");
          cursor = found.next_cursor;
        } while (cursor);
        return { body: csv };
      }),
  };
}
