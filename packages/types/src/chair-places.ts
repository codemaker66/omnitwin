/** A point on a plan that is drawn with North at the top: x to the right, z down it. */
export interface ChairAt { readonly x: number; readonly z: number }

const EIGHTH = Math.PI / 4;
const ORDINALS = ["", "second ", "third "] as const;

/**
 * Where a chair stands that a drawing has no room to number, told by the
 * nearest chair that has its number there: "right of 14", "second to the left
 * of 9", "above 3, to the right". `chairs` are all that stand on the plan: one
 * that is nearer to the number in the same direction is counted, so that the
 * words lead to one chair and no other. "Near 14" is said where they cannot.
 */
export function besideNumber(chair: ChairAt, numbered: readonly (ChairAt & { readonly number: number })[], chairs: readonly ChairAt[]): string | null {
  const away = (a: ChairAt, b: ChairAt): number => Math.hypot(a.x - b.x, a.z - b.z);
  const wayTo = (from: ChairAt, to: ChairAt): number => (Math.round(Math.atan2(to.z - from.z, to.x - from.x) / EIGHTH) + 8) % 8;
  const told = [...numbered].filter((other) => away(chair, other) > 0).sort((a, b) => away(chair, a) - away(chair, b)).slice(0, 8).map((from) => {
    const way = wayTo(from, chair), far = away(from, chair);
    return { from, way, before: chairs.filter((other) => away(from, other) > 0 && away(from, other) < far - 1e-6 && wayTo(from, other) === way).length };
  });
  const best = told.find(({ before }) => before === 0) ?? told.find(({ before }) => before < ORDINALS.length);
  if (best === undefined) return told[0] === undefined ? null : `near ${String(told[0].from.number)}`;
  const { from: { number }, way, before } = best, which = ORDINALS[before] ?? "", of = String(number);
  if (way === 0 || way === 4) return `${which === "" ? "" : `${which}to the `}${way === 0 ? "right" : "left"} of ${of}`;
  const side = way === 2 || way === 6 ? "" : way === 1 || way === 7 ? ", to the right" : ", to the left";
  return `${which}${way < 4 ? "below" : "above"} ${of}${side}`;
}
