// Listener help's state in the gateway (F4, 7.6, D-042): what one listener already had, and the
// time it has been on, counted against the company's monthly cap per person.

/** What the company's settings and this month's use allow a session (planner.ts). */
export interface ListenerAllowance {
  enabled: boolean;
  /** Seconds of this month's cap that are left; null when there is no cap. */
  leftSeconds: number | null;
}

/** One listener's session (7.6): each expression once, and when the last card was shown. */
export interface Listened {
  explained: Set<string>;
  lastAt: number;
}

export const newListened = (): Listened => ({
  explained: new Set(),
  lastAt: Number.NEGATIVE_INFINITY,
});

/** Written at least this often, so that a process that dies loses little. */
const SAVE_EVERY_SECONDS = 60;

export interface MeterOptions {
  leftSeconds: number | null;
  /** How many of the meeting are on Ignis: its time is split between them. */
  sharedBy: number;
  now(): number;
  /** This person's share, to be added to their month. */
  save(seconds: number): void;
}

export class ListenerMeter {
  private readonly options: MeterOptions;
  private sharedBy: number;
  private since: number;
  /** This person's share so far, and the part of it already saved. */
  private used = 0;
  private saved = 0;
  private stopped = false;

  constructor(options: MeterOptions) {
    this.options = options;
    this.sharedBy = Math.max(1, options.sharedBy);
    this.since = options.now();
  }

  /** Somebody joined or left: the time so far is split as it was. */
  share(sharedBy: number): void {
    this.count();
    this.sharedBy = Math.max(1, sharedBy);
  }

  /** False once this month's time is used up. */
  left(): boolean {
    this.count();
    const { leftSeconds } = this.options;
    return !this.stopped && (leftSeconds === null || this.used < leftSeconds);
  }

  flush(): void {
    this.count();
    if (this.used - this.saved >= SAVE_EVERY_SECONDS) this.write();
  }

  stop(): void {
    if (this.stopped) return;
    this.count();
    this.stopped = true;
    this.write();
  }

  private count(): void {
    if (this.stopped) return;
    const now = this.options.now();
    this.used += Math.max(0, now - this.since) / 1000 / this.sharedBy;
    this.since = now;
    // Nothing is given past the cap, so nothing is counted past it.
    const { leftSeconds } = this.options;
    if (leftSeconds !== null) this.used = Math.min(this.used, Math.max(0, leftSeconds));
  }

  private write(): void {
    const seconds = this.used - this.saved;
    if (seconds <= 0) return;
    this.saved = this.used;
    this.options.save(seconds);
  }
}
