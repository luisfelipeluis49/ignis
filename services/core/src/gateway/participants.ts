// Who is in a meeting. Until meetings are grouped (T4) the one known participant is the session's
// user, with their languages from their account; the glossary is still the development one (T3).
import { buildPack, type ContextPack, DEV_USED_AS_IS } from "../intelligence/index.ts";
import type { Account } from "../storage/index.ts";

export type Person = Pick<
  Account,
  "user_id" | "display_name" | "native_language" | "learning_language"
>;

export function sessionPack(companyId: string, sessionId: string, person: Person): ContextPack {
  const { user_id, display_name, native_language, learning_language } = person;
  return buildPack({
    company_id: companyId,
    session_id: sessionId,
    participants: [{ user_id, display_name, native_language, learning_language, on_ignis: true }],
    terms: [...DEV_USED_AS_IS],
  });
}
