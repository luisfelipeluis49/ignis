// Which practice sessions exist and whose they are. The gateway creates them (POST
// /v1/me/practice) and the practice service, another process, reads them: in Valkey, ids only.
import { Redis } from "iovalkey";
import { errorCode, type Log } from "../log.ts";

/** Where practice sockets connect: its own path, for the load balancer to route on (D-021). */
export const PRACTICE_STREAM_PATH = "/v1/practice/stream";
/** For a session nobody has connected to yet. */
export const UNCONNECTED_SECONDS = 5 * 60;
/** Once connected, and renewed at each connection. */
export const CONNECTED_SECONDS = 60 * 60;

export interface Owner {
  company_id: string;
  user_id: string;
}

export interface PracticeSessions {
  /** A person has one live practice: this ends the one they had, so a new one always starts. */
  create(session_id: string, owner: Owner): Promise<void>;
  find(session_id: string): Promise<Owner | null>;
  connected(session_id: string): Promise<void>;
  /** When the scene first started: `now` the first time. A reconnect keeps its clock (7.5). */
  started(session_id: string, now: number): Promise<number>;
  end(session_id: string): Promise<void>;
  /** Ends the person's practice, if any. */
  endFor(owner: Owner): Promise<void>;
  /** Told of every session that ends, whichever process ended it. */
  onEnded(listener: (session_id: string) => void): Promise<void>;
  close(): Promise<void>;
}

/** One process only: for tests. */
export class MemoryPracticeSessions implements PracticeSessions {
  readonly all = new Map<string, Owner>();
  private readonly current = new Map<string, string>();
  private readonly starts = new Map<string, number>();
  private readonly listeners: ((session_id: string) => void)[] = [];

  async create(session_id: string, { company_id, user_id }: Owner): Promise<void> {
    this.all.set(session_id, { company_id, user_id });
    const person = JSON.stringify([company_id, user_id]);
    const previous = this.current.get(person);
    this.current.set(person, session_id);
    if (previous && this.all.has(previous)) await this.end(previous);
  }
  async find(session_id: string): Promise<Owner | null> {
    return this.all.get(session_id) ?? null;
  }
  async connected(): Promise<void> {}
  async started(session_id: string, now: number): Promise<number> {
    const at = this.starts.get(session_id) ?? now;
    this.starts.set(session_id, at);
    return at;
  }
  async end(session_id: string): Promise<void> {
    this.all.delete(session_id);
    this.starts.delete(session_id);
    for (const listener of this.listeners) listener(session_id);
  }
  async endFor({ company_id, user_id }: Owner): Promise<void> {
    const current = this.current.get(JSON.stringify([company_id, user_id]));
    if (current && this.all.has(current)) await this.end(current);
  }
  async onEnded(listener: (session_id: string) => void): Promise<void> {
    this.listeners.push(listener);
  }
  async close(): Promise<void> {}
}

const key = (session_id: string) => `ignis:practice:${session_id}`;
const startKey = (session_id: string) => `${key(session_id)}:started`;
/** The session a person has now. */
const userKey = ({ company_id, user_id }: Owner) => `ignis:practice:user:${company_id}:${user_id}`;
const ENDED = "ignis:practice:ended";

export function valkeyPracticeSessions(redisUrl: string, log: Log): PracticeSessions {
  const connect = (options: object) => {
    const client = new Redis(redisUrl, options);
    // Without a listener these events would crash the process or print messages.
    client.on("error", (error: unknown) => log("valkey_error", { code: errorCode(error) }));
    return client;
  };
  const valkey = connect({ maxRetriesPerRequest: 1, commandTimeout: 2000 });
  let subscriber: Redis | undefined;

  async function end(session_id: string): Promise<void> {
    await valkey.del(key(session_id), startKey(session_id));
    await valkey.publish(ENDED, session_id);
  }

  return {
    async create(session_id, owner) {
      const { company_id, user_id } = owner;
      const value = JSON.stringify({ company_id, user_id });
      await valkey.set(key(session_id), value, "EX", UNCONNECTED_SECONDS);
      // Swapped atomically, after the session exists: of two at once, one ends the other.
      const previous = await valkey.set(userKey(owner), session_id, "EX", CONNECTED_SECONDS, "GET");
      if (previous && previous !== session_id) await end(previous);
    },
    async find(session_id) {
      const found = await valkey.get(key(session_id));
      return found ? (JSON.parse(found) as Owner) : null;
    },
    async connected(session_id) {
      await valkey.expire(key(session_id), CONNECTED_SECONDS);
    },
    async started(session_id, now) {
      const at = startKey(session_id);
      const first = await valkey.set(at, String(now), "EX", CONNECTED_SECONDS, "NX", "GET");
      return first === null ? now : Number(first);
    },
    end,
    async endFor(owner) {
      const current = await valkey.get(userKey(owner));
      if (current) await end(current);
    },
    async onEnded(listener) {
      // A subscribed connection can do nothing else.
      subscriber = connect({});
      subscriber.on("message", (_channel: string, session_id: string) => listener(session_id));
      await subscriber.subscribe(ENDED);
    },
    async close() {
      subscriber?.disconnect();
      valkey.disconnect();
    },
  };
}
