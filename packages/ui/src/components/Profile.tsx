// The person's own name and languages (D-036), shared by the desktop panel and the web app.
import type { Language, Me, MeUpdateRequest } from "@ignis/contracts";
import { type FormEvent, useState } from "react";
import type { Messages } from "../i18n/index.ts";

/** The languages Ignis currently offers (7.10). Any other value stays selectable. */
const OFFERED: readonly Language[] = ["en", "pt-BR", "es-419"];

export function languageOptions(current?: Language): readonly Language[] {
  return current && !OFFERED.includes(current) ? [...OFFERED, current] : OFFERED;
}

export function LanguageSelect(props: {
  messages: Messages;
  label: string;
  name: string;
  value: Language;
  onChange: (value: Language) => void;
}) {
  return (
    <label>
      {props.label}
      <select
        name={props.name}
        value={props.value}
        onChange={(event) => props.onChange(event.target.value as Language)}
      >
        {languageOptions(props.value).map((code) => (
          <option key={code} value={code}>
            {props.messages[`lang_${code}`]}
          </option>
        ))}
      </select>
    </label>
  );
}

export function Profile(props: {
  messages: Messages;
  me: Me;
  busy: boolean;
  saved: boolean;
  onSave: (change: MeUpdateRequest) => void;
}) {
  const { messages: t, me } = props;
  const [name, setName] = useState(me.display_name);
  const [native, setNative] = useState(me.native_language);
  const [learning, setLearning] = useState(me.learning_language);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) return;
    props.onSave({
      display_name: name.trim(),
      native_language: native,
      learning_language: learning,
    });
  };

  return (
    <form className="card" data-form="profile" onSubmit={submit} noValidate>
      <h2>{t.profileTitle}</h2>
      <p className="hint">{me.email}</p>
      <label>
        {t.displayName}
        <input name="display_name" value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <LanguageSelect
        messages={t}
        label={t.nativeLanguage}
        name="native_language"
        value={native}
        onChange={setNative}
      />
      <LanguageSelect
        messages={t}
        label={t.learningLanguage}
        name="learning_language"
        value={learning}
        onChange={setLearning}
      />
      <button type="submit" className="primary" disabled={props.busy || !name.trim()}>
        {t.save}
      </button>
      <output className="hint">{props.saved ? t.saved : ""}</output>
    </form>
  );
}
