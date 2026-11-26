// Where context packs live besides the process's memory (AGENTS.md 9.1): Valkey, under the
// company and the session, deleted when the capture ends. Never log a pack.
import { Redis } from "iovalkey";
import { errorCode, type Log } from "../log.ts";
import type { SessionPack } from "./pack.ts";

/** A pack nobody deleted outlives no session (IGNIS_SESSION_MAX_MINUTES). */
const TTL_SECONDS = 4 * 3600;

export const packKey = (company_id: string, session_id: string): string =>
  `ignis:pack:${company_id}:${session_id}`;

export interface PackStore {
  save(company_id: string, session_id: string, pack: SessionPack): Promise<void>;
  remove(company_id: string, session_id: string): Promise<void>;
  close(): Promise<void>;
}

export function valkeyPackStore(redisUrl: string, log: Log): PackStore {
  const valkey = new Redis(redisUrl, { maxRetriesPerRequest: 1, commandTimeout: 2000 });
  valkey.on("error", (error: unknown) => log("valkey_error", { code: errorCode(error) }));
  return {
    async save(company_id, session_id, pack) {
      await valkey.set(packKey(company_id, session_id), JSON.stringify(pack), "EX", TTL_SECONDS);
    },
    async remove(company_id, session_id) {
      await valkey.del(packKey(company_id, session_id));
    },
    async close() {
      await valkey.quit().catch(() => {});
    },
  };
}
