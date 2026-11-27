// Members (admins, D-037, D-043). The server refuses anyone else, whatever is shown here.
import type { Language, Member, Role } from "@ignis/contracts";
import { LanguageSelect } from "@ignis/ui";
import { type FormEvent, useCallback, useState } from "react";
import type { Api } from "../api.ts";
import { useAction, useLoad } from "../hooks.ts";
import { Failure, Field, Select } from "../parts.tsx";
import { fill, type Text } from "../text.ts";
import { DeleteMemberData } from "./MyData.tsx";

const roles = (t: Text) =>
  [
    ["member", t.role_member],
    ["admin", t.role_admin],
  ] as const;

function AddMember(props: { api: Api; t: Text; onAdded: () => void }) {
  const { api, t } = props;
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState<Role>("member");
  const [native, setNative] = useState<Language>("pt-BR");
  const [learning, setLearning] = useState<Language>("en");
  const [team, setTeam] = useState("");
  const [missing, setMissing] = useState(false);
  const { busy, error, run } = useAction();

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const incomplete = !email.trim() || !name.trim();
    setMissing(incomplete);
    if (incomplete) return;
    const added = await run(async () => {
      await api.addMember({
        email: email.trim(),
        display_name: name.trim(),
        role,
        native_language: native,
        learning_language: learning,
        ...(team.trim() ? { team: team.trim() } : {}),
      });
    });
    if (!added) return;
    setEmail("");
    setName("");
    setTeam("");
    props.onAdded();
  };

  return (
    <form className="card" data-form="member" onSubmit={submit} noValidate>
      <h2>{t.addMember}</h2>
      <Field label={t.email} name="email" type="email" value={email} onChange={setEmail} />
      <Field label={t.displayName} name="display_name" value={name} onChange={setName} />
      <Select label={t.role} name="role" value={role} options={roles(t)} onChange={setRole} />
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
      <Field label={t.team} name="team" value={team} onChange={setTeam} />
      {missing && <p role="alert">{t.required}</p>}
      <Failure t={t} code={error} />
      <button type="submit" className="primary" disabled={busy}>
        {t.add}
      </button>
    </form>
  );
}

export function Members(props: { api: Api; t: Text; selfId: string; onSelfChanged: () => void }) {
  const { api, t } = props;
  const { data, setData, error, reload } = useLoad(useCallback(() => api.members(null), [api]));
  const action = useAction();
  const [asking, setAsking] = useState<string | null>(null);

  const change = (member: Member, to: { role?: Role; status?: Member["status"] }) =>
    action.run(async () => {
      const next = await api.updateMember(member.user_id, to);
      setData(
        (page) =>
          page && {
            ...page,
            items: page.items.map((old) => (old.user_id === next.user_id ? next : old)),
          },
      );
      setAsking(null);
      if (member.user_id === props.selfId) props.onSelfChanged();
    });

  const more = (cursor: string) =>
    action.run(async () => {
      const next = await api.members(cursor);
      setData((page) => page && { ...next, items: [...page.items, ...next.items] });
    });

  return (
    <>
      <AddMember api={api} t={t} onAdded={reload} />
      <Failure t={t} code={error} onRetry={reload} />
      <Failure t={t} code={action.error} />
      {!data && !error && <p className="hint">{t.loading}</p>}
      <ul className="rows">
        {data?.items.map((member) => (
          <li key={member.user_id} className="card" data-testid="member">
            <strong>{member.display_name}</strong>
            <span className="hint">
              {member.email}
              {member.team ? ` · ${member.team}` : ""} · {t[`status_${member.status}`]}
            </span>
            <Select
              label={fill(t.roleOf, "name", member.display_name)}
              name="role"
              value={member.role}
              // A guest stays one unless made a member; nobody is made a guest here (D-054).
              options={
                member.role === "guest" ? [["guest", t.role_guest] as const, ...roles(t)] : roles(t)
              }
              disabled={action.busy}
              onChange={(role) => change(member, { role })}
            />
            {member.status === "deactivated" ? (
              <button
                type="button"
                data-action="reactivate"
                disabled={action.busy}
                onClick={() => change(member, { status: "active" })}
              >
                {t.reactivate}
              </button>
            ) : asking === member.user_id ? (
              <div className="row">
                <span>{fill(t.deactivateConfirm, "name", member.display_name)}</span>
                <button
                  type="button"
                  className="primary"
                  data-action="deactivate-yes"
                  disabled={action.busy}
                  onClick={() => change(member, { status: "deactivated" })}
                >
                  {t.deactivate}
                </button>
                <button type="button" onClick={() => setAsking(null)}>
                  {t.cancel}
                </button>
              </div>
            ) : (
              <button
                type="button"
                data-action="deactivate"
                onClick={() => setAsking(member.user_id)}
              >
                {t.deactivate}
              </button>
            )}
            {/* One's own data is deleted under "My data". */}
            {member.user_id !== props.selfId && (
              <DeleteMemberData api={api} t={t} member={member} />
            )}
          </li>
        ))}
      </ul>
      {data?.next_cursor && (
        <button
          type="button"
          data-action="more"
          disabled={action.busy}
          onClick={() => more(data.next_cursor as string)}
        >
          {t.loadMore}
        </button>
      )}
    </>
  );
}
