import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextBackoffMs } from "../../pages/diary/lib/live-protocol.js";
import { comeBack, readWhenLookedAt, RETURN_SPREAD_MS } from "../when-looked-at.js";

function show(state: "visible" | "hidden"): void {
  Object.defineProperty(document, "visibilityState", { value: state, configurable: true });
  document.dispatchEvent(new Event("visibilitychange"));
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  show("visible");
});

describe("readWhenLookedAt", () => {
  it("reads at once, each time, on a page in view", () => {
    const read = vi.fn();
    const reading = readWhenLookedAt(read);
    reading.ask();
    reading.ask();
    expect(read).toHaveBeenCalledTimes(2);
    show("hidden");
    show("visible");
    expect(read).toHaveBeenCalledTimes(2);
    reading.stop();
  });

  it("reads once when a hidden page is looked at, however often it was asked for", () => {
    const read = vi.fn();
    const reading = readWhenLookedAt(read);
    show("hidden");
    for (let times = 0; times < 5; times += 1) reading.ask();
    expect(read).not.toHaveBeenCalled();
    show("visible");
    expect(read).toHaveBeenCalledTimes(1);
    show("hidden");
    show("visible");
    expect(read).toHaveBeenCalledTimes(1);
    reading.stop();
  });

  it("owes nothing once it is stopped", () => {
    const read = vi.fn();
    const reading = readWhenLookedAt(read);
    show("hidden");
    reading.ask();
    reading.stop();
    show("visible");
    expect(read).not.toHaveBeenCalled();
  });
});

describe("comeBack", () => {
  it("adds hardly anything to the wait of a page in view", () => {
    const connect = vi.fn();
    vi.spyOn(Math, "random").mockReturnValue(1);
    comeBack(0, connect);
    vi.advanceTimersByTime(nextBackoffMs(0) + RETURN_SPREAD_MS.inView - 1);
    expect(connect).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(connect).toHaveBeenCalledTimes(1);
  });

  it("spreads hidden pages widely, and never before their wait", () => {
    const connect = vi.fn();
    show("hidden");
    const chance = vi.spyOn(Math, "random").mockReturnValue(1);
    comeBack(2, connect);
    vi.advanceTimersByTime(nextBackoffMs(2) + RETURN_SPREAD_MS.hidden - 1);
    expect(connect).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(connect).toHaveBeenCalledTimes(1);
    chance.mockReturnValue(0);
    comeBack(2, connect);
    vi.advanceTimersByTime(nextBackoffMs(2) - 1);
    expect(connect).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(connect).toHaveBeenCalledTimes(2);
  });

  it("spreads a hidden page's line no wider than the line asks for", () => {
    const connect = vi.fn();
    show("hidden");
    vi.spyOn(Math, "random").mockReturnValue(1);
    comeBack(0, connect, RETURN_SPREAD_MS.inView);
    vi.advanceTimersByTime(nextBackoffMs(0) + RETURN_SPREAD_MS.inView);
    expect(connect).toHaveBeenCalledTimes(1);
  });

  it("comes back at once, and once, when a hidden page is looked at", () => {
    const connect = vi.fn();
    show("hidden");
    comeBack(5, connect);
    vi.advanceTimersByTime(1_000);
    show("visible");
    expect(connect).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(60_000);
    show("hidden");
    show("visible");
    expect(connect).toHaveBeenCalledTimes(1);
  });

  it("does not come back once it is called off, by its wait or by a look", () => {
    const connect = vi.fn();
    show("hidden");
    comeBack(0, connect)();
    show("visible");
    vi.advanceTimersByTime(60_000);
    expect(connect).not.toHaveBeenCalled();
  });
});
