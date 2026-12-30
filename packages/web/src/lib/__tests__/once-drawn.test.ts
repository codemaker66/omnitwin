import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { onceDrawn } from "../once-drawn.js";

const seen: string[] = [];

beforeEach(() => {
  seen.length = 0;
  vi.useFakeTimers();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  Reflect.deleteProperty(document, "visibilityState");
});

describe("onceDrawn", () => {
  it("settles after the next drawing, and after everything else that this drawing was asked to do first", async () => {
    void onceDrawn().then(() => seen.push("drawn"));
    window.requestAnimationFrame(() => {
      seen.push("frame");
      void Promise.resolve().then(() => seen.push("what the frame led to"));
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(seen).toEqual([]);
    await vi.advanceTimersByTimeAsync(20);
    expect(seen).toEqual(["frame", "what the frame led to", "drawn"]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("settles at once on a page that nobody can see, which is never drawn", async () => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    void onceDrawn().then(() => seen.push("drawn"));
    await vi.advanceTimersByTimeAsync(0);
    expect(seen).toEqual(["drawn"]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("waits a second and no longer for a browser that draws nothing", async () => {
    vi.spyOn(window, "requestAnimationFrame").mockReturnValue(1);
    void onceDrawn().then(() => seen.push("given up"));
    await vi.advanceTimersByTimeAsync(999);
    expect(seen).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(seen).toEqual(["given up"]);
  });
});
