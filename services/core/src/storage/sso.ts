// SSO and SCIM storage (D-029, D-077). Before there is a person (sign-in and the webhook) it goes
// through narrow SECURITY DEFINER functions; admins read and change their own company's under
// row-level security. Never log an address.
import type { CompanySso, Role, SsoStatus } from "@ignis/contracts";
import { sha256 } from "../codes.ts";
import type { ConnectionChange, DirectoryUserChange } from "../integrations/identity.ts";
import { audit } from "./audit.ts";
import { type Db, newUuid, type Scope, StorageError, type Tx, uuid } from "./db.ts";

export interface DirectoryOutcome {
  outcome: string;
  company_id: string | null;
  /** The person the event concerns, when there is one. */
  user_id: string | null;
}

export interface SsoSignInRepository {
  /** By the address's domain alone: says nothing about who has an account. */
  required(email: string, region: string): Promise<boolean>;
  /**
   * The organization to sign in at, by the domain alone. Null when SSO is not set up, as for
   * another region's domain (D-099), which also requires nothing.
   */
  organizationFor(email: string, region: string): Promise<string | null>;
  /** Keeps the hashes of a started sign-in for ten minutes (D-081). */
  beginFlow(organization_id: string, state: string, secret: string): Promise<void>;
  /** The organization of that sign-in, once. Null: unknown, used, expired or another secret. */
  takeFlow(state: string, secret: string): Promise<string | null>;
  /** The active member or admin of that organization's own company and domains, or null. */
  person(
    organization_id: string,
    email: string,
  ): Promise<{ company_id: string; user_id: string; role: Role } | null>;
  /** From the signature-checked webhook only, like the next. */
  connectionChanged(change: ConnectionChange): Promise<string>;
  directoryUserChanged(change: DirectoryUserChange): Promise<DirectoryOutcome>;
}

export function ssoSignInRepository(db: Db): SsoSignInRepository {
  const one = async (sql: string, values: unknown[]) =>
    (await db.unscoped((tx) => tx.query(sql, values))).rows[0];
  return {
    async required(email, region) {
      const sql = "SELECT ignis_sso_enforced($1) AND ignis_domain_in_region($1, $2) AS enforced";
      const row = await one(sql, [email, region]);
      return row?.enforced === true;
    },
    async organizationFor(email, region) {
      const sql = `SELECT CASE WHEN ignis_domain_in_region($1, $2)
                               THEN ignis_sso_organization($1) END AS organization`;
      const row = await one(sql, [email, region]);
      return row?.organization ?? null;
    },
    async beginFlow(organization_id, state, secret) {
      const values = [organization_id, sha256(state), sha256(secret)];
      await one("SELECT ignis_sso_flow_begin($1, $2, $3)", values);
    },
    async takeFlow(state, secret) {
      const values = [sha256(state), sha256(secret)];
      const row = await one("SELECT ignis_sso_flow_take($1, $2) AS organization", values);
      return row?.organization ?? null;
    },
    async person(organization_id, email) {
      const row = await one("SELECT * FROM ignis_sso_person($1, $2)", [organization_id, email]);
      return row ?? null;
    },
    async connectionChanged(c) {
      const row = await one("SELECT * FROM ignis_sso_connection($1, $2, $3, $4, $5, $6)", [
        c.organization_id,
        c.event_id,
        c.connection_id,
        c.active,
        c.deleted,
        c.at,
      ]);
      return row.outcome;
    },
    async directoryUserChanged(c) {
      const row = await one("SELECT * FROM ignis_scim_user($1, $2, $3, $4, $5, $6, $7, $8, $9)", [
        c.organization_id,
        c.event_id,
        c.directory_user_id,
        c.active,
        c.deleted,
        c.email,
        c.display_name,
        c.at,
        newUuid(),
      ]);
      return { outcome: row.outcome, company_id: row.company, user_id: row.person };
    },
  };
}

export interface SsoRepository {
  /** Admin ("forbidden"), like all of these. */
  read(): Promise<CompanySso>;
  /** Writes the audit entry. */
  setRequired(required: boolean): Promise<CompanySso>;
  setOrganization(organization_id: string): Promise<void>;
  /** The audit entry of a set-up link that was given out. */
  recordPortalLink(intent: string): Promise<void>;
}

export function ssoRepository(db: Db, scope: Scope): SsoRepository {
  const company = uuid(scope.company_id, "company_id");
  const user = uuid(scope.user_id, "user_id");

  const asAdmin = <T>(work: (tx: Tx) => Promise<T>) =>
    db.scoped({ company_id: company, user_id: user }, async (tx) => {
      const found = await tx.query("SELECT ignis_is_admin() AS admin");
      if (found.rows[0]?.admin !== true) throw new StorageError("forbidden", "admins only");
      return work(tx);
    });

  async function read(tx: Tx): Promise<CompanySso> {
    const found = await tx.query<{ required: boolean; active: boolean }>(
      `SELECT s.required,
              EXISTS (SELECT 1 FROM sso_connections x
                       WHERE x.company_id = s.company_id AND x.active) AS active
         FROM company_sso s`,
    );
    const row = found.rows[0];
    const domains = await tx.query<{ email_domains: string[] }>(
      "SELECT email_domains FROM companies",
    );
    const status: SsoStatus = !row ? "none" : row.active ? "active" : "pending";
    return {
      status,
      required: row?.required ?? false,
      domains: domains.rows[0]?.email_domains ?? [],
    };
  }

  const record = (tx: Tx, details: Record<string, string>) =>
    audit(tx, { action: "sso.updated", target: { type: "company", id: company }, details });

  return {
    read: () => asAdmin(read),
    setRequired: (required) =>
      asAdmin(async (tx) => {
        await tx.query("UPDATE company_sso SET required = $2 WHERE company_id = $1", [
          company,
          required,
        ]);
        await record(tx, { required: String(required) });
        return read(tx);
      }),
    setOrganization: (organization_id) =>
      asAdmin(async (tx) => {
        await tx.query("SELECT ignis_set_sso_organization($1)", [organization_id]);
      }),
    recordPortalLink: (intent) => asAdmin((tx) => record(tx, { portal: intent })),
  };
}
