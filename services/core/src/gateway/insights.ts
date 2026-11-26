// The team view (F14, D-074): admins only, here and again in the database. Whole company only:
// there is no team filter and nothing else to narrow it by than the period.
import type { Storage } from "../storage/index.ts";
import type { Caller } from "./auth.ts";
import { adminOnly } from "./company.ts";

const DEFAULT_DAYS = 30;
const MIN_DAYS = 7;
const MAX_DAYS = 90;

export function insightRoutes(storage: Storage) {
  return {
    read: (caller: Caller, query: URLSearchParams) =>
      adminOnly(caller, async () => {
        const given = query.get("days") ?? String(DEFAULT_DAYS);
        const days = /^\d{1,3}$/.test(given) ? Number(given) : 0;
        if (days < MIN_DAYS || days > MAX_DAYS) return { status: 400 };
        return { body: await storage.forInsights(caller.identity).read(days) };
      }),
  };
}
