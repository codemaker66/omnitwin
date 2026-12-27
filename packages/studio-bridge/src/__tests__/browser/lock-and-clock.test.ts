import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { browserClock } from "../../browser/clock.js";
import { browserLock, type LockRequests } from "../../browser/lock.js";
import { later } from "./made-up-browser.js";

interface Asking { readonly name: string; readonly work: () => Promise<void>; readonly resolve: (value: unknown) => void; readonly reject: (refusal: unknown) => void }
const aborted = (): DOMException => new DOMException("Aborted", "AbortError");

/**
 * One browser's locks as the standard gives them: one holder for each name, the next in line once it lets go, and
 * whoever steals one has it at once. `suspend` is what Safari does to a page that it puts to sleep: what it holds goes
 * to the next in line, what it waits for is waited for no longer, and it is told of both when it wakes.
 */
function madeUpLocks(): { readonly page: () => LockRequests & { suspend(): void; wake(): void }; readonly holders: () => number } {
  const held = new Map<string, Asking>();
  const lines = new Map<string, Asking[]>();
  const give = (one: Asking): void => {
    held.set(one.name, one);
    void one.work().then(() => {
      if (held.get(one.name) !== one) return;
      one.resolve(undefined);
      next(one.name);
    });
  };
  const next = (name: string): void => {
    held.delete(name);
    const one = lines.get(name)?.shift();
    if (one !== undefined) give(one);
  };
  const leave = (one: Asking): boolean => {
    const line = lines.get(one.name) ?? [];
    const at = line.indexOf(one);
    if (at >= 0) line.splice(at, 1);
    return at >= 0;
  };
  return {
    holders: () => held.size,
    page: () => {
      const mine = new Set<Asking>();
      let told: (() => void)[] = [];
      return {
        request: (name, { signal, steal }, work) => new Promise((resolve, reject) => {
          if (signal !== undefined && steal === true) {
            reject(new DOMException("Not both", "NotSupportedError"));
            return;
          }
          const one = { name, work, resolve, reject };
          mine.add(one);
          signal?.addEventListener("abort", () => { if (leave(one)) reject(aborted()); });
          const holder = held.get(name);
          if (steal === true && holder !== undefined) holder.reject(aborted());
          if (steal === true || holder === undefined) give(one);
          else lines.set(name, [...(lines.get(name) ?? []), one]);
        }),
        suspend: () => {
          for (const one of mine) {
            const had = held.get(one.name) === one;
            if (had) next(one.name);
            if (had || leave(one)) told.push(() => { one.reject(aborted()); });
          }
        },
        wake: () => {
          for (const tell of told) tell();
          told = [];
        },
      };
    },
  };
}
const settled = async (): Promise<void> => { for (let turn = 0; turn < 20; turn += 1) await Promise.resolve(); };

describe("one tab sends for a plan", () => {
  afterEach(() => { vi.useRealTimers(); });

  /** Two tabs of one browser, and what each has been told. */
  function two(): { readonly told: string[]; readonly holders: () => number; readonly tabs: readonly { readonly locks: ReturnType<ReturnType<typeof madeUpLocks>["page"]>; hold(take?: boolean, name?: string): () => void }[] } {
    const browser = madeUpLocks();
    const told: string[] = [];
    const tabs = ["first", "second"].map((tab) => {
      const locks = browser.page();
      return { locks, hold: (take = false, name = "a plan") => browserLock(locks).hold(name, (has) => { told.push(`${tab} ${has ? "has" : "lost"} ${name}`); }, take) };
    });
    return { told, tabs, holders: browser.holders };
  }

  it("the second waits, and has it once the first lets go", async () => {
    const { told, tabs: [first, second] } = two();
    const letGo = first?.hold();
    second?.hold();
    second?.hold(false, "another plan");
    await settled();
    expect(told).toEqual(["first has a plan", "second has another plan"]);
    letGo?.();
    await settled();
    expect(told).toEqual(["first has a plan", "second has another plan", "second has a plan"]);
  });

  it("one that stops waiting is never told that it has it", async () => {
    const { told, holders, tabs: [first, second] } = two();
    const letGo = first?.hold();
    const stopWaiting = second?.hold();
    stopWaiting?.();
    letGo?.();
    await settled();
    expect([told, holders()]).toEqual([["first has a plan"], 0]);
  });

  it("one that takes it has it at once, and the other is told, waits, and has it back after", async () => {
    const { told, tabs: [first, second] } = two();
    first?.hold();
    const letGo = second?.hold(true);
    await settled();
    expect(told).toEqual(["first has a plan", "second has a plan", "first lost a plan"]);
    letGo?.();
    await settled();
    expect(told.slice(3)).toEqual(["first has a plan"]);
  });

  it("the page sleeps with it: the next has it meanwhile, and the page that wakes is told that it has it no longer", async () => {
    const { told, tabs: [first, second] } = two();
    first?.hold();
    const letGo = second?.hold();
    await settled();
    first?.locks.suspend();
    await settled();
    expect(told).toEqual(["first has a plan", "second has a plan"]);
    first?.locks.wake();
    await settled();
    expect(told.slice(2)).toEqual(["first lost a plan"]);
    letGo?.();
    await settled();
    expect(told.slice(3)).toEqual(["first has a plan"]);
  });

  it("the page sleeps while it waits: awake again it waits on, and is not told that it has what another tab has", async () => {
    vi.useFakeTimers();
    const { told, tabs: [first, second] } = two();
    const letGo = first?.hold();
    second?.hold();
    await settled();
    second?.locks.suspend();
    second?.locks.wake();
    await settled();
    vi.advanceTimersByTime(5_000);
    await settled();
    expect(told).toEqual(["first has a plan"]);
    letGo?.();
    await settled();
    expect(told).toEqual(["first has a plan", "second has a plan"]);
  });

  it("a page that lets go while it sleeps, or has let go before it asks again, stands in no line", async () => {
    vi.useFakeTimers();
    const { told, holders, tabs: [first, second] } = two();
    const letGo = first?.hold();
    const stopWaiting = second?.hold();
    await settled();
    second?.locks.suspend();
    second?.locks.wake();
    await settled();
    stopWaiting?.();
    first?.locks.suspend();
    letGo?.();
    first?.locks.wake();
    await settled();
    vi.advanceTimersByTime(5_000);
    await settled();
    expect([told, holders()]).toEqual([["first has a plan"], 0]);
  });

  it("a browser without locks says so, and one that refuses to give any lets the tab send all the same", async () => {
    expect(browserLock(undefined).available).toBe(false);
    const told: boolean[] = [];
    const answer = later<unknown>();
    const lock = browserLock({ request: () => answer.promise });
    const stop = lock.hold("a plan", (has) => { told.push(has); }, false);
    answer.reject(new DOMException("Not here", "SecurityError"));
    await settled();
    expect([lock.available, told]).toEqual([true, [true]]);
    stop();
  });

  it("a browser that refuses every time as if the page had slept is not asked without end", async () => {
    vi.useFakeTimers();
    let asked = 0;
    const lock = browserLock({ request: () => { asked += 1; return Promise.reject(aborted()); } });
    const stop = lock.hold("a plan", () => undefined, false);
    for (let second = 0; second < 5; second += 1) {
      await settled();
      vi.advanceTimersByTime(1_000);
    }
    await settled();
    expect(asked).toBe(6);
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
