// Reading the shared transcript on the web (D-016, D-070, D-071, D-078, M8-formats). Who may read
// is decided by the database; anything else does not exist. It holds lines, spans and translations
// only: no hint, practice or word card is read here. What it handles is what people said: never
// log it.
import type { Language, MeetingsPage, SharedTranscript } from "@ignis/contracts";
import { isUuid } from "../ids.ts";
import { entryKey, type PragmaticEntry } from "../intelligence/pragmatics.ts";
import { shownSpans } from "../intelligence/spans.ts";
import { errorCode, type Log } from "../log.ts";
import type { ModelPort } from "../models/types.ts";
import type { Storage, StoredLine } from "../storage/index.ts";
import type { Caller } from "./auth.ts";
import { page } from "./me.ts";
import { type RateLimiter, rateKey } from "./ratelimit.ts";

const TARGETS: readonly string[] = ["en", "pt-BR", "es-419"];
export const NOT_SHARING = "Someone who isn't sharing spoke";
/** Model calls a person may cause per window. What is cached costs none. */
export const TRANSLATIONS_PER_WINDOW = 600;
/** Per request: the rest comes with the next one. */
const PER_REQUEST = 100;
const AT_ONCE = 8;
const CALL_MS = 5000;
/** No further call is started after this long. */
const BUDGET_MS = 8000;

export interface TranscriptOptions {
  /** The judge model (10.3); without it nothing new is translated. */
  model: Pick<ModelPort, "translate"> | undefined;
  limiter: RateLimiter;
  signingKey: string;
  pageSize?: number | undefined;
  log: Log;
  /** The approved catalogue: a culture span of any other entry is not answered. */
  pragmatics: readonly PragmaticEntry[];
}

export function transcriptRoutes(storage: Storage, options: TranscriptOptions) {
  const { model, limiter, log } = options;
  const culture = new Set(options.pragmatics.map(entryKey));

  /** Translates and keeps what is missing. False: the person may cause no call for now. */
  async function translate(
    caller: Caller,
    meeting_id: string,
    lines: StoredLine[],
    target: Language,
  ): Promise<boolean> {
    const missing = lines
      .filter((l) => l.user_id && l.language !== target && l.translations[target] === undefined)
      .slice(0, PER_REQUEST);
    if (!model || !missing.length) return true;
    const key = rateKey(options.signingKey, "translate", caller.identity.user_id);
    const repository = storage.forPrivacy(caller.identity);
    const until = Date.now() + BUDGET_MS;
    let next = 0;
    let calls = 0;
    let limited = false;
    const work = async () => {
      while (!limited && next < missing.length && Date.now() < until) {
        const line = missing[next++] as StoredLine;
        if (!(await limiter.take(key, TRANSLATIONS_PER_WINDOW))) {
          limited = true;
          return;
        }
        calls++;
        const { segment_id, text, language } = line;
        try {
          const found = await model.translate(
            { segment_id, text, language, languages: [language, target] },
            CALL_MS,
          );
          if (found) await repository.cacheTranslation(meeting_id, segment_id, target, found);
        } catch (error) {
          log("translate_failed", { segment_id, code: errorCode(error) });
        }
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, work));
    return calls > 0 || !limited;
  }

  return {
    /** The status that refuses, or the body. */
    async meetings(caller: Caller, query: URLSearchParams): Promise<MeetingsPage | number> {
      const all = await storage.forPrivacy(caller.identity).meetings();
      const found = page(all, (m) => m.meeting_id, query.get("cursor"), options.pageSize ?? 50);
      if (!found) return 400;
      // Titles are never kept.
      return { ...found, items: found.items.map((m) => ({ ...m, title: null })) };
    },

    async transcript(
      caller: Caller,
      id: string,
      query: URLSearchParams,
    ): Promise<SharedTranscript | number> {
      const target = query.get("translate");
      if (target !== null && !TARGETS.includes(target)) return 400;
      if (!isUuid(id)) return 404;
      const repository = storage.forPrivacy(caller.identity);
      let lines = await repository.transcript(id);
      if (!lines.length) return 404;
      if (target !== null) {
        if (!(await translate(caller, id, lines, target as Language))) return 429;
        // Read again: a line taken back meanwhile is not answered with.
        lines = await repository.transcript(id);
        if (!lines.length) return 404;
      }
      return {
        meeting_id: id.toLowerCase(),
        expires_at: lines
          .map((l) => l.expires_at)
          .sort()
          .at(-1) as string,
        lines: lines.map((l) => ({
          segment_id: l.segment_id,
          speaker: { user_id: l.user_id, label: l.display_name ?? NOT_SHARING },
          text: l.text,
          language: l.language,
          at: l.at,
          spans: shownSpans(l.spans, (target ?? "en") as Language, culture),
          translation: target === null ? null : (l.translations[target as Language] ?? null),
        })),
      };
    },
  };
}
