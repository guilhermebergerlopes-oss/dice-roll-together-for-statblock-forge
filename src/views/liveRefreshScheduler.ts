/** Coalesces rapid connection/state notifications into one view refresh. */
export class LiveRefreshScheduler {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private pending = false;
  private readonly callback: () => void;
  private readonly delayMs: number;
  private readonly schedule: (callback: () => void, delayMs: number) => ReturnType<typeof setTimeout>;
  private readonly cancelScheduled: (timer: ReturnType<typeof setTimeout>) => void;

  constructor(
    callback: () => void,
    delayMs = 80,
    schedule: (callback: () => void, delayMs: number) => ReturnType<typeof setTimeout> = (callback, delayMs) => globalThis.setTimeout(callback, delayMs),
    cancelScheduled: (timer: ReturnType<typeof setTimeout>) => void = (timer) => globalThis.clearTimeout(timer),
  ) {
    if (!Number.isFinite(delayMs) || delayMs < 0 || delayMs > 5_000) {
      throw new Error('Live refresh delay must be between 0 and 5000 milliseconds.');
    }
    this.callback = callback;
    this.delayMs = delayMs;
    this.schedule = schedule;
    this.cancelScheduled = cancelScheduled;
  }

  request(): void {
    this.pending = true;
    if (this.timer !== null) return;
    this.timer = this.schedule(() => {
      this.timer = null;
      if (!this.pending) return;
      this.pending = false;
      this.callback();
    }, this.delayMs);
  }

  flush(): void {
    if (this.timer !== null) this.cancelScheduled(this.timer);
    this.timer = null;
    if (!this.pending) return;
    this.pending = false;
    this.callback();
  }

  cancel(): void {
    if (this.timer !== null) this.cancelScheduled(this.timer);
    this.timer = null;
    this.pending = false;
  }

  get isPending(): boolean { return this.pending; }
}
