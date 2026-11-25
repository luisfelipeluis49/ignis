// The results of a stream, as the async iterable of the port.
import type { AsrResult } from "./types.ts";

export class ResultQueue {
  private items: AsrResult[] = [];
  private wake: (() => void) | undefined;
  private done = false;
  private failure: Error | undefined;

  push(result: AsrResult): void {
    if (this.done) return;
    this.items.push(result);
    this.wake?.();
  }

  /** Ends the iteration. Without an error, what was not yet read is discarded. */
  end(failure?: Error): void {
    if (this.done) return;
    this.done = true;
    this.failure = failure;
    if (!failure) this.items = [];
    this.wake?.();
  }

  async *read(): AsyncGenerator<AsrResult> {
    for (;;) {
      const next = this.items.shift();
      if (next) {
        yield next;
        continue;
      }
      if (this.done) {
        if (this.failure) throw this.failure;
        return;
      }
      await new Promise<void>((resolve) => {
        this.wake = resolve;
      });
    }
  }
}
