// Rooms and their devices (admins, D-058, D-061). The server refuses anyone else.
import type { Profile, Room, RoomUpdateRequest } from "@ignis/contracts";
import { type FormEvent, useCallback, useState } from "react";
import type { Api } from "../api.ts";
import { useAction, useLoad } from "../hooks.ts";
import { joinLink } from "../join.ts";
import { Failure, Field, Select } from "../parts.tsx";
import { fill, type Text } from "../text.ts";

const profiles = (t: Text) =>
  [
    ["team", t.profile_team],
    ["boardroom", t.profile_boardroom],
  ] as const satisfies readonly (readonly [Profile, string])[];

function AddRoom(props: { api: Api; t: Text; onAdded: () => void }) {
  const { api, t } = props;
  const [name, setName] = useState("");
  const [missing, setMissing] = useState(false);
  const { busy, error, run } = useAction();

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setMissing(!name.trim());
    if (!name.trim()) return;
    const added = await run(async () => {
      await api.addRoom({ name: name.trim() });
    });
    if (!added) return;
    setName("");
    props.onAdded();
  };

  return (
    <form className="card" data-form="room" onSubmit={submit} noValidate>
      <h2>{t.addRoom}</h2>
      <Field label={t.roomName} name="room_name" value={name} onChange={setName} />
      {missing && <p role="alert">{t.required}</p>}
      <Failure t={t} code={error} />
      <button type="submit" className="primary" disabled={busy}>
        {t.add}
      </button>
    </form>
  );
}

function Check(props: {
  label: string;
  name: string;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="row">
      <input
        type="checkbox"
        name={props.name}
        checked={props.checked}
        disabled={props.disabled}
        onChange={(event) => props.onChange(event.target.checked)}
      />
      {props.label}
    </label>
  );
}

function RoomRow(props: { api: Api; t: Text; room: Room; onChanged: (room: Room) => void }) {
  const { api, t, room, onChanged } = props;
  const [code, setCode] = useState("");
  const [asking, setAsking] = useState(false);
  const { busy, error, run } = useAction();

  // The server's room replaces this one: it may change more than was asked (6.2).
  const change = (to: RoomUpdateRequest) =>
    run(async () => onChanged(await api.updateRoom(room.room_id, to)));

  const pair = (event: FormEvent) => {
    event.preventDefault();
    if (!code.trim()) return;
    run(async () => {
      const paired = await api.pairRoom({ room_id: room.room_id, pairing_code: code.trim() });
      setCode("");
      onChanged({ ...room, device_id: paired.device_id });
    });
  };

  const revoke = (device_id: string) =>
    run(async () => {
      await api.revokeDevice(device_id);
      setAsking(false);
      onChanged({ ...room, device_id: null });
    });

  return (
    <li className="card" data-testid="room">
      <strong>{room.name}</strong>
      <span className="hint">
        {t.joinCode}: {room.join_code}
      </span>
      <span className="hint">
        {t.joinLinkLabel}: {joinLink(window.location.origin, room.join_code)}
      </span>
      <Select
        label={fill(t.profileOf, "name", room.name)}
        name="room_profile"
        value={room.profile}
        options={profiles(t)}
        disabled={busy}
        onChange={(profile) => change({ profile })}
      />
      <Check
        label={t.interpreterAllowed}
        name="interpreter_allowed"
        checked={room.interpreter_allowed}
        disabled={busy || room.profile !== "boardroom"}
        onChange={(interpreter_allowed) => change({ interpreter_allowed })}
      />
      <Check
        label={t.greetingOn}
        name="greeting_on"
        checked={room.greeting_on}
        disabled={busy || room.profile !== "team"}
        onChange={(greeting_on) => change({ greeting_on })}
      />
      {error === "not_found" ? (
        <p role="alert">{t.pairingRefused}</p>
      ) : (
        <Failure t={t} code={error} />
      )}
      {room.device_id === null ? (
        <form data-form="pair" onSubmit={pair} noValidate>
          <Field label={t.pairingCode} name="pairing_code" value={code} onChange={setCode} />
          <button type="submit" disabled={busy}>
            {t.pair}
          </button>
        </form>
      ) : asking ? (
        <div className="row">
          <span>{fill(t.revokeConfirm, "name", room.name)}</span>
          <button
            type="button"
            className="primary"
            data-action="revoke-yes"
            disabled={busy}
            onClick={() => revoke(room.device_id as string)}
          >
            {t.revoke}
          </button>
          <button type="button" onClick={() => setAsking(false)}>
            {t.cancel}
          </button>
        </div>
      ) : (
        <div className="row">
          <span>{t.devicePaired}</span>
          <button type="button" data-action="revoke" onClick={() => setAsking(true)}>
            {t.revoke}
          </button>
        </div>
      )}
    </li>
  );
}

export function Rooms(props: { api: Api; t: Text }) {
  const { api, t } = props;
  const { data, setData, error, reload } = useLoad(useCallback(() => api.rooms(), [api]));
  const replace = (next: Room) =>
    setData(
      (list) =>
        list && { items: list.items.map((old) => (old.room_id === next.room_id ? next : old)) },
    );

  return (
    <>
      <AddRoom api={api} t={t} onAdded={reload} />
      <Failure t={t} code={error} onRetry={reload} />
      {!data && !error && <p className="hint">{t.loading}</p>}
      {data?.items.length === 0 && <p className="hint">{t.noRooms}</p>}
      <ul className="rows">
        {data?.items.map((room) => (
          <RoomRow key={room.room_id} api={api} t={t} room={room} onChanged={replace} />
        ))}
      </ul>
    </>
  );
}
