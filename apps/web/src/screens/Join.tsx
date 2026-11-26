// Join a room from a phone (AGENTS.md F15, D-052, D-053): only on the person's own tap.
import { Cards } from "@ignis/ui";
import { type FormEvent, useEffect, useReducer, useRef, useState } from "react";
import type { Api } from "../api.ts";
import { useAction, useWakeLock } from "../hooks.ts";
import { forgetJoinCode } from "../join.ts";
import { Failure, Field } from "../parts.tsx";
import {
  browserRoomSocket,
  connectRoom,
  JOINING,
  type OpenRoomSocket,
  type RoomConnection,
  roomReducer,
} from "../room.ts";
import type { Text } from "../text.ts";

export interface JoinProps {
  api: Api;
  t: Text;
  /** From the room's link. */
  code: string | null;
  token: () => string | null;
  /** The browser's WebSocket unless given (room.ts). */
  open: OpenRoomSocket | undefined;
}

export function Join(props: JoinProps) {
  const { api, t, open = browserRoomSocket } = props;
  const [code, setCode] = useState(props.code ?? "");
  const [missing, setMissing] = useState(false);
  const [joined, setJoined] = useState(false);
  const [room, dispatch] = useReducer(roomReducer, JOINING);
  const connection = useRef<RoomConnection | null>(null);
  const mounted = useRef(true);
  /** The join request the server is holding. */
  const waiting = useRef<AbortController | null>(null);
  const { busy, error, run } = useAction();
  const live = joined && (room.phase === "connecting" || room.phase === "active");
  const awake = useWakeLock(live);

  // A second link opened in the same tab.
  useEffect(() => {
    if (props.code) setCode(props.code);
  }, [props.code]);

  // Going elsewhere in the app, or signing out, leaves the room.
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      waiting.current?.abort();
      connection.current?.leave();
    };
  }, []);

  const timed = room.panel.cards.length + room.panel.suggestions.length > 0;
  useEffect(() => {
    if (!timed) return;
    const timer = setInterval(
      () => dispatch({ type: "panel", action: { type: "expire", now: Date.now() } }),
      250,
    );
    return () => clearInterval(timer);
  }, [timed]);

  const join = (event?: FormEvent) => {
    event?.preventDefault();
    setMissing(!code.trim());
    if (!code.trim()) return;
    run(async () => {
      waiting.current = new AbortController();
      const created = await api.joinRoom(code.trim(), waiting.current.signal);
      const token = props.token();
      if (!mounted.current || !token) return;
      forgetJoinCode();
      connection.current?.leave();
      dispatch({ type: "join" });
      setJoined(true);
      connection.current = connectRoom({ created, token, version: "web", open, dispatch });
    });
  };

  const leave = () => {
    connection.current?.leave();
    connection.current = null;
    setJoined(false);
  };

  if (!live) {
    return (
      <form className="card" data-form="join" onSubmit={join} noValidate>
        <h2>{t.joinTitle}</h2>
        <p>{t.joinAbout}</p>
        {joined && <p role="alert">{room.phase === "lost" ? t.roomLost : t.roomEnded}</p>}
        <Field label={t.joinCode} name="join_code" value={code} onChange={setCode} />
        {missing && <p role="alert">{t.required}</p>}
        {/* A code nobody has is the only thing this route does not find. */}
        {error === "not_found" ? (
          <p role="alert">{t.unknownCode}</p>
        ) : (
          <Failure t={t} code={error} {...(error === "not_admitted" ? { onRetry: join } : {})} />
        )}
        {busy && <p role="status">{t.askForButton}</p>}
        <button type="submit" className="primary" disabled={busy}>
          {t.join}
        </button>
      </form>
    );
  }

  return (
    <>
      <section className="card" data-testid="room">
        <h2>{room.phase === "active" ? t.inRoom : t.joining}</h2>
        <p className="hint">{t.inRoomAbout}</p>
        {!awake && <p className="hint">{t.keepAwake}</p>}
        <p data-testid="seat">{room.seat?.bound ? t.seatBound : t.seatFree}</p>
        <Failure t={t} code={room.error} />
        <button
          type="button"
          className="primary"
          data-action="claim"
          disabled={room.phase !== "active"}
          onClick={() => connection.current?.claim()}
        >
          {t.thisIsMe}
        </button>
        <button type="button" data-action="leave" onClick={leave}>
          {t.leaveRoom}
        </button>
      </section>
      <Cards
        messages={t}
        cards={room.panel.cards}
        suggestions={room.panel.suggestions}
        onAnswer={(id, verdict) => connection.current?.answer(id, verdict)}
      />
    </>
  );
}
