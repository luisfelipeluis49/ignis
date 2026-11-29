// UI text, keyed by language code. A new language is a new data file and one line here (7.10).
import type { ErrorBody, Language } from "@ignis/contracts";
import { KNOWN_ERROR_CODES, type KnownErrorCode } from "../bridge.ts";
import en from "./en.json";
import es419 from "./es-419.json";
import ptBR from "./pt-BR.json";

export type UiLanguage = Language;
export type Messages = typeof en;

export const MESSAGES: Record<UiLanguage, Messages> = { en, "pt-BR": ptBR, "es-419": es419 };
export const UI_LANGUAGES = Object.keys(MESSAGES) as UiLanguage[];

export function preferredLanguage(languages: readonly string[]): UiLanguage {
  for (const tag of languages) {
    const primary = tag.toLowerCase().split("-")[0];
    if (primary === "pt") return "pt-BR";
    if (primary === "es") return "es-419";
    if (primary === "en") return "en";
  }
  return "en";
}

/**
 * The line to paste into the meeting chat: in the person's language and in English (F1), once when
 * that language is English. It says an AI assistant is on (8.1), and when the person shares, that
 * their words are shared as text (D-087). Wording: legal review needed.
 */
export function chatNotice(language: UiLanguage, sharing: boolean): string {
  const key = sharing ? "noticeSharing" : "notice";
  const own = MESSAGES[language][key];
  return language === "en" ? own : `${own} / ${MESSAGES.en[key]}`;
}

const isKnown = (code: string): code is KnownErrorCode =>
  (KNOWN_ERROR_CODES as readonly string[]).includes(code);

/** The server's own message is never shown: it is English and written for developers. */
export function errorText(messages: Messages, error: ErrorBody): string {
  if (isKnown(error.code)) return messages[`error_${error.code}`];
  return messages.error_unknown.replace("{code}", () => error.code.slice(0, 40));
}
