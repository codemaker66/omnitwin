import type { ClockPort, TimerId } from "../ports/index.js";

/** Whatever is waiting for an answer that has been given already goes on. Nothing in the kit waits for anything else. */
export async function settled(): Promise<void> {
  for (let turn = 0; turn < 200; turn += 1) await Promise.resolve();
}

/** The kit's own clock: nothing falls due before it is told that time has gone by. */
export class KitClock implements ClockPort {
  private readonly start = Date.now();
  private passed = 0;
  private readonly due = new Map<TimerId, number>();
  private readonly listeners = new Set<(id: TimerId) => void>();

  wallNow(): number { return this.start + this.passed; }
  monotonicNow(): number { return this.passed; }
  setTimer(id: TimerId, afterMs: number): void { this.due.set(id, this.passed + afterMs); }
  clearTimer(id: TimerId): void { this.due.delete(id); }
  onTimer(listener: (id: TimerId) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  /** The page is loaded again: what the last one waited for is not this one's. */
  empty(): void {
    this.due.clear();
    this.listeners.clear();
  }

  async pass(ms: number): Promise<void> {
    const until = this.passed + ms;
    for (;;) {
      await settled();
      const next = [...this.due].filter(([, at]) => at <= until).sort(([, a], [, b]) => a - b)[0];
      if (next === undefined) break;
      const [id, at] = next;
      this.passed = Math.max(this.passed, at);
      this.due.delete(id);
      for (const listener of [...this.listeners]) listener(id);
    }
    this.passed = until;
  }
}
