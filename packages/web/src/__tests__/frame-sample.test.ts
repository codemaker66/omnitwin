import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { frameFaults, recordFramesInPage, summarizeFrames, type FrameBudget, type FrameSample } from "../test/frame-sample.js";

const IDLE: FrameBudget = { targetMs: 16.7, p95Ms: 18.5, sustained: 1, longestMs: null };
const IN_USE: FrameBudget = { ...IDLE, longestMs: 200 };
const smooth = (count: number): readonly number[] => Array.from({ length: count }, () => 16.7);
const faultsOf = (sample: FrameSample, budget: FrameBudget): readonly string[] => frameFaults(summarizeFrames(sample, 1200, budget), budget);

describe("a sample of frames against the live route pass's budget", () => {
  it("passes a page that draws sixty frames a second", () => {
    expect(faultsOf({ intervalsMs: smooth(72), inputs: 0 }, IDLE)).toEqual([]);
    expect(faultsOf({ intervalsMs: smooth(80), inputs: 3 }, IN_USE)).toEqual([]);
  });

  it("counts no frames at all as nothing shown, not as a perfect page", () => {
    expect(faultsOf({ intervalsMs: [], inputs: 0 }, IDLE)).toEqual(["only 0 frames came where at least 35 are needed to judge by"]);
  });

  it("needs half the frames a smooth page would have drawn", () => {
    expect(faultsOf({ intervalsMs: smooth(35), inputs: 0 }, IDLE)).toEqual([]);
    expect(faultsOf({ intervalsMs: smooth(34), inputs: 0 }, IDLE)).toHaveLength(1);
  });

  it("keeps the budgets the pass always had: one slow frame in twenty, and never two in a row", () => {
    expect(faultsOf({ intervalsMs: [...smooth(71), 40], inputs: 0 }, IDLE)).toEqual([]);
    expect(faultsOf({ intervalsMs: [...smooth(70), 40, 40], inputs: 0 }, IDLE)).toEqual(["2 frames in a row took over 18.5 ms, more than 1"]);
    const oneInTen = Array.from({ length: 72 }, (_, at) => at % 10 === 0 ? 40 : 16.7);
    expect(faultsOf({ intervalsMs: oneInTen, inputs: 0 }, IDLE)).toEqual(["one frame in twenty took 40.0 ms or more, over 18.5 ms"]);
  });

  it("does not let one long stall pass while the page is being used", () => {
    const stalled = { intervalsMs: [...smooth(40), 300, ...smooth(40)], inputs: 1 };
    expect(faultsOf(stalled, IN_USE)).toEqual(["one frame took 300 ms, over 200 ms"]);
    expect(faultsOf({ ...stalled, intervalsMs: [...smooth(40), 200, ...smooth(40)] }, IN_USE)).toEqual([]);
  });

  it("says so when the page was never used while it was being recorded", () => {
    expect(faultsOf({ intervalsMs: smooth(80), inputs: 0 }, IN_USE)).toEqual(["the page was given no input while its frames were recorded"]);
  });
});

describe("the recorder in the page", () => {
  let now = 0;
  let waiting: FrameRequestCallback | null = null;
  /** Lets the page draw its next frame at this time. */
  const drawAt = (time: number): void => {
    now = time;
    const callback = waiting;
    waiting = null;
    callback?.(time);
  };

  beforeEach(() => {
    now = 0;
    waiting = null;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    vi.spyOn(performance, "now").mockImplementation(() => now);
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      waiting = callback;
      return 1;
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("counts the wait for the first frame", async () => {
    const sample = recordFramesInPage().finish(1200);
    drawAt(1500);
    expect(await sample).toEqual({ intervalsMs: [1500], inputs: 0 });
  });

  it("records what happens before it is told to finish, and for as long as it is told after", async () => {
    const letGo = vi.spyOn(window, "removeEventListener");
    const recorder = recordFramesInPage();
    drawAt(10);
    window.dispatchEvent(new Event("wheel"));
    drawAt(310);
    const sample = recorder.finish(100);
    window.dispatchEvent(new Event("keydown"));
    drawAt(400);
    drawAt(420);
    window.dispatchEvent(new Event("keydown"));
    drawAt(440);
    expect(await sample).toEqual({ intervalsMs: [10, 300, 90, 20], inputs: 2 });
    expect(waiting).toBeNull();
    // A page is recorded twice, one time after the other: nothing of the first may go on listening.
    expect(letGo.mock.calls.map(([kind]) => kind)).toEqual(["wheel", "keydown", "pointermove"]);
  });

  it("answers for a page that stops drawing", async () => {
    const recorder = recordFramesInPage();
    drawAt(16);
    const sample = recorder.finish(1200);
    vi.advanceTimersByTime(6_200);
    expect(await sample).toEqual({ intervalsMs: [16], inputs: 0 });
  });
});
