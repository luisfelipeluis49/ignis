// What the panel knows, as a pure reducer. Held in memory only: nothing is written anywhere.
import type {
  Card,
  ErrorBody,
  SuggestionShownPayload,
  TranscriptLinePayload,
} from "@ignis/contracts";
import type { BridgeEvent, CaptureState, DetectedCall, ShellStatus } from "./bridge.ts";
import { IDLE_CAPTURE } from "./bridge.ts";

/** A working view, not a record: older lines drop off. */
export const MAX_LINES = 200;

/** The panel is small: the oldest card makes room. */
export const MAX_CARDS = 3;
const MAX_GONE = 100;

/** `until` is when it leaves the screen, on this machine's clock. */
export type Timed<T> = T & { until: number };

export interface PanelState {
  /** Null until the shell has answered `status`. */
  signedIn: boolean | null;
  serverUrl: string | null;
  /** The shell can find the server: its address is optional at sign-in. */
  findsServer: boolean;
  capture: CaptureState;
  call: DetectedCall | null;
  sayAskedWords: boolean;
  /** The person is sharing their screen: no card is kept or drawn (D-135). */
  screenSharing: boolean;
  /** The company wants the "I posted the notice" tick before Start (D-046), as last read. */
  noticeRequired: boolean;
  /** The notice's wording (D-087): true unless the server last said the person does not share. */
  sharing: boolean;
  /** In a practice, whether Ignis is speaking. */
  speaking: boolean;
  /** A practice has ended since the panel opened. */
  practised: boolean;
  /** A meeting has ended and nobody has looked at what came of it. */
  meetingEnded: boolean;
  /** The person has just signed in: what to know before the first meeting. */
  welcome: boolean;
  offerDismissed: boolean;
  /** The call ended while it was being offered or heard. */
  endedWithCall: boolean;
  /** Ignis has been on during the current call. */
  onDuringCall: boolean;
  /** The person stopped it themselves, so a later call end stopped nothing. */
  stoppedByPerson: boolean;
  lines: TranscriptLinePayload[];
  /** Newest first. */
  cards: Timed<{ card: Card }>[];
  suggestions: Timed<{ suggestion: SuggestionShownPayload }>[];
  /** Cleared or answered: neither it nor its suggestion comes back. */
  gone: string[];
  error: ErrorBody | null;
}

export const INITIAL_STATE: PanelState = {
  signedIn: null,
  serverUrl: null,
  findsServer: false,
  capture: IDLE_CAPTURE,
  call: null,
  sayAskedWords: false,
  screenSharing: false,
  noticeRequired: false,
  sharing: true,
  speaking: false,
  practised: false,
  meetingEnded: false,
  welcome: false,
  offerDismissed: false,
  endedWithCall: false,
  onDuringCall: false,
  stoppedByPerson: false,
  lines: [],
  cards: [],
  suggestions: [],
  gone: [],
  error: null,
};

/** A card event with the local time it arrived. */
type Arrived<E> = E extends { type: "card" | "suggestion" } ? E & { now: number } : E;

export type PanelAction =
  | Arrived<BridgeEvent>
  /** The person's verdict was given. */
  | { type: "card_answered"; id: string }
  /** Time passed: what has reached its end leaves. Nothing is sent for it. */
  | { type: "expire"; now: number }
  /** `skip` names what an event already told us, newer than this snapshot. */
  | { type: "status"; status: ShellStatus; skip: { capture: boolean; call: boolean } }
  | { type: "signed_in"; serverUrl: string }
  | { type: "signed_out" }
  | { type: "dismiss_offer" }
  | { type: "dismiss_welcome" }
  | { type: "seen_ended" }
  | { type: "failed"; error: ErrorBody }
  | { type: "clear_error" }
  | { type: "ear"; on: boolean }
  | { type: "notice"; required: boolean }
  | { type: "sharing"; sharing: boolean };

const NO_CARDS = { cards: [], suggestions: [], gone: [] } satisfies Partial<PanelState>;

/**
 * When to remove it, on this clock. The time to live is `expires_at` minus the envelope's `at`,
 * so that a wrong clock on this machine does not hide or prolong a card. Null if already over.
 */
function deadline(sent: string, expires: string, now: number): number | null {
  const ttl = Date.parse(expires) - Date.parse(sent);
  return ttl > 0 ? now + ttl : null;
}

const hearing = (state: PanelState) =>
  state.capture.phase === "starting" || state.capture.phase === "active";

function withCard(state: PanelState, action: Extract<PanelAction, { type: "card" }>): PanelState {
  const { payload: card, at } = action.event;
  if (!hearing(state) || state.screenSharing) return state;
  if (state.gone.includes(card.intervention_id)) return state;
  const until = deadline(at, card.expires_at, action.now);
  if (until === null) return state;
  const others = state.cards.filter((c) => c.card.intervention_id !== card.intervention_id);
  // A listener card never covers a word hint (7.6): hints stay above, and listener cards make
  // room first.
  const all = [{ card, until }, ...others];
  const listener = (c: { card: Card }) =>
    c.card.kind === "listener_explain" || c.card.kind === "misread_alert";
  const cards = [...all.filter((c) => !listener(c)), ...all.filter(listener)];
  return { ...state, cards: cards.slice(0, MAX_CARDS) };
}

function withSuggestion(
  state: PanelState,
  action: Extract<PanelAction, { type: "suggestion" }>,
): PanelState {
  const { payload: suggestion, at } = action.event;
  const { intervention_id, for_intervention_id } = suggestion;
  if (!hearing(state) || state.screenSharing) return state;
  if (state.gone.includes(intervention_id) || state.gone.includes(for_intervention_id)) {
    return state;
  }
  const until = deadline(at, suggestion.expires_at, action.now);
  if (until === null) return state;
  const others = state.suggestions.filter((s) => s.suggestion.intervention_id !== intervention_id);
  return { ...state, suggestions: [{ suggestion, until }, ...others].slice(0, MAX_CARDS) };
}

/** Removes a card with its suggestion, or a suggestion alone. */
function without(state: PanelState, id: string): PanelState {
  return {
    ...state,
    cards: state.cards.filter((c) => c.card.intervention_id !== id),
    suggestions: state.suggestions.filter(
      (s) => s.suggestion.intervention_id !== id && s.suggestion.for_intervention_id !== id,
    ),
    gone: [...state.gone, id].slice(-MAX_GONE),
  };
}

function withCapture(state: PanelState, capture: CaptureState): PanelState {
  const starts = state.capture.phase === "idle" && capture.phase !== "idle";
  const stops = capture.phase === "idle";
  return {
    ...state,
    // Cards go as soon as a stop begins.
    ...(starts || stops || capture.phase === "stopping" ? NO_CARDS : {}),
    capture,
    speaking: starts || stops ? false : state.speaking,
    practised: state.practised || (stops && state.capture.practice === true),
    meetingEnded: starts
      ? false
      : state.meetingEnded ||
        (stops && state.capture.phase !== "idle" && state.capture.practice !== true),
    // Sentences live only during their session (8.4).
    lines: starts || stops ? [] : state.lines,
    // A practice belongs to no call.
    onDuringCall: state.onDuringCall || (!stops && !capture.practice && state.call !== null),
    endedWithCall: starts ? false : state.endedWithCall,
    stoppedByPerson: starts ? false : state.stoppedByPerson,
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
      return {
        ...next,
        signedIn: status.signed_in,
        serverUrl: status.server_url,
        findsServer: status.finds_server === true,
        sayAskedWords: status.say_asked_words,
        screenSharing: status.screen_sharing === true,
        ...(status.screen_sharing === true ? { cards: [], suggestions: [] } : {}),
      };
    }
    case "capture":
      return withCapture(state, action.capture);
    case "line":
      return withLine(state, action.line);
    case "card":
      return withCard(state, action);
    case "suggestion":
      return withSuggestion(state, action);
    case "card_cleared":
      return without(state, action.cleared.intervention_id);
    case "card_answered":
      return without(state, action.id);
    case "expire":
      return {
        ...state,
        cards: state.cards.filter((c) => c.until > action.now),
        suggestions: state.suggestions.filter((s) => s.until > action.now),
      };
    case "error":
    case "failed":
      return { ...state, error: action.error };
    case "call_detected":
      return {
        ...state,
        call: action.call,
        offerDismissed: false,
        endedWithCall: false,
        onDuringCall: state.capture.phase !== "idle" && !state.capture.practice,
        stoppedByPerson: false,
      };
    case "call_ended":
      // The shell has already stopped capture.
      return {
        ...state,
        call: null,
        onDuringCall: false,
        endedWithCall: state.onDuringCall && !state.stoppedByPerson,
      };
    case "signed_in":
      return {
        ...state,
        signedIn: true,
        serverUrl: action.serverUrl,
        error: null,
        welcome: true,
      };
    case "signed_out":
      return {
        ...state,
        ...NO_CARDS,
        signedIn: false,
        serverUrl: null,
        noticeRequired: false,
        sharing: true,
        lines: [],
        error: null,
        meetingEnded: false,
        welcome: false,
      };
    case "stopped_by_person":
      return { ...state, ...NO_CARDS, stoppedByPerson: true, endedWithCall: false };
    case "dismiss_welcome":
      return { ...state, welcome: false };
    case "seen_ended":
      return { ...state, meetingEnded: false };
    case "dismiss_offer":
      return { ...state, offerDismissed: true };
    case "clear_error":
      return { ...state, error: null };
    case "speaking":
      return state.capture.practice ? { ...state, speaking: action.speaking } : state;
    case "ear":
      return { ...state, sayAskedWords: action.on };
    case "screen_sharing":
      // What is on screen goes, and does not come back when the sharing ends.
      return {
        ...state,
        screenSharing: action.on,
        ...(action.on ? { cards: [], suggestions: [] } : {}),
      };
    case "notice":
      return { ...state, noticeRequired: action.required };
    case "sharing":
      return { ...state, sharing: action.sharing };
  }
}
