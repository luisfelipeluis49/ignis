// Until users and companies exist (M6) a meeting has one known participant, the session's user:
// native pt-BR, learning en (docs/plans/M3.md, provisional). The glossary is the development one.
import { buildPack, type ContextPack, DEV_USED_AS_IS } from "../intelligence/index.ts";

export const DEV_LANGUAGES = { native_language: "pt-BR", learning_language: "en" } as const;

export function devPack(companyId: string, sessionId: string, userId: string): ContextPack {
  return buildPack({
    company_id: companyId,
    session_id: sessionId,
    participants: [
      {
        user_id: userId,
        // No user records: the id stands in for the display name.
        display_name: userId,
        ...DEV_LANGUAGES,
        on_ignis: true,
      },
    ],
    terms: [...DEV_USED_AS_IS],
  });
}
