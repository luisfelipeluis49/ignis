// Who a room meeting lets in (D-067): a phone waits until the room's button is pressed. One per
// room meeting and in memory only, so a new meeting asks again.

export const JOIN_WAIT_MS = 30_000;
/** Requests waiting at once; one person may have a reload or a second phone. */
export const MAX_WAITING_PER_ROOM = 20;
export const MAX_WAITING_PER_USER = 2;

export type Answer = "admitted" | "not_admitted" | "busy";

interface Waiter {
  user_id: string;
  settle(answer: Answer): void;
}

export class Door {
  /** The number of phones waiting changed. */
  changed: () => void = () => {};
  private readonly waiting = new Set<Waiter>();
  /** Who was let in during this meeting: a dropped phone comes back without a press. */
  private readonly admitted = new Set<string>();

  get count(): number {
    return this.waiting.size;
  }

  /** `gone` aborts when the phone stops waiting for the reply. */
  ask(user_id: string, waitMs: number, gone?: AbortSignal): Promise<Answer> {
    if (this.admitted.has(user_id)) return Promise.resolve("admitted");
    if (gone?.aborted) return Promise.resolve("not_admitted");
    const own = [...this.waiting].filter((w) => w.user_id === user_id).length;
    if (this.waiting.size >= MAX_WAITING_PER_ROOM || own >= MAX_WAITING_PER_USER)
      return Promise.resolve("busy");
    return new Promise((resolve) => {
      const leave = () => {
        waiter.settle("not_admitted");
        this.changed();
      };
      const timer = setTimeout(leave, waitMs);
      const waiter: Waiter = {
        user_id,
        settle: (answer) => {
          clearTimeout(timer);
          gone?.removeEventListener("abort", leave);
          this.waiting.delete(waiter);
          resolve(answer);
        },
      };
      gone?.addEventListener("abort", leave);
      this.waiting.add(waiter);
      this.changed();
    });
  }

  /** The button: everyone waiting at this moment, and nobody who asks later. */
  accept(): void {
    if (!this.waiting.size) return;
    for (const waiter of [...this.waiting]) {
      this.admitted.add(waiter.user_id);
      waiter.settle("admitted");
    }
    this.changed();
  }

  /** The meeting is over. */
  close(): void {
    for (const waiter of [...this.waiting]) waiter.settle("not_admitted");
  }
}
