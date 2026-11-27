// The shared transcript's consent and lines (D-017, D-069 to D-072) for the scope's person, through
// the functions of 0017 only. What is shared is what people said: never log it.
import type { Language, MeetingParticipant, SharedTranscriptConsent } from "@ignis/contracts";
import { TRANSCRIPT_CONSENT_VERSION } from "../consent-text.ts";
import type { StoredSpan } from "../intelligence/spans.ts";
import { type Db, newUuid, type Scope, type Tx, uuid } from "./db.ts";

/** Shared lines are kept for the shorter of the company's retention and this (D-072). */
export const MAX_SHARED_DAYS = 30;

/** A moment somebody spoke in a meeting; `at` is epoch milliseconds. */
export interface Spoken {
  meeting_id: string;
  segment_id: string;
  language: Language;
  at: number;
}

/** A meeting the person may read (D-070). */
export interface ReadableMeeting {
  meeting_id: string;
  started_at: string;
  ended_at: string;
  participants: MeetingParticipant[];
}

/** A line as kept; a marker has no person, no name, no words and no spans. */
export interface StoredLine {
  segment_id: string;
  user_id: string | null;
  display_name: string | null;
  text: string;
  language: Language;
  at: string;
  expires_at: string;
  spans: StoredSpan[];
  translations: Partial<Record<Language, string>>;
}

export interface PrivacyRepository {
  /**
   * What the person chose last (D-083). `granted` says it was not withdrawn: a consent to an
   * earlier `text_version` stands, but nothing more is shared under it.
   */
  transcriptConsent(): Promise<SharedTranscriptConsent>;
  /** Agrees to the text in force, or withdraws, which removes the person's lines (D-018). */
  setTranscriptConsent(granted: boolean): Promise<SharedTranscriptConsent>;
  /**
   * A sentence of the person's own microphone: their line when they share, a marker without words
   * when they do not but somebody there does, else nothing.
   */
  shareLine(
    session_id: string,
    line: Spoken & { text: string; spans?: StoredSpan[] },
  ): Promise<"line" | "marker" | "none">;
  /** Somebody in their call audio spoke: at most a marker, which has no words and no person. */
  shareMarker(session_id: string, spoken: Spoken): Promise<boolean>;
  /** Newest first; none for somebody not sharing. */
  meetings(): Promise<ReadableMeeting[]>;
  /** Empty when there is nothing the person may read of that meeting. */
  transcript(meeting_id: string): Promise<StoredLine[]>;
  /** Kept with the line, and gone with it. */
  cacheTranslation(
    meeting_id: string,
    segment_id: string,
    target: Language,
    translation: string,
  ): Promise<void>;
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

  /** The consent that stands, else the one withdrawn last. */
  async function consent(tx: Tx): Promise<SharedTranscriptConsent> {
    const found = await tx.query<{ text_version: string; since: Date; withdrawn_at: Date | null }>(
      `SELECT text_version, consented_at AS since, withdrawn_at FROM transcript_consents
        WHERE user_id = $1 ORDER BY withdrawn_at DESC NULLS FIRST LIMIT 1`,
      [own.user_id],
    );
    const last = found.rows[0];
    return {
      kind: "shared_transcript",
      granted: last !== undefined && last.withdrawn_at === null,
      at: (last?.withdrawn_at ?? last?.since)?.toISOString() ?? null,
      text_version: last?.text_version ?? null,
      current_text_version: TRANSCRIPT_CONSENT_VERSION,
    };
  }

  return {
    transcriptConsent: () => run(consent),

    setTranscriptConsent: (granted) =>
      run(async (tx) => {
        await tx.query("SELECT ignis_transcript_consent($1, $2, $3)", [
          newUuid(),
          granted,
          TRANSCRIPT_CONSENT_VERSION,
        ]);
        return consent(tx);
      }),

    shareLine: (session_id, line) =>
      run(async (tx) => {
        const found = await tx.query(
          "SELECT ignis_share_line($1, $2, $3, $4, $5, $6, $7, $8, $9) AS kept",
          [
            ...place(session_id, line),
            line.text,
            await sharedDays(tx),
            TRANSCRIPT_CONSENT_VERSION,
            JSON.stringify(line.spans ?? []),
          ],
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

    meetings: () =>
      run(async (tx) => {
        const found = await tx.query("SELECT * FROM ignis_my_meetings()");
        return found.rows.map((row) => ({
          meeting_id: row.meeting_id,
          started_at: row.started_at.toISOString(),
          ended_at: row.ended_at.toISOString(),
          participants: row.participants,
        }));
      }),

    transcript: (meeting_id) =>
      run(async (tx) => {
        const found = await tx.query("SELECT * FROM ignis_transcript($1)", [
          uuid(meeting_id, "meeting_id"),
        ]);
        return found.rows.map(({ body, at, expires_at, ...row }) => ({
          ...(row as Omit<StoredLine, "text" | "at" | "expires_at">),
          text: body,
          at: at.toISOString(),
          expires_at: expires_at.toISOString(),
        }));
      }),

    cacheTranslation: (meeting_id, segment_id, target, translation) =>
      run(async (tx) => {
        await tx.query("SELECT ignis_cache_translation($1, $2, $3, $4)", [
          uuid(meeting_id, "meeting_id"),
          uuid(segment_id, "segment_id"),
          target,
          translation,
        ]);
      }),
  };
}
