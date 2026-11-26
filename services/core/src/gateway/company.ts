// A person's own profile (D-036) and the company's members and settings (D-037, D-043). Whose
// company it is comes from the token. The admin routes are refused here to anyone else, and by the
// database again. Nothing here is logged: names and addresses are in the bodies.
import {
  type CompanySettings,
  type Me,
  type MemberCreateRequest,
  type MemberUpdateRequest,
  type MeUpdateRequest,
  validateCompanySettings,
  validateMemberCreateRequest,
  validateMemberUpdateRequest,
  validateMeUpdateRequest,
} from "@ignis/contracts";
import { isUuid } from "../ids.ts";
import { type Account, type Storage, StorageError } from "../storage/index.ts";
import type { Caller } from "./auth.ts";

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

export interface CompanyHooks {
  /** A person may no longer act: their open sessions end. */
  deactivated(company_id: string, user_id: string): void;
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
        return { body: await of(caller).addMember(member), status: 201 };
      }),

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
