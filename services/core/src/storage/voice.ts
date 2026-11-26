// Consent and voiceprints (AGENTS.md 8.1, 8.4, D-055), through the functions of 0012 only. What
// goes in and comes out is sealed (voice/seal.ts). Never log an embedding or a candidate.
import { type Db, newUuid, type Scope, type Tx, uuid } from "./db.ts";

export interface SealedCandidate {
  user_id: string;
  embedding: Buffer;
  model: string;
}

export interface VoiceRepository {
  /** The person agrees to this version of the consent text. */
  consent(version: string): Promise<void>;
  /** False without an open consent to this version; nothing is written then. */
  enrol(print: { embedding: Buffer; model: string; version: string }): Promise<boolean>;
  /** Null when not enrolled. */
  status(): Promise<{ consent_at: Date; delete_after: Date } | null>;
  /** Deletes the voiceprint and withdraws the consent. */
  forget(): Promise<void>;
  /** Of these people and addresses of the company, those who may be recognised. */
  candidates(user_ids: readonly string[], emails: readonly string[]): Promise<SealedCandidate[]>;
  /** The person was recognised: their three years start again. */
  used(user_id: string): Promise<void>;
}

export function voiceRepository(db: Db, scope: Scope): VoiceRepository {
  const own = {
    company_id: uuid(scope.company_id, "company_id"),
    user_id: uuid(scope.user_id, "user_id"),
  };
  const run = <T>(work: (tx: Tx) => Promise<T>) => db.scoped(own, work);

  return {
    consent: (version) =>
      run(async (tx) => {
        await tx.query("SELECT ignis_voice_consent($1, $2)", [newUuid(), version]);
      }),
    enrol: ({ embedding, model, version }) =>
      run(async (tx) => {
        const found = await tx.query("SELECT ignis_voice_enrol($1, $2, $3, $4) AS done", [
          newUuid(),
          embedding,
          model,
          version,
        ]);
        return found.rows[0]?.done === true;
      }),
    status: () =>
      run(async (tx) => (await tx.query("SELECT * FROM ignis_voice_status()")).rows[0] ?? null),
    forget: () =>
      run(async (tx) => {
        await tx.query("SELECT ignis_voice_delete()");
      }),
    candidates: (user_ids, emails) =>
      run(async (tx) => {
        const found = await tx.query<SealedCandidate>(
          "SELECT * FROM ignis_voice_candidates($1::uuid[], $2::text[])",
          [user_ids.map((id) => uuid(id, "user_id")), emails.map((e) => e.toLowerCase())],
        );
        return found.rows;
      }),
    used: (user_id) =>
      run(async (tx) => {
        await tx.query("SELECT ignis_voice_used($1)", [uuid(user_id, "user_id")]);
      }),
  };
}
