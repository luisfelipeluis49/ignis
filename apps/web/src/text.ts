// UI text: the shared strings of @ignis/ui and the web app's own, keyed by language (7.10).
import { errorText, MESSAGES, type Messages, type UiLanguage } from "@ignis/ui";
import en from "./i18n/en.json";
import es419 from "./i18n/es-419.json";
import ptBR from "./i18n/pt-BR.json";

export type Text = Messages & typeof en;

const OWN: Record<UiLanguage, typeof en> = { en, "pt-BR": ptBR, "es-419": es419 };

export const TEXT: Record<UiLanguage, Text> = {
  en: { ...MESSAGES.en, ...OWN.en },
  "pt-BR": { ...MESSAGES["pt-BR"], ...OWN["pt-BR"] },
  "es-419": { ...MESSAGES["es-419"], ...OWN["es-419"] },
};

export function failureText(t: Text, code: string): string {
  const own = (t as Record<string, string>)[`error_${code}`];
  return own ?? errorText(t, { code, message: "" });
}

export const fill = (text: string, name: string, value: string | number): string =>
  text.replace(`{${name}}`, () => String(value));
