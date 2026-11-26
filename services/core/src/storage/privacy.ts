// The shared transcript's consent and lines (D-017, D-069 to D-072) for the scope's person, through
// the functions of 0017 only. What is shared is what people said: never log it.
import type { Language, SharedTranscriptConsent } from "@ignis/contracts";
import { type Db, newUuid, type Scope, type Tx, uuid } from "./db.ts";

/** The version of the consent text the web app shows. The text is a DRAFT until legal review. */
export const TRANSCRIPT_CONSENT_VERSION = "2026-11-26-draft";
/** Shared lines are kept for the shorter of the company's retention and this (D-072). */
export const MAX_SHARED_DAYS = 30;

/** A moment somebody spoke in a meeting; `at` is epoch milliseconds. */
export interface Spoken {
  meeting_id: string;
  segment_id: string;
  language: Language;
  at: number;
}

export interface PrivacyRepository {
  /** Agrees to the text in force, or withdraws, which removes the person's lines (D-018). */
  setTranscriptConsent(granted: boolean): Promise<SharedTranscriptConsent>;
  /**
   * A sentence of the person's own microphone: their line when they share, a marker without words
   * when they do not but somebody there does, else nothing.
   */
  shareLine(
    session_id: string,
    line: Spoken & { text: string },
  ): Promise<"line" | "marker" | "none">;
  /** Somebody in their call audio spoke: at most a marker, which has no words and no person. */
  shareMarker(session_id: string, spoken: Spoken): Promise<boolean>;
}

export function privacyRepository(db: Db, scope: Scope, retentionDays: number): PrivacyRepository {
  const own = {
    company_id: uuid(scope.company_id, "company_id"),
    user_id: uuid(scope.user_id, "user_id"),
  };
  const run = <T>(work: (tx: Tx) => Promise<T>) => db.scoped(own, work);

  async function sharedDays(tx: Tx): Promise<number> {
    const found = await tx.query<{ days: number | null }>(
      "SELECT (settings->>'retention_days')::int AS days FROM companies",
    );
    return Math.min(found.rows[0]?.days ?? retentionDays, MAX_SHARED_DAYS);
  }

  const place = (session_id: string, spoken: Spoken) => [
    uuid(spoken.meeting_id, "meeting_id"),
    uuid(session_id, "session_id"),
    uuid(spoken.segment_id, "segment_id"),
    spoken.language,
    new Date(spoken.at),
  ];

  return {
    setTranscriptConsent: (granted) =>
      run(async (tx) => {
        const found = await tx.query<{ at: Date }>(
          "SELECT ignis_transcript_consent($1, $2, $3) AS at",
          [newUuid(), granted, TRANSCRIPT_CONSENT_VERSION],
        );
        return {
          kind: "shared_transcript",
          granted,
          at: (found.rows[0] as { at: Date }).at.toISOString(),
          text_version: TRANSCRIPT_CONSENT_VERSION,
        };
      }),

    shareLine: (session_id, line) =>
      run(async (tx) => {
        const found = await tx.query(
          "SELECT ignis_share_line($1, $2, $3, $4, $5, $6, $7, $8) AS kept",
          [...place(session_id, line), line.text, await sharedDays(tx), TRANSCRIPT_CONSENT_VERSION],
        );
        return found.rows[0].kept;
      }),

    shareMarker: (session_id, spoken) =>
      run(async (tx) => {
        const found = await tx.query("SELECT ignis_share_marker($1, $2, $3, $4, $5, $6) AS kept", [
          ...place(session_id, spoken),
          await sharedDays(tx),
        ]);
        return found.rows[0].kept === true;
      }),
  };
}
