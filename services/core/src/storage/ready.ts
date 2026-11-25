// Readiness of Postgres and Valkey. No tables and no queues in M0.
import { Redis } from "iovalkey";
import pg from "pg";
import { errorCode, type Log } from "../log.ts";

const TIMEOUT_MS = 2000;

export interface Dependencies {
  /** Resolves when both answer; rejects otherwise. */
  check(): Promise<void>;
  close(): Promise<void>;
}

export function connectDependencies(databaseUrl: string, redisUrl: string, log: Log): Dependencies {
  const pool = new pg.Pool({
    connectionString: databaseUrl,
    connectionTimeoutMillis: TIMEOUT_MS,
    query_timeout: TIMEOUT_MS,
    max: 2,
  });
  const valkey = new Redis(redisUrl, {
    enableOfflineQueue: false,
    maxRetriesPerRequest: 0,
    connectTimeout: TIMEOUT_MS,
    commandTimeout: TIMEOUT_MS,
  });
  // Without listeners these events would crash the process or print messages.
  pool.on("error", (error) => log("postgres_error", { code: errorCode(error) }));
  let reported = false;
  valkey.on("error", (error: unknown) => {
    if (!reported) log("valkey_error", { code: errorCode(error) });
    reported = true;
  });
  valkey.on("ready", () => {
    reported = false;
  });

  return {
    async check() {
      await Promise.all([pool.query("SELECT 1"), valkey.ping()]);
    },
    async close() {
      valkey.disconnect();
      await pool.end();
    },
  };
}
