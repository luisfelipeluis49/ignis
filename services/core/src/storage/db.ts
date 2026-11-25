// The only way to the database: one transaction per call, scoped to a company and a user with
// set_config(..., true), which ends with the transaction (D-006 condition 3). No pool or client
// leaves this directory. pg errors can echo row values, which are user text: log codes only.
import pg from "pg";
import { errorCode } from "../log.ts";

/** Whose data a call may touch: from the verified token, never from a request body. */
export interface Scope {
  company_id: string;
  user_id: string;
}

export class StorageError extends Error {
  override name = "StorageError";
  readonly code: "invalid_id" | "invalid_retention" | "not_own" | "unsafe_role";
  constructor(code: StorageError["code"], message: string) {
    super(message);
    this.code = code;
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isUuid = (value: unknown): value is string =>
  typeof value === "string" && UUID.test(value);

/** Ids are UUIDs (D-011). The message names the field, never the value. */
export function uuid(value: unknown, field: string): string {
  if (!isUuid(value)) throw new StorageError("invalid_id", `${field} must be a UUID`);
  return value.toLowerCase();
}

/** UUIDv7: ids sort by the time they were made. */
export const newUuid = (): string => Bun.randomUUIDv7();

export type Tx = Pick<pg.PoolClient, "query">;

export interface Db {
  scoped<T>(scope: Scope, work: (tx: Tx) => Promise<T>): Promise<T>;
  /** No company and no user: every personal table refuses. For the retention function. */
  unscoped<T>(work: (tx: Tx) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

export function openDb(options: {
  databaseUrl: string;
  max?: number;
  onError?: (code: string) => void;
}): Db {
  const pool = new pg.Pool({
    connectionString: options.databaseUrl,
    connectionTimeoutMillis: 5000,
    query_timeout: 10_000,
    max: options.max ?? 10,
  });
  // Without a listener an idle connection's error would crash the process.
  pool.on("error", (error) => options.onError?.(errorCode(error)));
  let safe = false;

  // A superuser, a role with BYPASSRLS or the owner of the tables would see everyone's rows, or
  // could switch the policies off. Refuse to work as one.
  async function checkRole(client: pg.PoolClient) {
    const found = await client.query<{ unsafe: boolean }>(
      `SELECT rolsuper OR rolbypassrls OR pg_has_role(current_user, 'ignis_owner', 'MEMBER') AS unsafe
         FROM pg_roles WHERE rolname = current_user`,
    );
    if (found.rows[0]?.unsafe !== false)
      throw new StorageError(
        "unsafe_role",
        "DATABASE_URL must be the application's role, not an owner, superuser or BYPASSRLS role",
      );
    safe = true;
  }

  async function transaction<T>(scope: Scope | null, work: (tx: Tx) => Promise<T>): Promise<T> {
    const client = await pool.connect();
    let broken = false;
    try {
      if (!safe) await checkRole(client);
      await client.query("BEGIN");
      if (scope)
        await client.query(
          "SELECT set_config('app.company_id', $1, true), set_config('app.user_id', $2, true)",
          [scope.company_id, scope.user_id],
        );
      const result = await work(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      // A connection that cannot roll back must not go back to the pool with a scope on it.
      await client.query("ROLLBACK").catch(() => {
        broken = true;
      });
      throw error;
    } finally {
      client.release(broken);
    }
  }

  return {
    scoped: (scope, work) =>
      transaction(
        {
          company_id: uuid(scope.company_id, "company_id"),
          user_id: uuid(scope.user_id, "user_id"),
        },
        work,
      ),
    unscoped: (work) => transaction(null, work),
    close: () => pool.end(),
  };
}
