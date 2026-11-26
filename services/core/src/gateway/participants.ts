// What is known of a session before its context pack is compiled (planner.ts): its user, with
// their languages from their account.
import { buildPack, type ContextPack, DEV_USED_AS_IS } from "../intelligence/index.ts";
import type { GlossaryTerm } from "../intelligence/types.ts";
import type { Account } from "../storage/index.ts";

export type Person = Pick<
  Account,
  "user_id" | "display_name" | "native_language" | "learning_language"
> &
  /** Needed to find the person among an event's invitees; without it they are grouped with nobody. */
  Partial<Pick<Account, "email">>;

/** What a room device understands what is said to Ignis with: the meeting's pair, nobody. */
export function roomPack(companyId: string, sessionId: string): ContextPack {
  return buildPack({
    company_id: companyId,
    session_id: sessionId,
    participants: [],
    terms: [],
    languages: ["en", "pt-BR"],
  });
}

export function sessionPack(
  companyId: string,
  sessionId: string,
  person: Person,
  terms: readonly GlossaryTerm[] = DEV_USED_AS_IS,
): ContextPack {
  const { user_id, display_name, native_language, learning_language } = person;
  return buildPack({
    company_id: companyId,
    session_id: sessionId,
    participants: [{ user_id, display_name, native_language, learning_language, on_ignis: true }],
    terms: [...terms],
  });
}
