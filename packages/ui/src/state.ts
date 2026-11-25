// What the panel knows, as a pure reducer. Held in memory only: nothing is written anywhere.
import type { ErrorBody, TranscriptLinePayload } from "@ignis/contracts";
import type { BridgeEvent, CaptureState, DetectedCall, ShellStatus } from "./bridge.ts";
import { IDLE_CAPTURE } from "./bridge.ts";

/** A working view, not a record: older lines drop off. */
export const MAX_LINES = 200;

export interface PanelState {
  /** Null until the shell has answered `status`. */
  signedIn: boolean | null;
  serverUrl: string | null;
  capture: CaptureState;
  call: DetectedCall | null;
  offerDismissed: boolean;
  /** The call ended while it was being offered or heard. */
  endedWithCall: boolean;
  /** Ignis has been on during the current call. */
  onDuringCall: boolean;
  lines: TranscriptLinePayload[];
  error: ErrorBody | null;
}

export const INITIAL_STATE: PanelState = {
  signedIn: null,
  serverUrl: null,
  capture: IDLE_CAPTURE,
  call: null,
  offerDismissed: false,
  endedWithCall: false,
  onDuringCall: false,
  lines: [],
  error: null,
};

export type PanelAction =
  | BridgeEvent
  /** `skip` names what an event already told us, newer than this snapshot. */
  | { type: "status"; status: ShellStatus; skip: { capture: boolean; call: boolean } }
  | { type: "signed_in"; serverUrl: string }
  | { type: "signed_out" }
  | { type: "dismiss_offer" }
  | { type: "failed"; error: ErrorBody }
  | { type: "clear_error" };

function withCapture(state: PanelState, capture: CaptureState): PanelState {
  const starts = state.capture.phase === "idle" && capture.phase !== "idle";
  const stops = capture.phase === "idle";
  return {
    ...state,
    capture,
    // Sentences live only during their session (8.4).
    lines: starts || stops ? [] : state.lines,
    onDuringCall: state.onDuringCall || (!stops && state.call !== null),
    endedWithCall: starts ? false : state.endedWithCall,
    error: starts ? null : state.error,
  };
}

function withLine(state: PanelState, line: TranscriptLinePayload): PanelState {
  if (state.capture.phase === "idle") return state;
  const index = state.lines.findIndex((other) => other.segment_id === line.segment_id);
  if (index < 0) return { ...state, lines: [...state.lines, line].slice(-MAX_LINES) };
  if (state.lines[index]?.final && !line.final) return state;
  return { ...state, lines: state.lines.with(index, line) };
}

export function reduce(state: PanelState, action: PanelAction): PanelState {
  switch (action.type) {
    case "status": {
      const { status, skip } = action;
      const call = skip.call ? state.call : status.call;
      const next = skip.capture
        ? { ...state, call }
        : withCapture({ ...state, call }, status.capture);
      return { ...next, signedIn: status.signed_in, serverUrl: status.server_url };
    }
    case "capture":
      return withCapture(state, action.capture);
    case "line":
      return withLine(state, action.line);
    case "error":
    case "failed":
      return { ...state, error: action.error };
    case "call_detected":
      return {
        ...state,
        call: action.call,
        offerDismissed: false,
        endedWithCall: false,
        onDuringCall: state.capture.phase !== "idle",
      };
    case "call_ended":
      // The shell has already stopped capture.
      return { ...state, call: null, onDuringCall: false, endedWithCall: state.onDuringCall };
    case "signed_in":
      return { ...state, signedIn: true, serverUrl: action.serverUrl, error: null };
    case "signed_out":
      return { ...state, signedIn: false, serverUrl: null, lines: [], error: null };
    case "dismiss_offer":
      return { ...state, offerDismissed: true };
    case "clear_error":
      return { ...state, error: null };
  }
}
