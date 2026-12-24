import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { browserClock } from "../../browser/clock.js";
import { browserLock, type LockRequests } from "../../browser/lock.js";
import { later } from "./made-up-browser.js";

/** One browser's locks as the standard gives them: one holder for each name, the next in line once it lets go. */
function madeUpLocks(): LockRequests & { readonly held: Map<string, number> } {
  const held = new Map<string, number>();
  const lines = new Map<string, (() => void)[]>();
  const next = (name: string): void => {
    held.delete(name);
    lines.get(name)?.shift()?.();
  };
  return {
    held,
    request: (name, { signal }, work) => new Promise((resolve, reject) => {
      const take = (): void => {
        held.set(name, (held.get(name) ?? 0) + 1);
        void work().then(() => { next(name); resolve(undefined); });
      };
      signal.addEventListener("abort", () => {
        const line = lines.get(name) ?? [];
        const at = line.indexOf(take);
        if (at >= 0) line.splice(at, 1);
        reject(new DOMException("Aborted", "AbortError"));
      });
      if (held.has(name)) lines.set(name, [...(lines.get(name) ?? []), take]);
      else take();
    }),
  };
}
const settled = async (): Promise<void> => { for (let turn = 0; turn < 10; turn += 1) await Promise.resolve(); };

describe("one tab sends for a plan", () => {
  it("the second waits, and has it once the first lets go", async () => {
    const [locks, told] = [madeUpLocks(), [] as string[]];
    const first = browserLock(locks).hold("a plan", () => { told.push("first"); });
    browserLock(locks).hold("a plan", () => { told.push("second"); });
    browserLock(locks).hold("another plan", () => { told.push("other"); });
    await settled();
    expect(told).toEqual(["first", "other"]);
    first();
    await settled();
    expect(told).toEqual(["first", "other", "second"]);
  });

  it("one that stops waiting is never told that it has it", async () => {
    const [locks, told] = [madeUpLocks(), [] as string[]];
    const first = browserLock(locks).hold("a plan", () => undefined);
    const second = browserLock(locks).hold("a plan", () => { told.push("second"); });
    second();
    first();
    await settled();
    expect([told, locks.held.size]).toEqual([[], 0]);
  });

  it("a browser without locks says so, and one that refuses to give any lets the tab send all the same", async () => {
    expect(browserLock(undefined).available).toBe(false);
    const told: string[] = [];
    const answer = later<unknown>();
    const lock = browserLock({ request: () => answer.promise });
    const stop = lock.hold("a plan", () => { told.push("held"); });
    answer.reject(new DOMException("Not here", "SecurityError"));
    await settled();
    expect([lock.available, told]).toEqual([true, ["held"]]);
    stop();
  });
});

describe("the page's clock", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("has one timer for each id: set again, it starts again, and cleared, it is gone", () => {
    const clock = browserClock();
    const heard: string[] = [];
    const stop = clock.onTimer((id) => { heard.push(`${id} ${String(clock.monotonicNow())}`); });
    const from = clock.monotonicNow();
    clock.setTimer("quiet", 1_000);
    clock.setTimer("state", 500);
    clock.setTimer("retry", 700);
    vi.advanceTimersByTime(400);
    clock.setTimer("quiet", 1_000);
    clock.clearTimer("retry");
    vi.advanceTimersByTime(5_000);
    expect(heard).toEqual([`state ${String(from + 500)}`, `quiet ${String(from + 1_400)}`]);
    stop();
    clock.setTimer("quiet", 1);
    vi.advanceTimersByTime(5);
    expect(heard).toHaveLength(2);
  });
});
