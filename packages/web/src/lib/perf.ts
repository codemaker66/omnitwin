// ---------------------------------------------------------------------------
// Performance monitoring utilities — pure functions, fully testable
// ---------------------------------------------------------------------------

import type { DeviceTier } from "./device-tier.js";

// ---------------------------------------------------------------------------
// Performance rating
// ---------------------------------------------------------------------------

export type PerfRating = "good" | "warning" | "critical";

// ---------------------------------------------------------------------------
// Performance budget per device tier
// ---------------------------------------------------------------------------

export interface PerfBudget {
  readonly targetFrameTimeMs: number;
  readonly warningThresholdMs: number;
  readonly criticalThresholdMs: number;
  readonly maxDrawCalls: number;
  readonly maxTriangles: number;
}

const PERF_BUDGETS: Record<DeviceTier, PerfBudget> = {
  poster: {
    targetFrameTimeMs: 33.33,
    warningThresholdMs: 50,
    criticalThresholdMs: 100,
    maxDrawCalls: 10,
    maxTriangles: 0,
  },
  low: {
    targetFrameTimeMs: 33.33,
    warningThresholdMs: 50,
    criticalThresholdMs: 100,
    maxDrawCalls: 50,
    maxTriangles: 20_000,
  },
  medium: {
    targetFrameTimeMs: 16.67,
    warningThresholdMs: 33.33,
    criticalThresholdMs: 66.67,
    maxDrawCalls: 100,
    maxTriangles: 80_000,
  },
  high: {
    targetFrameTimeMs: 16.67,
    warningThresholdMs: 33.33,
    criticalThresholdMs: 66.67,
    maxDrawCalls: 200,
    maxTriangles: 250_000,
  },
};

/**
 * Returns performance budget thresholds for a given device tier.
 */
export function getPerfBudget(tier: DeviceTier): PerfBudget {
  return PERF_BUDGETS[tier];
}

// ---------------------------------------------------------------------------
// Performance rating
// ---------------------------------------------------------------------------

/**
 * Rates performance based on frame time against budget thresholds.
 * - "good": at or below warning threshold
 * - "warning": above warning but at or below critical threshold
 * - "critical": above critical threshold
 */
export function ratePerformance(frameTimeMs: number, budget: PerfBudget): PerfRating {
  if (frameTimeMs <= budget.warningThresholdMs) return "good";
  if (frameTimeMs <= budget.criticalThresholdMs) return "warning";
  return "critical";
}

// ---------------------------------------------------------------------------
// Metric formatting for display
// ---------------------------------------------------------------------------

/**
 * Formats frame time in milliseconds with one decimal place.
 */
export function formatFrameTime(ms: number): string {
  return `${ms.toFixed(1)}ms`;
}

/**
 * Formats a triangle count with K/M suffixes for readability.
 */
export function formatTriangles(count: number): string {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(1)}K`;
  return count.toString();
}

/** Keyboard code for the overlay toggle key (backtick). */
export const TOGGLE_KEY = "Backquote";
