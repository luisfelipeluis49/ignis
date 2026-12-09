// The company's side of storage: people, settings, glossary, integrations, meetings and
// listener-help time (AGENTS.md 11.1, 11.2). Every call runs in the scope of one person; row-level
// security enforces who may read and write, and the admin methods also refuse here ("forbidden").
// Nothing of anybody's personal data is here. Emails and terms are never logged.
import type { IntegrationProvider, Term } from "@ignis/contracts";
import { words } from "../intelligence/text.ts";
import { audit } from "./audit.ts";
import { companyDirectory } from "./company-directory.ts";
import { companyScope, monthOf, TERM } from "./company-ops.ts";
import {
  type Account,
  type Colleague,
  type CompanyIntegration,
  type CompanyPlan,
  type CompanyRepository,
  type NewTerm,
  type PageRequest,
  settingsDefaults,
  type TermSource,
} from "./company-types.ts";
import { type Db, newUuid, type Scope, StorageError, type Tx, uuid } from "./db.ts";

export {
  type Account,
  type Colleague,
  type CompanyIntegration,
  type CompanyPlan,
  type CompanyRepository,
  type NewTerm,
  type PageRequest,
  settingsDefaults,
  type TermSource,
};

/** Creates a company-scoped repository bound to `scope` for RLS enforcement. */
export function companyRepository(db: Db, scope: Scope, retentionDays: number): CompanyRepository {
  const ctx = companyScope(db, scope, retentionDays);
  const { company, user, run, asAdmin, page, readTerm, integrations } = ctx;

  return {
    ...companyDirectory(ctx),

    termUses: () =>
      run(async (tx) => {
        const found = await tx.query<{ term_id: string; uses: string }>(
          "SELECT term_id, uses FROM term_usage",
        );
        return new Map(found.rows.map((row) => [row.term_id, Number(row.uses)]));
      }),

    async countTerms(term_ids) {
      const ids = term_ids.map((id) => uuid(id, "term_id"));
      if (!ids.length) return;
      await run((tx) =>
        tx.query(
          `INSERT INTO term_usage (company_id, term_id, uses)
           SELECT $1, t.id, 1 FROM terms t WHERE t.id = ANY ($2)
           ON CONFLICT (company_id, term_id) DO UPDATE SET uses = term_usage.uses + 1`,
          [company, ids],
        ),
      );
    },

    async endMeeting(meeting_id) {
      const meeting = uuid(meeting_id, "meeting_id");
      // Only by somebody with a session in it; the policy on meetings says the same.
      await run((tx) =>
        tx.query(
          `UPDATE meetings SET ended_at = now() WHERE id = $1 AND EXISTS
             (SELECT 1 FROM sessions s WHERE s.meeting_id = $1 AND s.user_id = $2)`,
          [meeting, user],
        ),
      );
    },

    terms: (filter = {}) => asAdmin((tx) => page<Term>(tx, TERM, "t", "terms", "term_id", filter)),

    approvedTerms: () =>
      run(async (tx) => {
        const found = await tx.query<Term>(
          `${TERM} WHERE t.status = 'approved' ORDER BY t.created_at, t.id`,
        );
        return found.rows;
      }),

    addTerm: (t) =>
      asAdmin(async (tx) => {
        const id = newUuid();
        await tx.query(
          `INSERT INTO terms (company_id, id, surface, normalized, language, kind, source, status)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [
            company,
            id,
            t.surface,
            words(t.surface).join(" ") || t.surface.toLowerCase(),
            t.language,
            t.kind,
            t.source,
            t.source === "slack" ? "proposed" : "approved",
          ],
        );
        await tx.query(
          `INSERT INTO term_senses (company_id, id, term_id, meaning, meaning_language, plain,
             source)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [company, newUuid(), id, t.meaning, t.meaning_language, t.plain ?? null, t.source],
        );
        if (t.source === "admin")
          await audit(tx, { action: "term.added", target: { type: "term", id } });
        return (await readTerm(tx, id)) as Term;
      }),

    recordTermImport: ({ source, imported, skipped }) =>
      asAdmin((tx) =>
        audit(tx, {
          action: "term.imported",
          target: { type: "glossary", id: company },
          details: { source, imported: String(imported), skipped: String(skipped) },
          automatic: source === "slack",
        }),
      ),

    async setTermStatus(term_id, status) {
      const id = uuid(term_id, "term_id");
      return asAdmin(async (tx) => {
        const done = await tx.query("UPDATE terms SET status = $2 WHERE id = $1", [id, status]);
        if (done.rowCount)
          await audit(tx, { action: `term.${status}`, target: { type: "term", id } });
        return readTerm(tx, id);
      });
    },

    companyIntegrations: () => asAdmin((tx) => integrations(tx, null)),
    myIntegrations: () => run((tx) => integrations(tx, user)),

    teamCalendars: () =>
      run(async (tx) => {
        const found = await tx.query(
          `SELECT id AS integration_id, provider, external_id FROM ignis_team_calendars()
            ORDER BY provider`,
        );
        return found.rows;
      }),

    startIntegration(owner: "company" | "me", provider: IntegrationProvider) {
      const connect = async (tx: Tx) => {
        if (owner === "company" && provider !== "slack") {
          const found = await tx.query("SELECT plan FROM companies");
          if (found.rows[0]?.plan !== "enterprise")
            throw new StorageError("forbidden", "shared calendars are for Enterprise");
        }
        const found = await tx.query<{ id: string }>(
          `INSERT INTO integration_connections (company_id, id, owner_user_id, provider, status)
           VALUES ($1, $2, $3, $4, 'pending')
           ON CONFLICT (company_id, owner_user_id, provider)
             DO UPDATE SET status = 'pending', updated_at = now()
           RETURNING id`,
          [company, newUuid(), owner === "me" ? user : null, provider],
        );
        return (found.rows[0] as { id: string }).id;
      };
      return owner === "company" ? asAdmin(connect) : run(connect);
    },

    removeIntegration(owner, provider) {
      const remove = async (tx: Tx) => {
        const gone = await tx.query(
          `DELETE FROM integration_connections
            WHERE provider = $1 AND owner_user_id IS NOT DISTINCT FROM $2
           RETURNING id`,
          [provider, owner === "me" ? user : null],
        );
        if (owner === "company" && gone.rows.length)
          await audit(tx, {
            action: "integration.disconnected",
            target: { type: "integration", id: provider },
          });
        return gone.rows.length > 0;
      };
      return owner === "company" ? asAdmin(remove) : run(remove);
    },

    meetingFor: (m) =>
      run(async (tx) => {
        const inserted = await tx.query<{ id: string }>(
          `INSERT INTO meetings (company_id, id, calendar_event_id, profile, language_pair)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (company_id, calendar_event_id) DO NOTHING RETURNING id`,
          [company, newUuid(), m.calendar_event_id, m.profile, m.language_pair],
        );
        if (inserted.rows[0]) return inserted.rows[0].id;
        const found = await tx.query<{ id: string }>(
          "SELECT id FROM meetings WHERE calendar_event_id = $1",
          [m.calendar_event_id],
        );
        return (found.rows[0] as { id: string }).id;
      }),

    async startSession(s) {
      const id = uuid(s.session_id, "session_id");
      const meeting = s.meeting_id ? uuid(s.meeting_id, "meeting_id") : null;
      await run(async (tx) => {
        await tx.query(
          `INSERT INTO sessions (company_id, id, meeting_id, user_id, mode)
           VALUES ($1, $2, $3, $4, $5) ON CONFLICT (id) DO NOTHING`,
          [company, id, meeting, user, s.mode],
        );
        // Somebody is in it again.
        // Only if their session is in it: the insert does nothing for an id already taken.
        if (meeting)
          await tx.query(
            `UPDATE meetings SET ended_at = NULL WHERE id = $1 AND EXISTS
               (SELECT 1 FROM sessions s WHERE s.id = $2 AND s.meeting_id = $1 AND s.user_id = $3)`,
            [meeting, id, user],
          );
      });
    },

    async endSession(session_id, stop_reason) {
      const id = uuid(session_id, "session_id");
      await run((tx) =>
        tx.query(
          `UPDATE sessions SET ended_at = now(), stop_reason = $2
            WHERE id = $1 AND ended_at IS NULL`,
          [id, stop_reason],
        ),
      );
    },

    async addListenerTime({ meeting_id, seconds, sharedBy, at = new Date() }) {
      const meeting = uuid(meeting_id, "meeting_id");
      await run((tx) =>
        tx.query(
          `INSERT INTO listener_help_usage (company_id, user_id, month, meeting_id, seconds)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (company_id, user_id, month, meeting_id)
             DO UPDATE SET seconds = listener_help_usage.seconds + excluded.seconds`,
          [company, user, monthOf(at), meeting, seconds / Math.max(1, sharedBy)],
        ),
      );
    },

    listenerSeconds: (at = new Date()) =>
      run(async (tx) => {
        const found = await tx.query<{ seconds: number }>(
          `SELECT coalesce(sum(seconds), 0)::float8 AS seconds FROM listener_help_usage
            WHERE month = $1`,
          [monthOf(at)],
        );
        return found.rows[0]?.seconds ?? 0;
      }),
  };
}
