// ---------------------------------------------------------------------------
// Whole pennies out of a multiplication
//
// A price times a percentage can land exactly on a half penny, and the venue's
// rule for that is the even penny. A computer's own fractions miss the half by
// a hair (115 x 1.1 comes out as 126.50000000000001, 170 x 1.15 as
// 195.49999999999997), so the tie is never seen and the penny goes the wrong
// way. The estimate on the API and the price list in the browser both round
// through here, so that they give one price.
// ---------------------------------------------------------------------------

/**
 * The value, set exactly on the whole or half it stands on when only the
 * computer's own fractions keep it off: within four units of its last place,
 * which is all that a price times a few percentages can gather. The smallest
 * real difference a percentage makes is thousands of times larger.
 */
export function settledOnHalf(value: number): number {
  const nearest = Math.round(value * 2) / 2;
  return Math.abs(value - nearest) <= Math.abs(value) * 4 * Number.EPSILON ? nearest : value;
}

/** To the nearest whole, a tie to the even one. */
export function roundHalfEven(value: number): number {
  const settled = settledOnHalf(value);
  const floor = Math.floor(settled);
  const fraction = settled - floor;
  if (fraction !== 0.5) return fraction < 0.5 ? floor : floor + 1;
  return floor % 2 === 0 ? floor : floor + 1;
}
