// Company account, settings, colleague lookup, and member/guest management queries.
import type { CompanySettings, Member } from "@ignis/contracts";
import { audit } from "./audit.ts";
import { type CompanyScope, MEMBER } from "./company-ops.ts";
import {
  type Colleague,
  type CompanyPlan,
  type CompanyRepository,
  RETENTION_DEFAULTS,
  RETENTION_RANGES,
} from "./company-types.ts";
import { newUuid, StorageError, uuid } from "./db.ts";

type DirectoryMethods = Pick<
  CompanyRepository,
  | "account"
  | "updateAccount"
  | "company"
  | "seatsUsed"
  | "settings"
  | "saveSettings"
  | "colleagues"
  | "colleaguesByEmail"
  | "members"
  | "addMember"
  | "addGuest"
  | "updateMember"
>;

/** Builds the account, settings, colleague, and member/guest methods of `CompanyRepository`. */
export function companyDirectory(ctx: CompanyScope): DirectoryMethods {
  const { company, user, run, asAdmin, page, readAccount, readSettings } = ctx;

  return {
    account: () => run(readAccount),

    updateAccount: (change) =>
      run(async (tx) => {
        await tx.query(
          `UPDATE users SET display_name = coalesce($2, display_name),
             native_language = coalesce($3, native_language),
             learning_language = coalesce($4, learning_language)
           WHERE id = $1`,
          [
            user,
            change.display_name ?? null,
            change.native_language ?? null,
            change.learning_language ?? null,
          ],
        );
        return readAccount(tx);
      }),

    company: () =>
      run(async (tx) => {
        const found = await tx.query("SELECT name, plan, region FROM companies");
        if (!found.rows[0]) throw new StorageError("forbidden", "no such company");
        return found.rows[0];
      }),

    seatsUsed: () =>
      asAdmin(async (tx) => {
        const found = await tx.query<{ used: number }>(
          "SELECT count(*)::int AS used FROM users WHERE status = 'active' AND role <> 'guest'",
        );
        return found.rows[0]?.used ?? 0;
      }),

    settings: () => run(readSettings),

    saveSettings: (s) =>
      asAdmin(async (tx) => {
        const days = s.retention_days;
        if (!Number.isInteger(days) || days < 0 || days > 90)
          throw new StorageError("invalid_retention", "retention_days must be 0 to 90");
        for (const [key, min, max] of RETENTION_RANGES)
          if (!Number.isInteger(s[key]) || s[key] < min || s[key] > max)
            throw new StorageError("invalid_retention", `${key} must be ${min} to ${max}`);
        // Named one by one: nothing else gets into the column.
        const settings: CompanySettings = {
          reports_enabled: s.reports_enabled,
          notice_required: s.notice_required,
          retention_days: days,
          listener_help_enabled: s.listener_help_enabled,
          listener_help_hours_cap: s.listener_help_hours_cap,
          report_retention_months: s.report_retention_months,
          audit_retention_months: s.audit_retention_months,
        };
        const before = await readSettings(tx);
        // Without Enterprise a value may stay as it is or return to the default: a company that
        // left the plan loses nothing by that, and can still save its other settings.
        const chosen = RETENTION_RANGES.some(
          ([key]) => settings[key] !== before[key] && settings[key] !== RETENTION_DEFAULTS[key],
        );
        if (chosen) {
          const found = await tx.query<{ plan: CompanyPlan }>("SELECT plan FROM companies");
          if (found.rows[0]?.plan !== "enterprise")
            throw new StorageError("enterprise_only", "retention needs the Enterprise plan");
        }
        await tx.query("UPDATE companies SET settings = $2 WHERE id = $1", [
          company,
          JSON.stringify(settings),
        ]);
        const changed = Object.entries(settings).filter(
          ([key, value]) => before[key as keyof CompanySettings] !== value,
        );
        await audit(tx, {
          action: "settings.updated",
          target: { type: "company", id: company },
          details: Object.fromEntries(changed.map(([key, value]) => [key, String(value)])),
        });
        return settings;
      }),

    async colleagues(user_ids) {
      const ids = user_ids.map((id) => uuid(id, "user_id"));
      return run(async (tx) => {
        const found = await tx.query<Colleague>(
          "SELECT * FROM ignis_colleagues($1) ORDER BY user_id",
          [ids],
        );
        return found.rows;
      });
    },

    colleaguesByEmail: (emails) =>
      run(async (tx) => {
        const found = await tx.query<Colleague & { email: string }>(
          "SELECT * FROM ignis_colleagues_by_email($1) ORDER BY user_id",
          [emails.map((email) => email.toLowerCase())],
        );
        return found.rows;
      }),

    members: (request = {}) =>
      asAdmin((tx) =>
        page<Member>(tx, `SELECT ${MEMBER} FROM users u`, "u", "users", "user_id", request),
      ),

    async addMember(m, released) {
      let count = 0;
      const member = await asAdmin(async (tx) => {
        // A guest elsewhere does not reserve an address of this company's domains (D-066).
        const gone = await tx.query<{ count: number }>(
          "SELECT ignis_release_guest_here($1) AS count",
          [m.email],
        );
        count = gone.rows[0]?.count ?? 0;
        const found = await tx.query<Member>(
          `INSERT INTO users (company_id, id, email, display_name, role, native_language,
             learning_language, team)
           VALUES ($1, $2, lower($3), $4, $5, $6, $7, $8) RETURNING ${MEMBER}`,
          [
            company,
            newUuid(),
            m.email.trim(),
            m.display_name,
            m.role,
            m.native_language,
            m.learning_language,
            m.team ?? null,
          ],
        );
        const made = found.rows[0] as Member;
        await audit(tx, {
          action: "member.added",
          target: { type: "member", id: made.user_id },
          details: { role: made.role },
        });
        return made;
      });
      if (count) released?.(count);
      return member;
    },

    addGuest: (guest) =>
      run(async (tx) => {
        const user_id = newUuid();
        await tx.query("SELECT ignis_add_guest($1, $2, $3, $4, $5)", [
          user_id,
          guest.email.trim(),
          guest.display_name.trim(),
          guest.native_language,
          guest.learning_language,
        ]);
        await audit(tx, { action: "guest.added", target: { type: "member", id: user_id } });
        return { user_id };
      }),

    async updateMember(user_id, change) {
      const id = uuid(user_id, "user_id");
      return asAdmin(async (tx) => {
        const before = await tx.query<{ status: Member["status"] }>(
          "SELECT status FROM users WHERE id = $1 FOR UPDATE",
          [id],
        );
        if (!before.rows[0]) return null;
        // Before the change: an admin who steps down is still one here. A refused change takes
        // the entry back with it.
        const deactivated =
          change.status === "deactivated" && before.rows[0].status !== "deactivated";
        await audit(tx, {
          action: deactivated ? "member.deactivated" : "member.updated",
          target: { type: "member", id },
          details: {
            ...(change.role ? { role: change.role } : {}),
            ...(change.status ? { status: change.status } : {}),
          },
        });
        const found = await tx.query<Member>(
          `UPDATE users SET role = coalesce($2, role), status = coalesce($3, status)
            WHERE id = $1 RETURNING ${MEMBER}`,
          [id, change.role ?? null, change.status ?? null],
        );
        return found.rows[0] ?? null;
      });
    },
  };
}
