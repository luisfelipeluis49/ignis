// Inviting a guest (D-054): any member, any email domain. The server refuses guests themselves.
import type { Language } from "@ignis/contracts";
import { LanguageSelect } from "@ignis/ui";
import { type FormEvent, useState } from "react";
import type { Api } from "../api.ts";
import { useAction } from "../hooks.ts";
import { Failure, Field } from "../parts.tsx";
import { fill, type Text } from "../text.ts";

export function Guests(props: { api: Api; t: Text }) {
  const { api, t } = props;
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [native, setNative] = useState<Language>("en");
  const [learning, setLearning] = useState<Language>("pt-BR");
  const [missing, setMissing] = useState(false);
  const [added, setAdded] = useState<string | null>(null);
  const { busy, error, run } = useAction();

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const incomplete = !email.trim() || !name.trim();
    setMissing(incomplete);
    setAdded(null);
    if (incomplete) return;
    await run(async () => {
      await api.addGuest({
        email: email.trim(),
        display_name: name.trim(),
        native_language: native,
        learning_language: learning,
      });
      setAdded(name.trim());
      setEmail("");
      setName("");
    });
  };

  return (
    <form className="card" data-form="guest" onSubmit={submit} noValidate>
      <h2>{t.addGuest}</h2>
      <p className="hint">{t.guestAbout}</p>
      <Field label={t.email} name="email" type="email" value={email} onChange={setEmail} />
      <Field label={t.displayName} name="display_name" value={name} onChange={setName} />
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
      {missing && <p role="alert">{t.required}</p>}
      <Failure t={t} code={error} />
      {added && <p role="status">{fill(t.guestAdded, "name", added)}</p>}
      <button type="submit" className="primary" disabled={busy}>
        {t.add}
      </button>
    </form>
  );
}
