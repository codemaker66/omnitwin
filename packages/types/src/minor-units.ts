// Money in whole pence. This module imports nothing, on purpose: proposal.ts
// reads schedule.ts, which takes shares as deposits.ts does, and that reads
// proposal.ts. All three take these from here, so none goes round in a circle.

/** The most one amount can be: a million pounds. */
export const MAX_MINOR_UNIT_AMOUNT = 100_000_000;

/** 100% in basis points. */
export const MAX_DEPOSIT_BASIS_POINTS = 10_000;

/**
 * A percentage of a total in whole minor units, a half penny rounding up.
 * Exact integer arithmetic: the largest total (100,000,000) times 10,000 basis
 * points stays far inside Number.MAX_SAFE_INTEGER.
 */
export function depositFromPercent(totalMinor: number, basisPoints: number): number {
  if (!Number.isSafeInteger(totalMinor) || totalMinor < 0) throw new RangeError("total must be a non-negative integer of minor units");
  if (!Number.isInteger(basisPoints) || basisPoints < 0 || basisPoints > MAX_DEPOSIT_BASIS_POINTS) {
    throw new RangeError("basis points must be an integer from 0 to 10,000");
  }
  return Math.floor((totalMinor * basisPoints + 5_000) / 10_000);
}
