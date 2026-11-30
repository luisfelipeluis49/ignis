// The bridge over Tauri. The shell (src-tauri) implements these commands and emits these events.
// A command with a body takes one argument named `request`. Event payloads are the bare values:
// CaptureState, TranscriptLinePayload, ErrorBody, DetectedCall, CardClearedPayload, null for call
// ended and stopped by person, a boolean for speaking, and for card shown and suggestion shown the
// whole server event.
import type {
  CardClearedPayload,
  CardShownEvent,
  Digest,
  ErrorBody,
  Me,
  NextMeeting,
  Report,
  ReportsPage,
  SharedTranscriptConsent,
  SuggestionShownEvent,
  TranscriptLinePayload,
  WordsPage,
} from "@ignis/contracts";
import type {
  BridgeListener,
  CaptureState,
  DetectedCall,
  IgnisBridge,
  ShellStatus,
  Unsubscribe,
} from "@ignis/ui";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

export const COMMANDS = {
  signIn: "sign_in",
  signOut: "sign_out",
  start: "start_session",
  stop: "stop_session",
  status: "get_status",
  feedback: "send_feedback",
  words: "get_words",
  reports: "get_reports",
  report: "get_report",
  digest: "get_digest",
  nextMeeting: "get_next_meeting",
  practice: "start_practice",
  setSayAskedWords: "set_say_asked_words",
  setScreenSharing: "set_screen_sharing",
  requestSignInLink: "request_sign_in_link",
  me: "get_me",
  updateMe: "update_me",
  sharedTranscriptConsent: "get_shared_transcript_consent",
} as const;

export const EVENTS = {
  capture: "ignis://capture-state",
  line: "ignis://transcript-line",
  error: "ignis://error",
  callDetected: "ignis://call-detected",
  callEnded: "ignis://call-ended",
  stoppedByPerson: "ignis://stopped-by-person",
  card: "ignis://card-shown",
  cardCleared: "ignis://card-cleared",
  suggestion: "ignis://suggestion-shown",
  speaking: "ignis://speaking",
  screenSharing: "ignis://screen-sharing",
} as const;

async function subscribe(listener: BridgeListener): Promise<Unsubscribe> {
  const on = <T>(event: string, handle: (payload: T) => void) =>
    listen<T>(event, ({ payload }) => handle(payload));
  const results = await Promise.allSettled([
    on<CaptureState>(EVENTS.capture, (capture) => listener({ type: "capture", capture })),
    on<TranscriptLinePayload>(EVENTS.line, (line) => listener({ type: "line", line })),
    on<ErrorBody>(EVENTS.error, (error) => listener({ type: "error", error })),
    on<DetectedCall>(EVENTS.callDetected, (call) => listener({ type: "call_detected", call })),
    on<null>(EVENTS.callEnded, () => listener({ type: "call_ended" })),
    on<null>(EVENTS.stoppedByPerson, () => listener({ type: "stopped_by_person" })),
    on<CardShownEvent>(EVENTS.card, (event) => listener({ type: "card", event })),
    on<CardClearedPayload>(EVENTS.cardCleared, (cleared) =>
      listener({ type: "card_cleared", cleared }),
    ),
    on<SuggestionShownEvent>(EVENTS.suggestion, (event) => listener({ type: "suggestion", event })),
    on<boolean>(EVENTS.speaking, (speaking) => listener({ type: "speaking", speaking })),
    on<boolean>(EVENTS.screenSharing, (on_) => listener({ type: "screen_sharing", on: on_ })),
  ]);
  const unlisten = () => {
    for (const result of results) if (result.status === "fulfilled") result.value();
  };
  const failed = results.find((result) => result.status === "rejected");
  if (failed) {
    unlisten();
    throw failed.reason;
  }
  return unlisten;
}

export const tauriBridge: IgnisBridge = {
  signIn: (request) => invoke(COMMANDS.signIn, { request }),
  signOut: () => invoke(COMMANDS.signOut),
  requestSignInLink: (request) => invoke(COMMANDS.requestSignInLink, { request }),
  me: () => invoke<Me>(COMMANDS.me),
  updateMe: (request) => invoke<Me>(COMMANDS.updateMe, { request }),
  sharedTranscriptConsent: () => invoke<SharedTranscriptConsent>(COMMANDS.sharedTranscriptConsent),
  start: (request) => invoke(COMMANDS.start, { request }),
  practice: () => invoke(COMMANDS.practice),
  setSayAskedWords: (request) => invoke(COMMANDS.setSayAskedWords, { request }),
  setScreenSharing: (request) => invoke(COMMANDS.setScreenSharing, { request }),
  stop: () => invoke(COMMANDS.stop),
  feedback: (request) => invoke(COMMANDS.feedback, { request }),
  status: () => invoke<ShellStatus>(COMMANDS.status),
  subscribe,
  words: (request) => invoke<WordsPage>(COMMANDS.words, { request }),
  reports: (request) => invoke<ReportsPage>(COMMANDS.reports, { request }),
  report: (request) => invoke<Report>(COMMANDS.report, { request }),
  digest: () => invoke<Digest>(COMMANDS.digest),
  nextMeeting: () => invoke<NextMeeting>(COMMANDS.nextMeeting),
};
