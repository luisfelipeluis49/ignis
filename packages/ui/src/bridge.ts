// The only way the UI talks to the native shell. The desktop app implements it over Tauri
// (apps/desktop/src/tauri-bridge.ts); FakeBridge implements it for browsers and tests.
// These shapes are between the webview and its shell, not part of the wire contracts (13).
// Field names are snake_case so that Rust (serde) matches them without renaming.
import type {
  AudioSource,
  CardClearedPayload,
  CardFeedbackMessage,
  CardShownEvent,
  Digest,
  ErrorBody,
  LearningState,
  Me,
  MeUpdateRequest,
  NextMeeting,
  Report,
  ReportsPage,
  SharedTranscriptConsent,
  SuggestionShownEvent,
  TranscriptLinePayload,
  WordsPage,
} from "@ignis/contracts";

/** `idle` means no capture device is open and nothing is sent. Every other phase shows the badge. */
export type CapturePhase = "idle" | "starting" | "active" | "stopping";

export type CaptureWarning =
  /** No echo cancellation: the far end may be heard twice. */
  | "use_headphones"
  /** The call app plays to another device than the one captured (10.4). */
  | "output_device_mismatch"
  /** System audio was asked for and could not be opened. */
  | "system_audio_unavailable"
  /** The connection dropped; capture is still on while the shell reconnects. */
  | "reconnecting";

export interface CaptureState {
  phase: CapturePhase;
  /** The sources actually being captured. */
  sources: AudioSource[];
  warnings: CaptureWarning[];
  /** A practice with Ignis (F11), not a meeting. */
  practice?: boolean;
}

export const IDLE_CAPTURE: CaptureState = { phase: "idle", sources: [], warnings: [] };

export interface DetectedCall {
  /** The call app's name, when the shell knows it. */
  app: string | null;
}

export interface ShellStatus {
  signed_in: boolean;
  server_url: string | null;
  capture: CaptureState;
  /** A call already using the microphone, if any. */
  call: DetectedCall | null;
  /** "Say asked words in my ear" (D-032): off unless the person switched it on. */
  say_asked_words: boolean;
  /** The person says they are sharing their screen: no card is drawn (D-135). */
  screen_sharing?: boolean;
  /** The server address may be left empty at sign-in: the shell finds it (D-095). */
  finds_server?: boolean;
}

export interface SignInRequest {
  /** Empty, only with `finds_server`: the shell finds the server. */
  server_url: string;
  /** Sent with an empty `server_url`: only its domain is looked up. */
  email?: string;
  /**
   * A pasted code (D-044): a session code from the web app, or the one in the sign-in email, which
   * the shell exchanges. The shell keeps the session token in the OS keychain.
   */
  token: string;
}

export interface SignInLinkRequest {
  /** As in `SignInRequest`. */
  server_url: string;
  email: string;
}

/**
 * UI to shell only. `cross_language` is not sent to the server: `session.start` has no such field.
 * The shell fills in `mode` (meeting), `profile` (team), `meeting_hint` and `client` itself.
 */
export interface StartRequest {
  /** The person's "this meeting is cross-language" mark. */
  cross_language: boolean;
  /** Always includes "mic". */
  sources: AudioSource[];
}

/** `card.feedback` (13.1) without its `type`: the shell adds it. */
export type FeedbackRequest = Omit<CardFeedbackMessage, "type">;

/** The reads of the person's own data (13.5). The shell adds the token; neither is kept. */
export interface WordsRequest {
  state?: LearningState;
  cursor?: string;
}

export interface ReportsRequest {
  cursor?: string;
}

export interface ReportRequest {
  report_id: string;
}

export type BridgeEvent =
  // Cards come with their envelope: its `at` and `expires_at` are both on the server's clock.
  | { type: "card"; event: CardShownEvent }
  | { type: "card_cleared"; cleared: CardClearedPayload }
  | { type: "suggestion"; event: SuggestionShownEvent }
  | { type: "capture"; capture: CaptureState }
  | { type: "line"; line: TranscriptLinePayload }
  /** A failure that no command is waiting for. It does not by itself mean capture stopped. */
  | { type: "error"; error: ErrorBody }
  | { type: "call_detected"; call: DetectedCall }
  | { type: "call_ended" }
  /** The person stopped it themselves, in the panel or outside it (the tray). */
  | { type: "stopped_by_person" }
  /** In a practice: Ignis started or stopped speaking. */
  | { type: "speaking"; speaking: boolean }
  /** The screen sharing switch changed, in a window or in the tray (D-135). */
  | { type: "screen_sharing"; on: boolean };

export type BridgeListener = (event: BridgeEvent) => void;
export type Unsubscribe = () => void;

/**
 * What the shell must guarantee:
 * - Capture begins only when `start` is called. The shell never calls it for the person (F1).
 * - It emits phase `starting` before opening any device, and `idle` only after every device is
 *   released and nothing more will be sent.
 * - When the call ends, the shell stops capture itself and then emits `call_ended`. The UI does
 *   not call `stop` for it.
 * - A stop the person asked for, also outside the webview, is announced with
 *   `stopped_by_person`, before any `call_ended`.
 * - `stop` is safe to call at any time, also while `start` is still pending: nothing captures
 *   afterwards.
 * - A command that fails rejects with an `ErrorBody`.
 * - The badge lives in the webview: while capturing, the shell keeps the panel visible or shows
 *   its own on indicator (F1).
 * - It never logs transcript text, card text or the token.
 * - Showing a card never moves the keyboard focus away from the call app.
 */
export interface IgnisBridge {
  signIn(request: SignInRequest): Promise<void>;
  /** Asks the server to email a sign-in link (D-036). Says nothing about the address. */
  requestSignInLink(request: SignInLinkRequest): Promise<void>;
  /** The person's own profile (D-036). */
  me(): Promise<Me>;
  updateMe(request: MeUpdateRequest): Promise<Me>;
  /** Whether the person shares their words as text: the chat notice says so (D-087). */
  sharedTranscriptConsent(): Promise<SharedTranscriptConsent>;
  /** Stops capture if on, then forgets the token. */
  signOut(): Promise<void>;
  start(request: StartRequest): Promise<void>;
  /**
   * A practice, on the person's click only. The shell captures the microphone alone and plays
   * Ignis's voice itself. `stop` ends it; the server also ends it after its spoken feedback.
   */
  practice(): Promise<void>;
  /** The local switch of D-032. With it off, no asked word is played. */
  setSayAskedWords(request: { on: boolean }): Promise<void>;
  setScreenSharing(request: { on: boolean }): Promise<void>;
  stop(): Promise<void>;
  /** The person's verdict on a card. Rejects when there is no session to send it on. */
  feedback(request: FeedbackRequest): Promise<void>;
  /** The state now, for a webview that has just loaded or reloaded. */
  status(): Promise<ShellStatus>;
  /** Resolves once listening, so that a following `status` misses nothing. */
  subscribe(listener: BridgeListener): Promise<Unsubscribe>;
  /** The person's own word cards, reports and this week's digest, fetched by the shell. */
  words(request: WordsRequest): Promise<WordsPage>;
  reports(request: ReportsRequest): Promise<ReportsPage>;
  report(request: ReportRequest): Promise<Report>;
  digest(): Promise<Digest>;
  /** When the next calendar event starts (D-136). */
  nextMeeting(): Promise<NextMeeting>;
}

/** Error codes the UI has its own text for. Any other code shows a general message. */
export const KNOWN_ERROR_CODES = [
  "unauthorized",
  "rate_limited",
  "forbidden",
  "not_found",
  "not_ready",
  "too_many_sessions",
  "asr_unavailable",
  "internal",
  "server_unreachable",
  "microphone_denied",
  "system_audio_denied",
  "device_error",
  "practice_unavailable",
  "model_unavailable",
  "tts_unavailable",
  "sso_required",
  "server_needed",
] as const;

export type KnownErrorCode = (typeof KNOWN_ERROR_CODES)[number];
