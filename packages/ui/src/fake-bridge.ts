// A shell that captures nothing, for tests and for running the UI in a browser.
import type {
  BridgeEvent,
  BridgeListener,
  FeedbackRequest,
  IgnisBridge,
  ShellStatus,
  SignInRequest,
  StartRequest,
  Unsubscribe,
} from "./bridge.ts";
import { IDLE_CAPTURE } from "./bridge.ts";

export type FakeCall =
  | { command: "signIn"; request: SignInRequest }
  | { command: "signOut" }
  | { command: "start"; request: StartRequest }
  | { command: "stop" }
  | { command: "feedback"; request: FeedbackRequest };

export interface FakeBridgeOptions {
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
  private readonly listeners = new Set<BridgeListener>();
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private readonly demo: boolean;
  private state: ShellStatus;
  private sessions = 0;

  constructor(options: FakeBridgeOptions = {}) {
    this.demo = options.demo ?? false;
    this.state = {
      signed_in: false,
      server_url: null,
      capture: IDLE_CAPTURE,
      call: null,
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
