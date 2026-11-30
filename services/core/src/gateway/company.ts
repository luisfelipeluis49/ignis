// A person's own profile (D-036) and the company's members and settings (D-037, D-043). Whose
// company it is comes from the token. The admin routes are refused here to anyone else, and by the
// database again. Nothing of the bodies is logged: names and addresses are in the bodies.
import {
  type CompanySettings,
  type GuestCreateRequest,
  type Me,
  type MemberCreateRequest,
  type MemberUpdateRequest,
  type MeUpdateRequest,
  validateCompanySettings,
  validateGuestCreateRequest,
  validateMemberCreateRequest,
  validateMemberUpdateRequest,
  validateMeUpdateRequest,
} from "@ignis/contracts";
import { isUuid } from "../ids.ts";
import type { Log } from "../log.ts";
import { type Account, newUuid, type Storage, StorageError } from "../storage/index.ts";
import type { Caller } from "./auth.ts";
import { type RateLimiter, rateKey } from "./ratelimit.ts";

/** A body to answer with, or a status that refuses, with its own error body where one helps. */
export type Reply =
  | { body: unknown; status?: number }
  | { status: number; code?: string; message?: string };

const refusal = (status: number, code?: string, message?: string): Reply => ({
  status,
  ...(code && message ? { code, message } : {}),
});

const ADMINS_ONLY = refusal(403, "admins_only", "only an admin of the company may do this");

function refused(error: unknown): Reply {
  if (!(error instanceof StorageError)) throw error;
  switch (error.code) {
    case "forbidden":
      return ADMINS_ONLY;
    case "last_admin":
      return refusal(409, "last_admin", "a company keeps at least one active admin");
    case "email_taken":
      return refusal(409, "email_taken", "the email is already in use");
    case "domain_not_allowed":
      return refusal(422, "domain_not_allowed", "the email is not on one of the company's domains");
    case "room_paired":
      return refusal(409, "room_paired", "the room already has a device");
    case "term_exists":
      return refusal(409, "term_exists", "the glossary already has these words in this language");
    case "enterprise_only":
      return refusal(403, "enterprise_only", "this retention needs the Enterprise plan");
    case "invalid_retention":
      return refusal(422);
    case "invalid_id":
      return refusal(400);
    default:
      throw error;
  }
}

/** The work of an admin's route: anyone else is refused, and storage's refusals become replies. */
export async function adminOnly(caller: Caller, work: () => Promise<Reply>): Promise<Reply> {
  if (caller.account.role !== "admin") return ADMINS_ONLY;
  try {
    return await work();
  } catch (error) {
    return refused(error);
  }
}

/** Guests one person may add per window of RATE_WINDOW_SECONDS. Provisional. */
export const GUESTS_PER_PERSON = 20;
const MAX_NAME = 100;
const MAX_EMAIL = 254;
const EMAIL = /^[^\s@]+@[^\s@]+$/;

export interface CompanyHooks {
  /** A person may no longer act: their open sessions end. */
  deactivated(company_id: string, user_id: string): void;
  limiter: RateLimiter;
  signingKey: string;
  log: Log;
}

export function companyRoutes(storage: Storage, hooks: CompanyHooks) {
  const of = ({ identity }: Caller) => storage.forCompany(identity);

  // The company's setting is read each time: the app asks again before every Start (D-046).
  const profile = async (caller: Caller, { status: _, ...me }: Account): Promise<Me> => {
    const { notice_required } = await of(caller).settings();
    return { ...me, notice_required };
  };

  return {
    me: async (caller: Caller): Promise<Reply> => ({
      body: await profile(caller, caller.account),
    }),

    async updateMe(caller: Caller, body: unknown): Promise<Reply> {
      if (!validateMeUpdateRequest(body)) return refusal(422);
      const change = body as MeUpdateRequest;
      if (change.display_name !== undefined && !change.display_name.trim()) return refusal(422);
      const account = await of(caller).updateAccount(change);
      return account ? { body: await profile(caller, account) } : refusal(404);
    },

    plan: (caller: Caller) =>
      adminOnly(caller, async () => {
        const [{ plan }, seats_used] = await Promise.all([
          of(caller).company(),
          of(caller).seatsUsed(),
        ]);
        return { body: { plan, seats_used } };
      }),

    members: (caller: Caller, query: URLSearchParams) =>
      adminOnly(caller, async () => ({
        body: await of(caller).members({ cursor: query.get("cursor") }),
      })),

    addMember: (caller: Caller, body: unknown) =>
      adminOnly(caller, async () => {
        if (!validateMemberCreateRequest(body)) return refusal(422);
        const member = body as MemberCreateRequest;
        // Guests are not made here (D-054).
        if (member.role === "guest") return refusal(422);
        if (!/^[^\s@]+@[^\s@]+$/.test(member.email.trim()) || !member.display_name.trim())
          return refusal(422);
        const { company_id, user_id } = caller.identity;
        // Ids and a count only, and nothing of it in the reply (D-066).
        const released = (count: number) =>
          hooks.log("guests_released", { company_id, user_id, count });
        return { body: await of(caller).addMember(member, released), status: 201 };
      }),

    /** Any member, any email domain (D-054). The route admits no guest. */
    async addGuest(caller: Caller, body: unknown): Promise<Reply> {
      if (!validateGuestCreateRequest(body)) return refusal(422);
      const guest = body as GuestCreateRequest;
      const email = guest.email.trim();
      const name = guest.display_name.trim();
      if (email.length > MAX_EMAIL || !EMAIL.test(email) || email.includes("\0"))
        return refusal(422);
      if (!name || name.length > MAX_NAME || name.includes("\0")) return refusal(422);
      const key = rateKey(hooks.signingKey, "guest", caller.identity.user_id);
      if (!(await hooks.limiter.take(key, GUESTS_PER_PERSON)))
        return refusal(429, "rate_limited", "too many requests: wait");
      try {
        return { body: await of(caller).addGuest(guest), status: 201 };
      } catch (error) {
        // An address in use gets the reply of a new guest, so that inviting says nothing about
        // who has an account (D-066). Nothing is made and nothing sent.
        if (error instanceof StorageError && error.code === "email_taken")
          return { body: { user_id: newUuid() }, status: 201 };
        return refused(error);
      }
    },

    updateMember: (caller: Caller, id: string, body: unknown) =>
      adminOnly(caller, async () => {
        if (!validateMemberUpdateRequest(body)) return refusal(422);
        if ((body as MemberUpdateRequest).role === "guest") return refusal(422);
        // Another company's person does not exist here.
        if (!isUuid(id)) return refusal(404);
        const member = await of(caller).updateMember(id, body as MemberUpdateRequest);
        if (!member) return refusal(404);
        if (member.status !== "active")
          hooks.deactivated(caller.identity.company_id, member.user_id);
        return { body: member };
      }),

    // Reading too: the database lets every member read them, for the workers.
    settings: (caller: Caller) =>
      adminOnly(caller, async () => ({ body: await of(caller).settings() })),

    saveSettings: (caller: Caller, body: unknown) =>
      adminOnly(caller, async () => {
        if (!validateCompanySettings(body)) return refusal(422);
        return { body: await of(caller).saveSettings(body as CompanySettings) };
      }),
  };
}
