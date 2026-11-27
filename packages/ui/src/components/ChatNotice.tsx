import { useState } from "react";
import { chatNotice, MESSAGES, type UiLanguage } from "../i18n/index.ts";

export function ChatNotice(props: { language: UiLanguage; sharing: boolean }) {
  const t = MESSAGES[props.language];
  const text = chatNotice(props.language, props.sharing);
  /** The text last copied or refused, so that a language switch resets the message. */
  const [result, setResult] = useState<{ text: string; ok: boolean } | null>(null);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setResult({ text, ok: true });
    } catch {
      setResult({ text, ok: false });
    }
  };

  return (
    <section className="card">
      <h2>{t.noticeTitle}</h2>
      <p className="notice" data-testid="notice">
        {text}
      </p>
      <div className="row">
        <button type="button" data-action="copy" onClick={copy}>
          {t.copy}
        </button>
        <output className="hint">
          {result?.text === text ? (result.ok ? t.copied : t.copyFailed) : ""}
        </output>
      </div>
    </section>
  );
}
