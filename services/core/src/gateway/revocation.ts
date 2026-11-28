// Single-token revocation store (`POST /v1/auth/sign-out`, D-110). Revoked `jti` entries expire
// automatically in Valkey after the token's own remaining lifetime (<= 12h).
import { Redis } from "iovalkey";
import { errorCode, type Log } from "../log.ts";

export interface TokenRevocation {
  revoke(jti: string, ttlSeconds: number): Promise<void>;
  isRevoked(jti: string): Promise<boolean>;
  close(): Promise<void>;
}

/** In-memory store for single-process tests. */
export function memoryTokenRevocation(now: () => number = Date.now): TokenRevocation {
  const revoked = new Map<string, number>();
  const prune = () => {
    const current = now();
    for (const [id, until] of revoked) if (until <= current) revoked.delete(id);
  };
  return {
    async revoke(jti, ttlSeconds) {
      if (ttlSeconds <= 0) return;
      if (revoked.size >= 1000) prune();
      revoked.set(jti, now() + Math.ceil(ttlSeconds) * 1000);
    },
    async isRevoked(jti) {
      const until = revoked.get(jti);
      if (until === undefined) return false;
      if (until <= now()) {
        revoked.delete(jti);
        return false;
      }
      return true;
    },
    async close() {},
  };
}

export function valkeyTokenRevocation(
  redisUrl: string,
  log: Log,
  prefix = "ignis",
): TokenRevocation {
  const valkey = new Redis(redisUrl, { maxRetriesPerRequest: 1, commandTimeout: 2000 });
  valkey.on("error", (error: unknown) => log("valkey_error", { code: errorCode(error) }));
  return {
    async revoke(jti, ttlSeconds) {
      if (ttlSeconds <= 0) return;
      await valkey.set(`${prefix}:revoked:${jti}`, "1", "EX", Math.ceil(ttlSeconds));
    },
    async isRevoked(jti) {
      return (await valkey.exists(`${prefix}:revoked:${jti}`)) > 0;
    },
    async close() {
      valkey.disconnect();
    },
  };
}
