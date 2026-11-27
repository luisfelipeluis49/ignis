// What happens before there is a person to scope to: magic-link sign-in (D-036) and the
// integration service's webhook (D-043). Both go through narrow SECURITY DEFINER functions. The
// database only ever sees a token's SHA-256. Never log a token or an address.
import { createHash, randomBytes } from "node:crypto";
import type { IntegrationStatus, Language, Role } from "@ignis/contracts";
import { type Db, uuid } from "./db.ts";

export interface SignInLink {
  /** For the emailed link: single use, 15 minutes, 256 random bits. */
  token: string;
  company_id: string;
  user_id: string;
  display_name: string;
  native_language: Language;
  /** A deactivated person's: it opens the deletion of their data only (D-092). */
  data_only: boolean;
}

export interface SignInRepository {
  /**
   * Null for an unknown address, for another region's person (D-099) and for an active person
   * whose domain requires SSO: answer the same either way (D-036). A deactivated person gets a
   * data link.
   */
  issueSignIn(email: string, region: string): Promise<SignInLink | null>;
  /**
   * Once. Null when the token is unknown, used, expired or its person's status is no longer what
   * it was made for.
   */
  exchangeSignIn(
    token: string,
  ): Promise<{ company_id: string; user_id: string; role: Role; data_only: boolean } | null>;
  /**
   * From the signature-checked webhook only. False when the company and person its tags name have
   * no such connection.
   */
  integrationEvent(
    integration_id: string,
    company_id: string,
    user_id: string,
    external_id: string | null,
    status: IntegrationStatus,
  ): Promise<boolean>;
}

const sha256 = (token: string): Buffer => createHash("sha256").update(token).digest();

export function signInRepository(db: Db): SignInRepository {
  return {
    async issueSignIn(email, region) {
      const token = randomBytes(32).toString("base64url");
      const found = await db.unscoped((tx) =>
        tx.query("SELECT * FROM ignis_issue_sign_in($1, $2, $3)", [
          email.trim(),
          sha256(token),
          region,
        ]),
      );
      return found.rows[0] ? { token, ...found.rows[0] } : null;
    },

    async exchangeSignIn(token) {
      const found = await db.unscoped((tx) =>
        tx.query("SELECT * FROM ignis_exchange_sign_in($1)", [sha256(token)]),
      );
      return found.rows[0] ?? null;
    },

    async integrationEvent(integration_id, company_id, user_id, external_id, status) {
      const ids = [
        uuid(integration_id, "integration_id"),
        uuid(company_id, "company_id"),
        uuid(user_id, "user_id"),
      ];
      const values = [...ids, external_id, status];
      const found = await db.unscoped((tx) =>
        tx.query("SELECT ignis_integration_event($1, $2, $3, $4, $5) AS found", values),
      );
      return found.rows[0]?.found === true;
    },
  };
}
