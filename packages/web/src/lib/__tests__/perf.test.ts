import { describe, it, expect, beforeEach } from "vitest";
import {
  getPerfBudget,
  ratePerformance,
  formatFrameTime,
  formatTriangles,
  TOGGLE_KEY,
  type PerfBudget,
} from "../perf.js";
import type { DeviceTier } from "../device-tier.js";
import { INITIAL_PERF_METRICS, usePerfStore } from "../../stores/perf-store.js";

// ---------------------------------------------------------------------------
// getPerfBudget
// ---------------------------------------------------------------------------

describe("getPerfBudget", () => {
  const tiers: readonly DeviceTier[] = ["poster", "low", "medium", "high"];

  for (const tier of tiers) {
    it(`returns valid budget for ${tier} tier`, () => {
      const budget = getPerfBudget(tier);
      expect(budget.targetFrameTimeMs).toBeGreaterThan(0);
      expect(budget.warningThresholdMs).toBeGreaterThan(0);
      expect(budget.criticalThresholdMs).toBeGreaterThan(0);
      expect(budget.maxDrawCalls).toBeGreaterThanOrEqual(0);
      expect(budget.maxTriangles).toBeGreaterThanOrEqual(0);
    });
  }

  it("thresholds are ordered: target < warning < critical", () => {
    for (const tier of tiers) {
      const budget = getPerfBudget(tier);
      expect(budget.targetFrameTimeMs).toBeLessThan(budget.warningThresholdMs);
      expect(budget.warningThresholdMs).toBeLessThan(budget.criticalThresholdMs);
    }
  });

  it("maxDrawCalls increases with tier", () => {
    const poster = getPerfBudget("poster").maxDrawCalls;
    const low = getPerfBudget("low").maxDrawCalls;
    const medium = getPerfBudget("medium").maxDrawCalls;
    const high = getPerfBudget("high").maxDrawCalls;
    expect(poster).toBeLessThan(low);
    expect(low).toBeLessThan(medium);
    expect(medium).toBeLessThan(high);
  });

  it("maxTriangles matches quality settings progression", () => {
    const poster = getPerfBudget("poster").maxTriangles;
    const low = getPerfBudget("low").maxTriangles;
    const medium = getPerfBudget("medium").maxTriangles;
    const high = getPerfBudget("high").maxTriangles;
    expect(poster).toBeLessThan(low);
    expect(low).toBeLessThan(medium);
    expect(medium).toBeLessThan(high);
  });

  it("poster and low target 30fps (33.33ms)", () => {
    expect(getPerfBudget("poster").targetFrameTimeMs).toBeCloseTo(33.33, 0);
    expect(getPerfBudget("low").targetFrameTimeMs).toBeCloseTo(33.33, 0);
  });

  it("medium and high target 60fps (16.67ms)", () => {
    expect(getPerfBudget("medium").targetFrameTimeMs).toBeCloseTo(16.67, 0);
    expect(getPerfBudget("high").targetFrameTimeMs).toBeCloseTo(16.67, 0);
  });
});

// ---------------------------------------------------------------------------
// ratePerformance
// ---------------------------------------------------------------------------

describe("ratePerformance", () => {
  const budget: PerfBudget = {
    targetFrameTimeMs: 16.67,
    warningThresholdMs: 33.33,
    criticalThresholdMs: 66.67,
    maxDrawCalls: 100,
    maxTriangles: 80_000,
  };

  it("returns 'good' when frame time is within warning threshold", () => {
    expect(ratePerformance(16.67, budget)).toBe("good");
  });

  it("returns 'good' at exactly the warning threshold", () => {
    expect(ratePerformance(33.33, budget)).toBe("good");
  });

  it("returns 'warning' just above warning threshold", () => {
    expect(ratePerformance(33.34, budget)).toBe("warning");
  });

  it("returns 'warning' at exactly the critical threshold", () => {
    expect(ratePerformance(66.67, budget)).toBe("warning");
  });

  it("returns 'critical' above critical threshold", () => {
    expect(ratePerformance(66.68, budget)).toBe("critical");
  });

  it("returns 'good' for zero frame time", () => {
    expect(ratePerformance(0, budget)).toBe("good");
  });
});

// ---------------------------------------------------------------------------
// formatFrameTime
// ---------------------------------------------------------------------------

describe("formatFrameTime", () => {
  it("formats with one decimal place and ms suffix", () => {
    expect(formatFrameTime(16.67)).toBe("16.7ms");
  });

  it("formats zero", () => {
    expect(formatFrameTime(0)).toBe("0.0ms");
  });

  it("formats large values", () => {
    expect(formatFrameTime(100.5)).toBe("100.5ms");
  });
});

// ---------------------------------------------------------------------------
// formatTriangles
// ---------------------------------------------------------------------------

describe("formatTriangles", () => {
  it("shows plain number below 1000", () => {
    expect(formatTriangles(500)).toBe("500");
  });

  it("shows K suffix for thousands", () => {
    expect(formatTriangles(12_345)).toBe("12.3K");
  });

  it("shows M suffix for millions", () => {
    expect(formatTriangles(1_234_567)).toBe("1.2M");
  });

  it("formats zero", () => {
    expect(formatTriangles(0)).toBe("0");
  });

  it("shows K suffix at exactly 1000", () => {
    expect(formatTriangles(1000)).toBe("1.0K");
  });

  it("shows M suffix at exactly 1000000", () => {
    expect(formatTriangles(1_000_000)).toBe("1.0M");
  });
});

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

describe("TOGGLE_KEY", () => {
  it("is a non-empty string", () => {
    expect(TOGGLE_KEY.length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// usePerfStore (Zustand store)
// ---------------------------------------------------------------------------

describe("usePerfStore", () => {
  beforeEach(() => {
    usePerfStore.setState({
      metrics: { ...INITIAL_PERF_METRICS },
      visible: false,
    });
  });

  it("defaults to invisible", () => {
    expect(usePerfStore.getState().visible).toBe(false);
  });

  it("defaults to zero metrics with good rating", () => {
    const { metrics } = usePerfStore.getState();
    expect(metrics.fps).toBe(0);
    expect(metrics.frameTimeMs).toBe(0);
    expect(metrics.drawCalls).toBe(0);
    expect(metrics.triangles).toBe(0);
    expect(metrics.rating).toBe("good");
  });

  it("update() sets metrics", () => {
    usePerfStore.getState().update({
      fps: 60,
      frameTimeMs: 16.67,
      drawCalls: 42,
      triangles: 12_345,
      rating: "good",
    });
    const { metrics } = usePerfStore.getState();
    expect(metrics.fps).toBe(60);
    expect(metrics.drawCalls).toBe(42);
    expect(metrics.triangles).toBe(12_345);
  });

  it("toggle() flips visible from false to true", () => {
    usePerfStore.getState().toggle();
    expect(usePerfStore.getState().visible).toBe(true);
  });

  it("toggle() twice restores original visibility", () => {
    usePerfStore.getState().toggle();
    usePerfStore.getState().toggle();
    expect(usePerfStore.getState().visible).toBe(false);
  });

  it("update() replaces previous metrics completely", () => {
    usePerfStore.getState().update({
      fps: 60,
      frameTimeMs: 16.67,
      drawCalls: 42,
      triangles: 80_000,
      rating: "good",
    });
    usePerfStore.getState().update({
      fps: 15,
      frameTimeMs: 66.67,
      drawCalls: 300,
      triangles: 500_000,
      rating: "critical",
    });
    const { metrics } = usePerfStore.getState();
    expect(metrics.fps).toBe(15);
    expect(metrics.rating).toBe("critical");
    expect(metrics.triangles).toBe(500_000);
  });
});
