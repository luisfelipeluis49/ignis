// A person's own words, reports and digest (AGENTS.md 13.5; reply formats of D-012). Whose they
// are comes from the token and from nothing else: there is no way to name another person, an
// admin is only another user, and the database enforces the same.
import {
  type ConsentUpdateRequest,
  type Language,
  LEARNING_STATES,
  type LearningState,
  validateConsentUpdateRequest,
} from "@ignis/contracts";
import type { Identity } from "../auth.ts";
import { TRANSCRIPT_CONSENT_VERSION } from "../consent-text.ts";
import { isUuid } from "../ids.ts";
import { toLearningEvent } from "../memory/index.ts";
import type { Storage } from "../storage/index.ts";
import { digest, isoWeek, weekRange } from "../workers/digest.ts";

export const PAGE_SIZE = 50;
/** Reads of a guest's lines per person per window (D-091). */
export const LINE_READS_PER_WINDOW = 600;

const STALE_CONSENT = {
  status: 409,
  code: "stale_consent_text",
  message: "the consent wording has changed: read it again",
} as const;

/** The cursor is opaque to clients: the id of the last item they were given. */
const cursorOf = (id: string): string => Buffer.from(id).toString("base64url");

/** Newest first, `PAGE_SIZE` at a time. Null for a cursor we did not make. */
export function page<T>(
  all: readonly T[],
  id: (item: T) => string,
  cursor: string | null,
  size: number,
  wanted: (item: T) => boolean = () => true,
): { items: T[]; next_cursor: string | null } | null {
  let rest = all;
  if (cursor !== null) {
    const last = Buffer.from(cursor, "base64url").toString();
    if (!isUuid(last)) return null;
    const at = all.findIndex((item) => id(item) === last);
    // Gone (reports expire from the old end): nothing follows it.
    rest = at < 0 ? [] : all.slice(at + 1);
  }
  const matching = rest.filter(wanted);
  const items = matching.slice(0, size);
  const last = items.at(-1);
  return { items, next_cursor: matching.length > size && last ? cursorOf(id(last)) : null };
}

/** Each answers with the status that refuses, or the body. */
export function meRoutes(storage: Storage, size = PAGE_SIZE) {
  return {
    /** D-083: what the person chose last, and the wording in force. */
    sharedTranscriptConsent(identity: Identity) {
      return storage.forPrivacy(identity).transcriptConsent();
    },

    /**
     * D-069: the person's own consent to the shared transcript, given or taken back. Agreeing
     * names the wording the person saw, and another one records nothing (D-083). Withdrawing is
     * accepted whatever wording it names: a page left open must not keep somebody sharing.
     */
    async setSharedTranscriptConsent(identity: Identity, body: unknown) {
      if (!validateConsentUpdateRequest(body)) return 422;
      const { granted, text_version } = body as ConsentUpdateRequest;
      if (granted && text_version !== TRANSCRIPT_CONSENT_VERSION) return STALE_CONSENT;
      return storage.forPrivacy(identity).setTranscriptConsent(granted);
    },

    async words(identity: Identity, query: URLSearchParams) {
      const state = query.get("state");
      if (state !== null && !LEARNING_STATES.includes(state as LearningState)) return 400;
      // All of them, so that a cursor stays valid when its word changes state.
      const cards = await storage.forUser(identity).cards();
      const found = page(
        cards,
        (card) => card.learning_event_id,
        query.get("cursor"),
        size,
        (card) => state === null || card.learning_state === state,
      );
      return found ? { ...found, items: found.items.map(toLearningEvent) } : 400;
    },

    /** D-091: a guest's own kept sentences. The route refuses everybody else. */
    async lines(identity: Identity, query: URLSearchParams) {
      const lines = await storage.forUser(identity).guestLines();
      return page(lines, (line) => line.segment_id, query.get("cursor"), size) ?? 400;
    },

    async reports(identity: Identity, query: URLSearchParams) {
      const reports = await storage.forUser(identity).reports();
      return page(reports, (report) => report.report_id, query.get("cursor"), size) ?? 400;
    },

    async report(identity: Identity, id: string) {
      // Someone else's report does not exist for this person.
      if (!isUuid(id)) return 404;
      return (await storage.forUser(identity).report(id)) ?? 404;
    },

    async digest(identity: Identity, query: URLSearchParams, native_language: Language) {
      const week = query.get("week") ?? isoWeek(new Date());
      const range = weekRange(week);
      if (!range) return 400;
      const repository = storage.forUser(identity);
      const [cards, moments, reports] = await Promise.all([
        repository.cards(),
        repository.moments({ since: new Date(range.start) }),
        repository.reports(),
      ]);
      return digest({ week, range, cards, moments, reports, native_language });
    },
  };
}
