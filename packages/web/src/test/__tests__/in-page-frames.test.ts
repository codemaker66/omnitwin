import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { framesWatchedInPage, watchFramesInPage } from "../in-page-frames.js";

// The page's clock and its frames, by hand: `draw` is one frame after so many milliseconds.
describe("the frames that the production route pass reads", () => {
  let now = 0;
  let waiting: ((at: number) => void)[] = [];
  const draw = (after: number): void => {
    now += after;
    const due = waiting;
    waiting = [];
    for (const one of due) one(now);
  };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    now = 1_000;
    waiting = [];
    vi.spyOn(performance, "now").mockImplementation(() => now);
    vi.stubGlobal("requestAnimationFrame", (one: (at: number) => void) => waiting.push(one));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("reads a page that stands still from beginning to end as one long frame, never as none", async () => {
    watchFramesInPage();
    const read = framesWatchedInPage(1_200);
    vi.advanceTimersByTime(1_200);
    draw(1_900);
    expect(await read).toEqual([1_900]);
  });

  it("writes down what the page did while it was being used, and for the time after", async () => {
    watchFramesInPage();
    draw(16);
    // A press that holds the page up.
    draw(400);
    draw(17);
    const read = framesWatchedInPage(30);
    draw(16);
    vi.advanceTimersByTime(30);
    draw(16);
    expect(await read).toEqual([16, 400, 17, 16, 16]);
    // The watch is over: nothing is asked of the page any more.
    draw(16);
    expect(waiting).toHaveLength(0);
  });

  it("takes a frame whose own time lies before the watch began for no time, never for less", async () => {
    watchFramesInPage();
    now -= 5;
    draw(0);
    now += 5;
    const read = framesWatchedInPage(0);
    vi.advanceTimersByTime(0);
    draw(16);
    expect(await read).toEqual([0, 16]);
  });

  it("says so when the page that was watched has been left", async () => {
    await expect(framesWatchedInPage(0)).rejects.toThrow("No frames are being watched");
  });
});
