// Which practice sessions exist and whose they are. The gateway creates them (POST
// /v1/me/practice) and the practice service, another process, reads them: in Valkey, ids only.
import { Redis } from "iovalkey";
import { errorCode, type Log } from "../log.ts";

/** For a session nobody has connected to yet. */
export const UNCONNECTED_SECONDS = 5 * 60;
/** Once connected, and renewed at each connection. */
export const CONNECTED_SECONDS = 60 * 60;

export interface Owner {
  company_id: string;
  user_id: string;
}

export interface PracticeSessions {
  create(session_id: string, owner: Owner): Promise<void>;
  find(session_id: string): Promise<Owner | null>;
  connected(session_id: string): Promise<void>;
  end(session_id: string): Promise<void>;
  close(): Promise<void>;
}

/** One process only: for tests. */
export class MemoryPracticeSessions implements PracticeSessions {
  readonly all = new Map<string, Owner>();

  async create(session_id: string, { company_id, user_id }: Owner): Promise<void> {
    this.all.set(session_id, { company_id, user_id });
  }
  async find(session_id: string): Promise<Owner | null> {
    return this.all.get(session_id) ?? null;
  }
  async connected(): Promise<void> {}
  async end(session_id: string): Promise<void> {
    this.all.delete(session_id);
  }
  async close(): Promise<void> {}
}

const key = (session_id: string) => `ignis:practice:${session_id}`;

export function valkeyPracticeSessions(redisUrl: string, log: Log): PracticeSessions {
  const valkey = new Redis(redisUrl, { maxRetriesPerRequest: 1, commandTimeout: 2000 });
  // Without a listener these events would crash the process or print messages.
  valkey.on("error", (error: unknown) => log("valkey_error", { code: errorCode(error) }));
  return {
    async create(session_id, { company_id, user_id }) {
      const owner = JSON.stringify({ company_id, user_id });
      await valkey.set(key(session_id), owner, "EX", UNCONNECTED_SECONDS);
    },
    async find(session_id) {
      const found = await valkey.get(key(session_id));
      return found ? (JSON.parse(found) as Owner) : null;
    },
    async connected(session_id) {
      await valkey.expire(key(session_id), CONNECTED_SECONDS);
    },
    async end(session_id) {
      await valkey.del(key(session_id));
    },
    async close() {
      valkey.disconnect();
    },
  };
}
