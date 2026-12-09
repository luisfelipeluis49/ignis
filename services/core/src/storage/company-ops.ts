// Scoped SQL transaction helpers, error mapping, and keyset pagination for company storage.
import type { CompanySettings, Term } from "@ignis/contracts";
import {
  type Account,
  type CompanyIntegration,
  type PageRequest,
  settingsDefaults,
} from "./company-types.ts";
import { type Db, type Scope, StorageError, type Tx, uuid } from "./db.ts";

const PAGE = 50;
const MAX_PAGE = 200;

export const MEMBER = "id AS user_id, email, display_name, role, team, status";
export const ACCOUNT = `id AS user_id, company_id, email, display_name, role, native_language,
  learning_language, team, status`;
// A term with its current meaning for the whole company.
export const TERM = `
  SELECT t.id AS term_id, t.surface, t.language, t.kind, t.status, s.meaning, s.meaning_language,
         s.plain
    FROM terms t
    JOIN LATERAL (
      SELECT meaning, meaning_language, plain FROM term_senses s
       WHERE s.term_id = t.id AND s.team IS NULL AND s.valid_to IS NULL
       ORDER BY s.valid_from DESC, s.id DESC LIMIT 1) s ON true`;

/** What the database refused, as a StorageError that carries no values. */
function refusal(error: unknown): unknown {
  const { code, constraint } = error as { code?: string; constraint?: string };
  if (code === "42501") return new StorageError("forbidden", "not allowed");
  if (constraint === "last_admin")
    return new StorageError("last_admin", "a company keeps one admin");
  if (constraint === "domain_not_allowed")
    return new StorageError("domain_not_allowed", "the email is outside the company's domains");
  if (code === "23505" && constraint === "users_email_key")
    return new StorageError("email_taken", "the email is in use");
  if (code === "23505" && constraint === "terms_surface_key")
    return new StorageError("term_exists", "the term exists");
  return error;
}

export const monthOf = (at: Date): string => `${at.toISOString().slice(0, 7)}-01`;

export interface CompanyScope {
  readonly company: string;
  readonly user: string;
  run<T>(work: (tx: Tx) => Promise<T>): Promise<T>;
  asAdmin<T>(work: (tx: Tx) => Promise<T>): Promise<T>;
  page<T>(
    tx: Tx,
    select: string,
    alias: string,
    table: string,
    id: keyof T & string,
    request: PageRequest & { status?: string | undefined },
  ): Promise<{ items: T[]; next_cursor: string | null }>;
  readAccount(tx: Tx): Promise<Account | null>;
  readSettings(tx: Tx): Promise<CompanySettings>;
  readTerm(tx: Tx, id: string): Promise<Term | null>;
  integrations(tx: Tx, owner: string | null): Promise<CompanyIntegration[]>;
}

/** Creates the RLS-scoped execution context and shared row readers for a company repository. */
export function companyScope(db: Db, scope: Scope, retentionDays: number): CompanyScope {
  const company = uuid(scope.company_id, "company_id");
  const user = uuid(scope.user_id, "user_id");

  async function run<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
    try {
      return await db.scoped({ company_id: company, user_id: user }, work);
    } catch (error) {
      throw refusal(error);
    }
  }

  // Policies make a member's admin reads empty and writes void: say so instead.
  const asAdmin = <T>(work: (tx: Tx) => Promise<T>) =>
    run(async (tx) => {
      const found = await tx.query("SELECT ignis_is_admin() AS admin");
      if (found.rows[0]?.admin !== true) throw new StorageError("forbidden", "admins only");
      return work(tx);
    });

  /** Keyset on (created_at, id) after the row the cursor names. */
  async function page<T>(
    tx: Tx,
    select: string,
    alias: string,
    table: string,
    id: keyof T & string,
    request: PageRequest & { status?: string | undefined },
  ): Promise<{ items: T[]; next_cursor: string | null }> {
    const limit = Math.max(1, Math.min(request.limit ?? PAGE, MAX_PAGE));
    const cursor = request.cursor ? uuid(request.cursor, "cursor") : null;
    const found = await tx.query(
      `${select}
        WHERE ($1::uuid IS NULL OR (${alias}.created_at, ${alias}.id) >
                 (SELECT c.created_at, c.id FROM ${table} c WHERE c.id = $1))
          AND ($3::text IS NULL OR ${alias}.status = $3)
        ORDER BY ${alias}.created_at, ${alias}.id LIMIT $2`,
      [cursor, limit + 1, request.status ?? null],
    );
    const items = found.rows.slice(0, limit) as T[];
    const last = found.rows.length > limit ? items.at(-1) : undefined;
    return { items, next_cursor: last ? String(last[id]) : null };
  }

  async function readAccount(tx: Tx): Promise<Account | null> {
    const found = await tx.query<Account>(`SELECT ${ACCOUNT} FROM users WHERE id = $1`, [user]);
    return found.rows[0] ?? null;
  }

  async function readSettings(tx: Tx): Promise<CompanySettings> {
    const found = await tx.query<{ settings: Partial<CompanySettings> }>(
      "SELECT settings FROM companies",
    );
    return { ...settingsDefaults(retentionDays), ...found.rows[0]?.settings };
  }

  async function readTerm(tx: Tx, id: string): Promise<Term | null> {
    const found = await tx.query<Term>(`${TERM} WHERE t.id = $1`, [id]);
    return found.rows[0] ?? null;
  }

  async function integrations(tx: Tx, owner: string | null): Promise<CompanyIntegration[]> {
    const found = await tx.query<CompanyIntegration>(
      `SELECT id AS integration_id, provider, status, external_id FROM integration_connections
        WHERE owner_user_id IS NOT DISTINCT FROM $1 ORDER BY provider`,
      [owner],
    );
    return found.rows;
  }

  return {
    company,
    user,
    run,
    asAdmin,
    page,
    readAccount,
    readSettings,
    readTerm,
    integrations,
  };
}
