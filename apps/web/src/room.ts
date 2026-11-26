// A phone in a room's meeting (AGENTS.md F15, 13.1, 13.2). It sends no audio. It shows its own
// cards only: lines and translations, which hold what others said, are dropped unread.
// A web page cannot set an Authorization header: the token goes as a subprotocol (13.1, D-063).
import {
  type ClientMessage,
  type FeedbackVerdict,
  type MeetingSessionCreated,
  type SeatStatePayload,
  validateServerEvent,
} from "@ignis/contracts";
import { IDLE_CAPTURE, INITIAL_STATE, type PanelAction, type PanelState, reduce } from "@ignis/ui";

export interface RoomSocket {
  send(data: string): void;
  close(): void;
}

export interface RoomSocketEvents {
  open(): void;
  message(data: string): void;
  closed(): void;
}

export type OpenRoomSocket = (
  stream_url: string,
  token: string,
  events: RoomSocketEvents,
) => RoomSocket;

export const browserRoomSocket: OpenRoomSocket = (stream_url, token, events) => {
  const socket = new WebSocket(stream_url, ["ignis.v1", `ignis.token.${token}`]);
  socket.onopen = () => events.open();
  socket.onmessage = ({ data }) => {
    if (typeof data === "string") events.message(data);
  };
  socket.onclose = () => events.closed();
  return {
    send: (data) => socket.send(data),
    close: () => socket.close(),
  };
};

export interface RoomState {
  /** `ended`: the meeting is over. `lost`: the connection is, and joining again may work. */
  phase: "connecting" | "active" | "ended" | "lost";
  /** The cards, under the desktop panel's own rules (7.6). */
  panel: PanelState;
  /** Null until the server has said. */
  seat: SeatStatePayload | null;
  error: string | null;
}

export const JOINING: RoomState = {
  phase: "connecting",
  panel: reduce(INITIAL_STATE, {
    type: "capture",
    capture: { ...IDLE_CAPTURE, phase: "active" },
  }),
  seat: null,
  error: null,
};

export type RoomAction =
  /** A new join. */
  | { type: "join" }
  | { type: "panel"; action: PanelAction }
  | { type: "phase"; phase: RoomState["phase"] }
  | { type: "seat"; seat: SeatStatePayload }
  | { type: "error"; code: string | null };

export function roomReducer(state: RoomState, action: RoomAction): RoomState {
  switch (action.type) {
    case "join":
      return JOINING;
    case "panel":
      return { ...state, panel: reduce(state.panel, action.action) };
    case "phase":
      // Nothing of the meeting stays on screen after it (8.4).
      return action.phase === "ended" || action.phase === "lost"
        ? { ...JOINING, phase: action.phase }
        : { ...state, phase: action.phase };
    case "seat":
      return { ...state, seat: action.seat };
    case "error":
      return { ...state, error: action.code };
  }
}

export function connectRoom(options: {
  created: MeetingSessionCreated;
  token: string;
  version: string;
  open: OpenRoomSocket;
  dispatch: (action: RoomAction) => void;
}) {
  const { created, dispatch } = options;
  let ready = false;
  let over = false;
  let seq = 0;
  let socket: RoomSocket | null = null;

  const send = (message: ClientMessage) => {
    if (ready && !over) socket?.send(JSON.stringify(message));
  };

  const finish = (phase: "ended" | "lost" | null) => {
    if (over) return;
    over = true;
    socket?.close();
    if (phase) dispatch({ type: "phase", phase });
  };

  const panel = (action: PanelAction) => dispatch({ type: "panel", action });

  const receive = (raw: string) => {
    if (over) return;
    let event: unknown;
    try {
      event = JSON.parse(raw);
    } catch {
      return;
    }
    if (!validateServerEvent(event) || event.seq <= seq) return;
    seq = event.seq;
    const now = Date.now();
    switch (event.type) {
      case "session.state":
        if (event.payload.status === "stopped") finish("ended");
        else dispatch({ type: "phase", phase: "active" });
        return;
      case "card.shown":
        return panel({ type: "card", event, now });
      case "suggestion.shown":
        return panel({ type: "suggestion", event, now });
      case "card.cleared":
        return panel({ type: "card_cleared", cleared: event.payload });
      case "seat.state":
        return dispatch({ type: "seat", seat: event.payload });
      case "error":
        return dispatch({ type: "error", code: event.payload.code });
    }
  };

  socket = options.open(created.stream_url, options.token, {
    open: () => {
      ready = true;
      send({
        type: "session.start",
        mode: "meeting",
        profile: created.profile,
        meeting_hint: { calendar_event_id: null, join_code: null },
        sources: [],
        client: { kind: "phone", version: options.version, os: "web" },
      });
    },
    message: receive,
    closed: () => finish("lost"),
  });

  return {
    claim(): void {
      dispatch({ type: "error", code: null });
      send({ type: "seat.claim" });
    },
    answer(intervention_id: string, verdict: FeedbackVerdict): void {
      send({ type: "card.feedback", intervention_id, verdict });
      panel({ type: "card_answered", id: intervention_id });
    },
    leave(): void {
      send({ type: "session.stop", reason: "user" });
      finish(null);
    },
  };
}

export type RoomConnection = ReturnType<typeof connectRoom>;
