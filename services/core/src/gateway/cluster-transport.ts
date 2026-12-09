// Valkey and in-memory cluster transport adapters for multi-instance gateway coordination (D-048).
import { Redis } from "iovalkey";
import { errorCode, type Log } from "../log.ts";
import { newId } from "./ids.ts";

export interface ClusterTransport {
  readonly instanceId: string;
  readonly prefix: string;
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds: number): Promise<void>;
  del(key: string): Promise<void>;
  hget(key: string, field: string): Promise<string | null>;
  hset(key: string, field: string, value: string, ttlSeconds: number): Promise<void>;
  hdel(key: string, field: string): Promise<void>;
  hgetall(key: string): Promise<Record<string, string>>;
  publish(channel: string, message: string): Promise<void>;
  subscribe(channel: string, listener: (message: string) => void): Promise<() => Promise<void>>;
  close(): Promise<void>;
}

interface Entry {
  value: string;
  expiresAt: number;
}

/** Shared in-memory KV store and Pub/Sub hub so multiple gateways can run in offline tests. */
export class MemoryClusterHub {
  private readonly kv = new Map<string, Entry>();
  private readonly hashes = new Map<string, { fields: Map<string, string>; expiresAt: number }>();
  private readonly channels = new Map<string, Set<(message: string) => void>>();
  private readonly now: () => number;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  private kvGet(key: string): string | null {
    const entry = this.kv.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= this.now()) {
      this.kv.delete(key);
      return null;
    }
    return entry.value;
  }

  private hashMap(key: string): Map<string, string> | null {
    const entry = this.hashes.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= this.now()) {
      this.hashes.delete(key);
      return null;
    }
    return entry.fields;
  }

  connect(prefix = "ignis"): ClusterTransport {
    const instanceId = newId("gw");
    const ownedUnsubs = new Set<() => Promise<void>>();
    return {
      instanceId,
      prefix,
      get: async (key) => this.kvGet(key),
      set: async (key, value, ttlSeconds) => {
        this.kv.set(key, { value, expiresAt: this.now() + ttlSeconds * 1000 });
      },
      del: async (key) => {
        this.kv.delete(key);
        this.hashes.delete(key);
      },
      hget: async (key, field) => this.hashMap(key)?.get(field) ?? null,
      hset: async (key, field, value, ttlSeconds) => {
        let fields = this.hashMap(key);
        if (!fields) {
          fields = new Map();
          this.hashes.set(key, { fields, expiresAt: this.now() + ttlSeconds * 1000 });
        } else {
          const entry = this.hashes.get(key);
          if (entry) entry.expiresAt = this.now() + ttlSeconds * 1000;
        }
        fields.set(field, value);
      },
      hdel: async (key, field) => {
        this.hashMap(key)?.delete(field);
      },
      hgetall: async (key) => {
        const fields = this.hashMap(key);
        return fields ? Object.fromEntries(fields.entries()) : {};
      },
      publish: async (channel, message) => {
        const listeners = this.channels.get(channel);
        if (!listeners) return;
        for (const listener of [...listeners]) listener(message);
      },
      subscribe: async (channel, listener) => {
        let listeners = this.channels.get(channel);
        if (!listeners) {
          listeners = new Set();
          this.channels.set(channel, listeners);
        }
        listeners.add(listener);
        const unsub = async () => {
          listeners.delete(listener);
          if (listeners.size === 0 && this.channels.get(channel) === listeners) {
            this.channels.delete(channel);
          }
          ownedUnsubs.delete(unsub);
        };
        ownedUnsubs.add(unsub);
        return unsub;
      },
      close: async () => {
        for (const unsub of [...ownedUnsubs]) await unsub();
      },
    };
  }
}

/** Valkey-backed ClusterTransport using one command client and one lazily subscribed Pub/Sub client. */
export function valkeyClusterTransport(
  redisUrl: string,
  log: Log,
  prefix = "ignis",
): ClusterTransport {
  const instanceId = newId("gw");
  const connect = (options: object) => {
    const client = new Redis(redisUrl, options);
    client.on("error", (error: unknown) => log("valkey_error", { code: errorCode(error) }));
    return client;
  };
  const cmd = connect({ maxRetriesPerRequest: 1, commandTimeout: 2000 });
  const sub = connect({ enableReadyCheck: false });
  const listeners = new Map<string, Set<(message: string) => void>>();
  const inflight = new Map<string, Promise<void>>();
  let closed = false;

  sub.on("message", (channel: string, message: string) => {
    const set = listeners.get(channel);
    if (!set) return;
    for (const listener of [...set]) listener(message);
  });

  // Re-subscribe active channels automatically after a transient Valkey disconnect.
  sub.on("ready", () => {
    if (closed || listeners.size === 0) return;
    void sub.subscribe(...listeners.keys()).catch(() => {});
  });

  return {
    instanceId,
    prefix,
    async get(key) {
      return cmd.get(key);
    },
    async set(key, value, ttlSeconds) {
      await cmd.set(key, value, "EX", Math.max(1, Math.ceil(ttlSeconds)));
    },
    async del(key) {
      await cmd.del(key);
    },
    async hget(key, field) {
      return cmd.hget(key, field);
    },
    async hset(key, field, value, ttlSeconds) {
      await cmd.hset(key, field, value);
      await cmd.expire(key, Math.max(1, Math.ceil(ttlSeconds)));
    },
    async hdel(key, field) {
      await cmd.hdel(key, field);
    },
    async hgetall(key) {
      return (await cmd.hgetall(key)) ?? {};
    },
    async publish(channel, message) {
      if (closed) return;
      await cmd.publish(channel, message);
    },
    async subscribe(channel, listener) {
      let set = listeners.get(channel);
      let pending = inflight.get(channel);
      if (!set) {
        set = new Set();
        listeners.set(channel, set);
        set.add(listener);
        pending = sub.subscribe(channel).then(() => {});
        inflight.set(channel, pending);
        try {
          await pending;
        } finally {
          if (inflight.get(channel) === pending) inflight.delete(channel);
        }
      } else {
        set.add(listener);
        if (pending) await pending;
      }
      return async () => {
        const current = listeners.get(channel);
        if (!current) return;
        current.delete(listener);
        if (current.size === 0) {
          listeners.delete(channel);
          if (!closed) await sub.unsubscribe(channel).catch(() => {});
        }
      };
    },
    async close() {
      closed = true;
      listeners.clear();
      sub.disconnect();
      cmd.disconnect();
    },
  };
}
