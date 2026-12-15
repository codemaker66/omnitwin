import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { REFUSED_SAVE_WAITS_MS, RefusedSaveWaits, SAVES_IN_A_ROW, waitBeforeSavingAgain } from "../refused-save.js";

// ---------------------------------------------------------------------------
// When a save refused in the live room goes again: a few at once, then after
// waits that grow and are never the same for two planners, and that hold one
// layout's opening back, never another's.
// ---------------------------------------------------------------------------

const CONFIG = "00000000-0000-4000-8000-00000000c0f1";
const OTHER = "00000000-0000-4000-8000-00000000c0f2";

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe("the waits between tries", () => {
  it("goes three times in a row before the first wait", () => {
    expect(SAVES_IN_A_ROW).toBe(3);
  });

  it("waits between half and all of 1, 2, 4 and then 8 seconds, each time after", () => {
    const longest = [1_000, 2_000, 4_000, 8_000, 8_000, 8_000];
    longest.forEach((most, waitsSoFar) => {
      expect(waitBeforeSavingAgain(waitsSoFar, () => 0)).toBe(most / 2);
      expect(waitBeforeSavingAgain(waitsSoFar, () => 0.999_999)).toBe(most);
    });
    expect(REFUSED_SAVE_WAITS_MS).toEqual([1_000, 2_000, 4_000, 8_000]);
  });

  it("does not have two planners refused together wait the same, so they do not meet again in step", () => {
    const one = [0.1, 0.7, 0.3, 0.9];
    const other = [0.6, 0.2, 0.8, 0.4];
    for (let waitsSoFar = 0; waitsSoFar < 4; waitsSoFar += 1) {
      const first = waitBeforeSavingAgain(waitsSoFar, () => one[waitsSoFar] ?? 0);
      const second = waitBeforeSavingAgain(waitsSoFar, () => other[waitsSoFar] ?? 0);
      expect(Math.abs(first - second)).toBeGreaterThanOrEqual(REFUSED_SAVE_WAITS_MS[waitsSoFar]! * 0.1);
    }
  });

  it("keeps a wait within its bounds whatever the random source says", () => {
    for (const drawn of [Number.NaN, -1, 2, Number.POSITIVE_INFINITY]) {
      const ms = waitBeforeSavingAgain(0, () => drawn);
      expect(ms).toBeGreaterThanOrEqual(500);
      expect(ms).toBeLessThanOrEqual(1_000);
    }
  });

  it("fits at most eighteen runs of tries in a minute, so at most 54 saves and 54 reads", () => {
    let at = 0;
    let runs = 1;
    for (let waitsSoFar = 0; ; waitsSoFar += 1) {
      at += waitBeforeSavingAgain(waitsSoFar, () => 0);
      if (at >= 60_000) break;
      runs += 1;
    }
    expect(runs).toBe(18);
    expect(runs * SAVES_IN_A_ROW).toBe(54);
  });
});

describe("a wait for one layout", () => {
  it("tries again when it ends, and grows each time until a save lands", () => {
    const waits = new RefusedSaveWaits(() => 0);
    const tries: number[] = [];
    expect(waits.wait(1, CONFIG, () => { tries.push(Date.now()); })).toBe(500);
    expect(waits.waiting(1, CONFIG)).toBe(true);
    vi.advanceTimersByTime(499);
    expect(tries).toHaveLength(0);
    vi.advanceTimersByTime(1);
    expect(tries).toHaveLength(1);
    expect(waits.waiting(1, CONFIG)).toBe(false);
    expect(waits.wait(1, CONFIG, () => undefined)).toBe(1_000);
    expect(waits.wait(1, CONFIG, () => undefined)).toBe(2_000);
    waits.stop();
    expect(waits.waiting(1, CONFIG)).toBe(false);
    expect(waits.wait(1, CONFIG, () => undefined)).toBe(500);
  });

  it("ends without its try when a save goes first, which is that try", () => {
    const waits = new RefusedSaveWaits(() => 0);
    let tried = false;
    waits.wait(1, CONFIG, () => { tried = true; });
    waits.sending(1, CONFIG);
    expect(waits.waiting(1, CONFIG)).toBe(false);
    vi.advanceTimersByTime(10_000);
    expect(tried).toBe(false);
    // The waits still grow: the save sent was not yet seen to land.
    expect(waits.wait(1, CONFIG, () => undefined)).toBe(1_000);
  });

  it("holds back neither another layout nor another opening of this one, and a save there ends it", () => {
    const waits = new RefusedSaveWaits(() => 0);
    let tried = false;
    waits.wait(1, CONFIG, () => { tried = true; });
    expect(waits.waiting(1, OTHER)).toBe(false);
    expect(waits.waiting(2, CONFIG)).toBe(false);
    waits.sending(2, CONFIG);
    vi.advanceTimersByTime(10_000);
    expect(tried).toBe(false);
    // That opening starts from the shortest wait.
    expect(waits.wait(2, CONFIG, () => undefined)).toBe(500);
  });
});
