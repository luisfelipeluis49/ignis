// A shell that captures nothing, for tests and for running the UI in a browser.
import type {
  Digest,
  LearningEvent,
  Me,
  MeUpdateRequest,
  NextMeeting,
  Report,
  ReportsPage,
  SharedTranscriptConsent,
  WordsPage,
} from "@ignis/contracts";
import type {
  BridgeEvent,
  BridgeListener,
  FeedbackRequest,
  IgnisBridge,
  ReportRequest,
  ReportsRequest,
  ShellStatus,
  SignInLinkRequest,
  SignInRequest,
  StartRequest,
  Unsubscribe,
  WordsRequest,
} from "./bridge.ts";
import { IDLE_CAPTURE } from "./bridge.ts";

export type FakeCall =
  | { command: "signIn"; request: SignInRequest }
  | { command: "signOut" }
  | { command: "requestSignInLink"; request: SignInLinkRequest }
  | { command: "updateMe"; request: MeUpdateRequest }
  | { command: "start"; request: StartRequest }
  | { command: "practice" }
  | { command: "setSayAskedWords"; request: { on: boolean } }
  | { command: "setScreenSharing"; request: { on: boolean } }
  | { command: "stop" }
  | { command: "feedback"; request: FeedbackRequest };

export type FakeFetch =
  | { command: "words"; request: WordsRequest }
  | { command: "reports"; request: ReportsRequest }
  | { command: "report"; request: ReportRequest }
  | { command: "digest" }
  | { command: "nextMeeting" }
  | { command: "me" }
  | { command: "sharedTranscriptConsent" };

/** What the fake server holds for the person. Tests may change it at any time. */
export interface FakeData {
  words: LearningEvent[];
  reports: Report[];
  digest: Digest;
  nextMeeting: NextMeeting;
  me: Me;
  /** Whether the person shares their words (D-069). */
  sharing: boolean;
}

const NO_ONE: Me = {
  user_id: "00000000-0000-7000-8000-000000000001",
  company_id: "00000000-0000-7000-8000-000000000002",
  email: "demo@example.test",
  display_name: "Demo",
  role: "member",
  native_language: "pt-BR",
  learning_language: "en",
  team: null,
  notice_required: false,
};

const NO_DATA: FakeData = {
  words: [],
  reports: [],
  digest: { week: "2026-W48", meetings: 0, words_needed: [], moved: [], encouragement: "" },
  nextMeeting: { starts_at: null },
  me: NO_ONE,
  sharing: false,
};

const DEMO_DATA: FakeData = {
  me: NO_ONE,
  sharing: false,
  words: [
    {
      learning_event_id: "le_demo",
      user_id: "usr_demo",
      language: "en",
      expression: "postpone",
      meaning: "adiar",
      first_signal: "code_switch",
      learning_state: "DISCOVERED",
      state_history: [{ learning_state: "DISCOVERED", at: "2026-11-24T16:00:04.700Z" }],
      moments: 1,
    },
  ],
  reports: [
    {
      report_id: "rep_demo",
      session_id: "ses_demo",
      created_at: "2026-11-24T17:00:00.000Z",
      body: {
        my_sentences: [
          {
            segment_id: "seg_demo",
            text: "I finish the slides yesterday.",
            better: "I finished the slides yesterday.",
            topic: "verb_tense",
          },
        ],
        mistakes: [
          {
            kind: "grammar",
            topic: "verb_tense",
            said: "I finish the slides yesterday.",
            better: "I finished the slides yesterday.",
            why: 'Com "yesterday" o verbo vai para o passado: finished.',
            count: 1,
          },
        ],
        words_needed: [{ expression: "postpone", meaning: "adiar", times: 1 }],
        went_well: ["Você explicou o bloqueio com clareza."],
        focus_next: "Passado dos verbos regulares.",
      },
    },
  ],
  nextMeeting: { starts_at: "2026-12-02T17:00:00.000Z" },
  digest: {
    week: "2026-W48",
    meetings: 1,
    words_needed: [{ expression: "postpone", meaning: "adiar", times: 1 }],
    moved: [{ expression: "postpone", language: "en", from: null, to: "DISCOVERED" }],
    encouragement: 'Você pediu "postpone" esta semana.',
  },
};

export interface FakeBridgeOptions {
  data?: Partial<FakeData>;
  status?: Partial<ShellStatus>;
  /** Plays a sample call and sample sentences, for looking at the UI by hand. */
  demo?: boolean;
}

const DEMO_LINES = [
  { user_id: "usr_demo", label: "Demo", text: "I need to adiar my meeting tomorrow." },
  { user_id: null, label: "Other speaker 1", text: "Sure, let's circle back on Friday." },
];

export class FakeBridge implements IgnisBridge {
  readonly calls: FakeCall[] = [];
  /** Reads, apart from the commands in `calls`. */
  readonly fetches: FakeFetch[] = [];
  readonly data: FakeData;
  private readonly listeners = new Set<BridgeListener>();
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private readonly demo: boolean;
  private state: ShellStatus;
  private sessions = 0;

  constructor(options: FakeBridgeOptions = {}) {
    this.demo = options.demo ?? false;
    this.data = { ...(this.demo ? DEMO_DATA : NO_DATA), ...options.data };
    this.state = {
      signed_in: false,
      server_url: null,
      capture: IDLE_CAPTURE,
      call: null,
      say_asked_words: false,
      ...options.status,
    };
  }

  /** What the shell would report: updates the status and tells the listeners. */
  emit(event: BridgeEvent): void {
    if (event.type === "capture") this.state = { ...this.state, capture: event.capture };
    if (event.type === "call_detected") this.state = { ...this.state, call: event.call };
    if (event.type === "call_ended") this.state = { ...this.state, call: null };
    for (const listener of this.listeners) listener(event);
  }

  async signIn(request: SignInRequest): Promise<void> {
    this.calls.push({ command: "signIn", request });
    this.state = { ...this.state, signed_in: true, server_url: request.server_url };
    if (this.demo)
      this.later(1500, () => this.emit({ type: "call_detected", call: { app: null } }));
  }

  async requestSignInLink(request: SignInLinkRequest): Promise<void> {
    this.calls.push({ command: "requestSignInLink", request });
  }

  async me(): Promise<Me> {
    this.fetches.push({ command: "me" });
    return this.data.me;
  }

  async updateMe(request: MeUpdateRequest): Promise<Me> {
    this.calls.push({ command: "updateMe", request });
    this.data.me = { ...this.data.me, ...request };
    return this.data.me;
  }

  async sharedTranscriptConsent(): Promise<SharedTranscriptConsent> {
    this.fetches.push({ command: "sharedTranscriptConsent" });
    return {
      kind: "shared_transcript",
      granted: this.data.sharing,
      at: null,
      text_version: null,
      current_text_version: "demo",
    };
  }

  async signOut(): Promise<void> {
    this.calls.push({ command: "signOut" });
    this.end();
    this.state = { ...this.state, signed_in: false, server_url: null };
  }

  async start(request: StartRequest): Promise<void> {
    this.calls.push({ command: "start", request });
    const sources = [...request.sources];
    this.emit({ type: "capture", capture: { phase: "starting", sources, warnings: [] } });
    this.emit({ type: "capture", capture: { phase: "active", sources, warnings: [] } });
    if (!this.demo) return;
    this.sessions += 1;
    this.later(1500, () => this.demoCard());
    DEMO_LINES.forEach((line, index) => {
      this.later(1000 * (index + 1), () =>
        this.emit({
          type: "line",
          line: {
            segment_id: `seg_demo_${this.sessions}_${index}`,
            speaker: { user_id: line.user_id, label: line.label },
            text: line.text,
            language: "en",
            at: new Date().toISOString(),
            final: true,
          },
        }),
      );
    });
  }

  async practice(): Promise<void> {
    this.calls.push({ command: "practice" });
    for (const phase of ["starting", "active"] as const) {
      this.emit({
        type: "capture",
        capture: { phase, sources: ["mic"], warnings: [], practice: true },
      });
    }
  }

  async setScreenSharing(request: { on: boolean }): Promise<void> {
    this.calls.push({ command: "setScreenSharing", request });
    this.state = { ...this.state, screen_sharing: request.on };
    this.emit({ type: "screen_sharing", on: request.on });
  }

  async setSayAskedWords(request: { on: boolean }): Promise<void> {
    this.calls.push({ command: "setSayAskedWords", request });
    this.state = { ...this.state, say_asked_words: request.on };
  }

  async stop(): Promise<void> {
    this.calls.push({ command: "stop" });
    this.end();
  }

  async feedback(request: FeedbackRequest): Promise<void> {
    this.calls.push({ command: "feedback", request });
  }

  async status(): Promise<ShellStatus> {
    return this.state;
  }

  async subscribe(listener: BridgeListener): Promise<Unsubscribe> {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async words(request: WordsRequest): Promise<WordsPage> {
    this.fetches.push({ command: "words", request });
    const items = this.data.words.filter(
      (word) => !request.state || word.learning_state === request.state,
    );
    return { items, next_cursor: null };
  }

  async reports(request: ReportsRequest): Promise<ReportsPage> {
    this.fetches.push({ command: "reports", request });
    const items = this.data.reports.map(({ report_id, session_id, created_at }) => ({
      report_id,
      session_id,
      created_at,
    }));
    return { items, next_cursor: null };
  }

  async report(request: ReportRequest): Promise<Report> {
    this.fetches.push({ command: "report", request });
    const found = this.data.reports.find((report) => report.report_id === request.report_id);
    if (!found) throw { code: "not_found", message: "" };
    return found;
  }

  async nextMeeting(): Promise<NextMeeting> {
    this.fetches.push({ command: "nextMeeting" });
    return this.data.nextMeeting;
  }

  async digest(): Promise<Digest> {
    this.fetches.push({ command: "digest" });
    return this.data.digest;
  }

  private demoCard(): void {
    const at = new Date();
    const expires_at = new Date(at.getTime() + 8000).toISOString();
    const envelope = { v: "1.0", session_id: "ses_demo", at: at.toISOString() } as const;
    const intervention_id = `int_demo_${this.sessions}`;
    this.emit({
      type: "card",
      event: {
        ...envelope,
        event_id: "evt_demo_card",
        seq: 1,
        type: "card.shown",
        payload: {
          intervention_id,
          kind: "word_hint",
          signal: "code_switch",
          targets: ["usr_demo"],
          expression: "postpone",
          meaning: "adiar",
          language: "en",
          plain: null,
          meaning_source: null,
          example: null,
          said: "adiar",
          candidates: null,
          tier: 1,
          expires_at,
        },
      },
    });
    this.emit({
      type: "suggestion",
      event: {
        ...envelope,
        event_id: "evt_demo_suggestion",
        seq: 2,
        type: "suggestion.shown",
        payload: {
          intervention_id: `${intervention_id}_s`,
          for_intervention_id: intervention_id,
          text: "I need to postpone my meeting tomorrow.",
          language: "en",
          expires_at,
        },
      },
    });
  }

  private end(): void {
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
    this.emit({ type: "capture", capture: IDLE_CAPTURE });
  }

  private later(ms: number, run: () => void): void {
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      run();
    }, ms);
    this.timers.add(timer);
  }
}
