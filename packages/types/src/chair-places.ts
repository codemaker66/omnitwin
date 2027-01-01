/** A point on a plan that is drawn with North at the top: x to the right, z down it. */
interface ChairAt { readonly x: number; readonly z: number }

const WAYS = ["right of", "below", "below", "below", "left of", "above", "above", "above"] as const;
const ASIDE = ["", ", to the right", "", ", to the left", "", ", to the left", "", ", to the right"] as const;

/** How far the next chair is at the most, and how far one can be that is still near, in metres. */
const NEXT_M = 1.3, NEAR_M = 2.5;

/**
 * Where a chair stands whose number a drawing has no room for, told by the
 * chair next to it that has its number there: "right of 14", "above 3, to the
 * right". `numbered` are numbers that stand on one chair each, and `chairs` all
 * that stand on the plan: where another is nearer to the number the same way,
 * that number is passed over, so that the words lead to one chair and no other.
 * Where none can do that it is `counted`, the place that the seating rules give
 * it, and else "near 14". Null where nothing true can be said.
 */
export function besideNumber(chair: ChairAt, numbered: readonly (ChairAt & { readonly number: number })[], chairs: readonly ChairAt[], counted: string | null = null): string | null {
  const away = (a: ChairAt, b: ChairAt): number => Math.hypot(a.x - b.x, a.z - b.z);
  const wayTo = (from: ChairAt, to: ChairAt): number => (Math.round(Math.atan2(to.z - from.z, to.x - from.x) / (Math.PI / 4)) + 8) % 8;
  const near = numbered.filter((other) => away(chair, other) > 0 && away(chair, other) <= NEAR_M).sort((a, b) => away(chair, a) - away(chair, b));
  const from = near.find((one) => away(one, chair) <= NEXT_M && !chairs.some((other) => away(one, other) > 0 && away(one, other) < away(one, chair) - 1e-6 && wayTo(one, other) === wayTo(one, chair)));
  if (from === undefined) return counted ?? (near[0] === undefined ? null : `near ${String(near[0].number)}`);
  return `${WAYS[wayTo(from, chair)] ?? ""} ${String(from.number)}${ASIDE[wayTo(from, chair)] ?? ""}`;
}
