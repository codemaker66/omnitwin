import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ARRIVAL_FRAMES_REQUIRED,
  arrivalGateOpen,
  arrivalGateStage,
  startVisibleCeiling,
  type ArrivalGateInputs,
  type VisibilitySource,
} from "../planner-arrival-gate.js";

/** A room other than the drawn hall, known, with its frames in: the gate's open baseline. */
const OPEN: ArrivalGateInputs = {
  covering: true,
  heldElsewhere: false,
  gpuKnown: true,
  roomKnown: true,
  framesSinceEpoch: ARRIVAL_FRAMES_REQUIRED,
  precompilePending: false,
  hallDrawn: false,
  hallSurfacesSettled: false,
  reflectionSettled: false,
  surveyPending: false,
};

describe("the arrival's lift gate", () => {
  it("opens once a known room has its acknowledged frames and nothing else is owed", () => {
    expect(arrivalGateOpen(OPEN)).toBe(true);
  });

  it("holds until the room is known: on /plan/:code the room's read can still be out after the first frames (AL1)", () => {
    expect(arrivalGateOpen({ ...OPEN, roomKnown: false })).toBe(false);
    expect(arrivalGateOpen({ ...OPEN, roomKnown: false, framesSinceEpoch: 40 })).toBe(false);
  });

  it("holds for the frames: fewer than required since the epoch do not open it", () => {
    expect(arrivalGateOpen({ ...OPEN, framesSinceEpoch: ARRIVAL_FRAMES_REQUIRED - 1 })).toBe(false);
    expect(arrivalGateOpen({ ...OPEN, framesSinceEpoch: 0 })).toBe(false);
  });

  it("holds while precompile jobs hold the frame loop (AL2)", () => {
    expect(arrivalGateOpen({ ...OPEN, precompilePending: true })).toBe(false);
  });

  it("holds the drawn hall for its surfaces, then for its reflections, then opens", () => {
    const hall = { ...OPEN, hallDrawn: true };
    expect(arrivalGateOpen({ ...hall, hallSurfacesSettled: false, reflectionSettled: true })).toBe(false);
    expect(arrivalGateOpen({ ...hall, hallSurfacesSettled: true, reflectionSettled: false })).toBe(false);
    expect(arrivalGateOpen({ ...hall, hallSurfacesSettled: true, reflectionSettled: true })).toBe(true);
  });

  it("does not ask the hall's surfaces of a room that is not the drawn hall", () => {
    expect(arrivalGateOpen({ ...OPEN, hallDrawn: false, hallSurfacesSettled: false, reflectionSettled: false })).toBe(true);
  });

  it("holds while a surveyed room asked for is still arriving (AH8)", () => {
    expect(arrivalGateOpen({ ...OPEN, surveyPending: true })).toBe(false);
  });

  it("never opens when the curtain is not covering, another owner holds the view, or the GPU is unknown", () => {
    expect(arrivalGateOpen({ ...OPEN, covering: false })).toBe(false);
    expect(arrivalGateOpen({ ...OPEN, heldElsewhere: true })).toBe(false);
    expect(arrivalGateOpen({ ...OPEN, gpuKnown: false })).toBe(false);
  });

  it("names the GPU stage until a known room has drawn, then the surfaces stage", () => {
    expect(arrivalGateStage({ gpuKnown: false, roomKnown: true, framesSinceEpoch: 1 })).toBe("gpu");
    expect(arrivalGateStage({ gpuKnown: true, roomKnown: false, framesSinceEpoch: 1 })).toBe("gpu");
    expect(arrivalGateStage({ gpuKnown: true, roomKnown: true, framesSinceEpoch: 0 })).toBe("gpu");
    expect(arrivalGateStage({ gpuKnown: true, roomKnown: true, framesSinceEpoch: 1 })).toBe("surfaces");
  });
});

class FakeDocument implements VisibilitySource {
  hidden = false;
  private readonly listeners = new Set<() => void>();
  addEventListener(_type: "visibilitychange", listener: () => void): void { this.listeners.add(listener); }
  removeEventListener(_type: "visibilitychange", listener: () => void): void { this.listeners.delete(listener); }
  show(visible: boolean): void {
    this.hidden = !visible;
    for (const listener of [...this.listeners]) listener();
  }
  get listening(): number { return this.listeners.size; }
}

describe("the arrival's ceiling counts visible time only (AH2)", () => {
  let clock = 0;
  const now = (): number => clock;
  const advance = (ms: number): void => { clock += ms; vi.advanceTimersByTime(ms); };

  beforeEach(() => {
    clock = 0;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  });
  afterEach(() => { vi.useRealTimers(); });

  it("lifts after the limit of visible time", () => {
    const page = new FakeDocument();
    const elapsed = vi.fn();
    startVisibleCeiling(16_000, elapsed, page, now);
    advance(15_999);
    expect(elapsed).not.toHaveBeenCalled();
    advance(1);
    expect(elapsed).toHaveBeenCalledTimes(1);
    expect(page.listening).toBe(0);
  });

  it("does not count time while the tab is hidden, and resumes where it left off", () => {
    const page = new FakeDocument();
    const elapsed = vi.fn();
    startVisibleCeiling(16_000, elapsed, page, now);
    advance(10_000);
    page.show(false);
    advance(60_000);
    expect(elapsed).not.toHaveBeenCalled();
    page.show(true);
    advance(5_999);
    expect(elapsed).not.toHaveBeenCalled();
    advance(1);
    expect(elapsed).toHaveBeenCalledTimes(1);
  });

  it("waits for the tab to be shown when it starts hidden (a link opened in a background tab)", () => {
    const page = new FakeDocument();
    page.hidden = true;
    const elapsed = vi.fn();
    startVisibleCeiling(16_000, elapsed, page, now);
    advance(30_000);
    expect(elapsed).not.toHaveBeenCalled();
    page.show(true);
    advance(16_000);
    expect(elapsed).toHaveBeenCalledTimes(1);
  });

  it("stops for good when stopped, leaving no listener behind", () => {
    const page = new FakeDocument();
    const elapsed = vi.fn();
    const stop = startVisibleCeiling(16_000, elapsed, page, now);
    advance(8_000);
    stop();
    page.show(false);
    page.show(true);
    advance(30_000);
    expect(elapsed).not.toHaveBeenCalled();
    expect(page.listening).toBe(0);
  });
});
