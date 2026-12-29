// ---------------------------------------------------------------------------
// money — exact currency arithmetic in integer minor units (pence).
//
// Money is NEVER represented as a floating-point major-unit number internally:
// 0.1 + 0.2 ≠ 0.3 in IEEE-754, and "× 100 / 100" rounding loses pennies under
// accumulation. Every amount here is an integer count of minor units (pence for
// GBP), so addition and integer scaling are exact, and the only place rounding
// happens is one explicit, documented step with a chosen rounding mode.
//
// Pure and deterministic. All amounts are assumed to sit within
// Number.MAX_SAFE_INTEGER, which holds for any realistic venue quote.
// ---------------------------------------------------------------------------

import { settledOnHalf } from "@omnitwin/types";

/** An integer count of minor units (e.g. pence). Exact under +, −, × integer. */
export type Minor = number;

/**
 * Rounding mode applied when a computation produces a fractional minor unit.
 * `half-even` (banker's rounding) is the default: it rounds ties to the nearest
 * even unit, which removes the upward bias of always rounding halves up and is
 * the convention used by most financial libraries and IEEE-754 itself.
 */
export type RoundingMode = "half-even" | "half-up" | "half-down" | "ceil" | "floor";

/**
 * Round a real number to an integer under the given mode. Total function. A
 * value that only the computer's own fractions keep off a whole or a half is
 * taken as standing on it, so an exact tie is rounded as one.
 */
export function roundToInt(value: number, mode: RoundingMode = "half-even"): number {
  if (!Number.isFinite(value)) return 0;
  const settled = settledOnHalf(value);
  const floor = Math.floor(settled);
  const frac = settled - floor;

  if (frac === 0) return floor;
  switch (mode) {
    case "floor":
      return floor;
    case "ceil":
      return floor + 1;
    case "half-up":
      return frac >= 0.5 ? floor + 1 : floor;
    case "half-down":
      return frac > 0.5 ? floor + 1 : floor;
    case "half-even":
      if (frac < 0.5) return floor;
      if (frac > 0.5) return floor + 1;
      return floor % 2 === 0 ? floor : floor + 1; // tie → nearest even
  }
}

/** Convert a major-unit amount (e.g. £12.50) to exact minor units (1250). */
export function poundsToMinor(major: number, mode: RoundingMode = "half-even"): Minor {
  // major may be a float from the DB; one rounding step pins it to whole pence.
  return roundToInt(major * 100, mode);
}

/** Convert minor units back to a major-unit number for display/serialisation. */
export function minorToMajor(minor: Minor): number {
  return minor / 100;
}

/** Multiply by an integer quantity — exact, no rounding. Throws on non-integers
 *  so a fractional quantity can't silently lose precision; use `scaleMinor`. */
export function multiplyMinor(minor: Minor, quantity: number): Minor {
  if (!Number.isInteger(quantity)) {
    throw new RangeError(`multiplyMinor requires an integer quantity, got ${String(quantity)}`);
  }
  return minor * quantity;
}

/** Scale by an arbitrary real factor (rate, fractional hours), rounding once. */
export function scaleMinor(minor: Minor, factor: number, mode: RoundingMode = "half-even"): Minor {
  return roundToInt(minor * factor, mode);
}

/** Exact sum of minor amounts. */
export function sumMinor(values: readonly Minor[]): Minor {
  let total = 0;
  for (const v of values) total += v;
  return total;
}
