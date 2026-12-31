/** A point on a plan that is drawn with North at the top: x to the right, z down it. */
interface ChairAt { readonly x: number; readonly z: number }

const WAYS = ["right of", "below", "below", "below", "left of", "above", "above", "above"] as const;
const ASIDE = ["", ", to the right", "", ", to the left", "", ", to the left", "", ", to the right"] as const;

/**
 * Where a chair stands whose number a drawing has no room for, told by the
 * nearest chair that has its number there: "right of 14", "above 3, to the
 * right". `chairs` are all that stand on the plan: where another is nearer to
 * the number the same way, that number is passed over, so that the words lead
 * to one chair and no other. "Near 14" is said where they cannot.
 */
export function besideNumber(chair: ChairAt, numbered: readonly (ChairAt & { readonly number: number })[], chairs: readonly ChairAt[]): string | null {
  const away = (a: ChairAt, b: ChairAt): number => Math.hypot(a.x - b.x, a.z - b.z);
  const wayTo = (from: ChairAt, to: ChairAt): number => (Math.round(Math.atan2(to.z - from.z, to.x - from.x) / (Math.PI / 4)) + 8) % 8;
  const near = numbered.filter((other) => away(chair, other) > 0).sort((a, b) => away(chair, a) - away(chair, b)).slice(0, 8);
  const from = near.find((one) => !chairs.some((other) => away(one, other) > 0 && away(one, other) < away(one, chair) - 1e-6 && wayTo(one, other) === wayTo(one, chair)));
  if (from === undefined) return near[0] === undefined ? null : `near ${String(near[0].number)}`;
  return `${WAYS[wayTo(from, chair)] ?? ""} ${String(from.number)}${ASIDE[wayTo(from, chair)] ?? ""}`;
}
