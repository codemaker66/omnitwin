import { describe, expect, it } from "vitest";
import { TRADES_HALL_ENQUIRY_VENUE_SLUG } from "../enquiry.js";
import { placementInFloor } from "../placement-containment.js";
import {
  FloorPlanOutlineSchema,
  TRADES_HALL_RECEPTION_ROOM_DIMENSIONS,
  TRADES_HALL_ROBERT_ADAM_ROOM_DIMENSIONS,
  TRADES_HALL_SALOON_DIMENSIONS,
  polygonAreaM2,
  polygonBoundingBox,
  type FloorPlanPoint,
  type SpaceDimensions,
} from "../space.js";
import { TRADES_HALL_VENUE_SLUG as TRADES_HALL_ASSET_VENUE_SLUG } from "../trades-hall-runtime-rooms.js";
import {
  TRADES_HALL_DATABASE_VENUE_SLUG,
  TRADES_HALL_ROOMS,
  TRADES_HALL_ROOM_FLOORS,
  TRADES_HALL_SHAPED_ROOM_SLUGS,
  isTradesHallShapedRoomSlug,
  type TradesHallShapedRoomSlug,
} from "../trades-hall-room-floors.js";

// ---------------------------------------------------------------------------
// T-773: each shaped room's floor has one source text. These are the checks
// that let the planner, the seed and the guarded migration take it from here:
// a simple outline whose vertex order the pier runs depend on, JSON that
// round-trips exactly into the stored row's jsonb, the numeric(6,2) size the
// migration writes, and the seed rectangle it may replace.
// ---------------------------------------------------------------------------

const FLOORS = TRADES_HALL_SHAPED_ROOM_SLUGS.map((slug) => TRADES_HALL_ROOM_FLOORS[slug]);

/** The published size each room's seed rectangle was built from. */
const SEED_SIZES: Readonly<Record<TradesHallShapedRoomSlug, SpaceDimensions>> = {
  saloon: TRADES_HALL_SALOON_DIMENSIONS,
  "reception-room": TRADES_HALL_RECEPTION_ROOM_DIMENSIONS,
  "robert-adam-room": TRADES_HALL_ROBERT_ADAM_ROOM_DIMENSIONS,
};

/** What the migration writes to width_m and length_m: the bounds, rounded to numeric(6,2). */
const STORED_SIZES: Readonly<Record<TradesHallShapedRoomSlug, { readonly widthM: string; readonly lengthM: string }>> = {
  saloon: { widthM: "13.10", lengthM: "6.90" },
  "reception-room": { widthM: "9.60", lengthM: "12.00" },
  "robert-adam-room": { widthM: "11.40", lengthM: "12.70" },
};

function signedTwiceArea(outline: readonly FloorPlanPoint[]): number {
  let sum = 0;
  for (const [index, current] of outline.entries()) {
    const next = outline[(index + 1) % outline.length] ?? current;
    sum += current.x * next.y - next.x * current.y;
  }
  return sum;
}

function cross(o: FloorPlanPoint, a: FloorPlanPoint, b: FloorPlanPoint): number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

/** Whether segments ab and cd share any point (touching included). */
function segmentsMeet(a: FloorPlanPoint, b: FloorPlanPoint, c: FloorPlanPoint, d: FloorPlanPoint): boolean {
  const d1 = cross(c, d, a);
  const d2 = cross(c, d, b);
  const d3 = cross(a, b, c);
  const d4 = cross(a, b, d);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  const onSegment = (p: FloorPlanPoint, q: FloorPlanPoint, r: FloorPlanPoint): boolean =>
    Math.min(p.x, q.x) <= r.x && r.x <= Math.max(p.x, q.x) && Math.min(p.y, q.y) <= r.y && r.y <= Math.max(p.y, q.y);
  return (d1 === 0 && onSegment(c, d, a)) || (d2 === 0 && onSegment(c, d, b))
    || (d3 === 0 && onSegment(a, b, c)) || (d4 === 0 && onSegment(a, b, d));
}

/** No two edges meet except neighbours at their shared corner, and no corner repeats. */
function isSimple(outline: readonly FloorPlanPoint[]): boolean {
  const n = outline.length;
  const corners = new Set(outline.map((p) => `${String(p.x)},${String(p.y)}`));
  if (corners.size !== n) return false;
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      if (j === i + 1 || (i === 0 && j === n - 1)) continue;
      const a = outline[i]; const b = outline[(i + 1) % n]; const c = outline[j]; const d = outline[(j + 1) % n];
      if (a === undefined || b === undefined || c === undefined || d === undefined) return false;
      if (segmentsMeet(a, b, c, d)) return false;
    }
  }
  return true;
}

const at = (positionX: number, positionZ: number) => ({ positionX, positionZ });

describe("Trades Hall's shaped room floors", () => {
  it("keys every record by its own slug, in the listed order", () => {
    expect(Object.keys(TRADES_HALL_ROOM_FLOORS).sort()).toEqual([...TRADES_HALL_SHAPED_ROOM_SLUGS].sort());
    for (const slug of TRADES_HALL_SHAPED_ROOM_SLUGS) expect(TRADES_HALL_ROOM_FLOORS[slug].slug).toBe(slug);
    expect(isTradesHallShapedRoomSlug("saloon")).toBe(true);
    expect(isTradesHallShapedRoomSlug("grand-hall")).toBe(false);
    expect(isTradesHallShapedRoomSlug("toString")).toBe(false);
  });

  it("names the database venue, not the asset namespace of the same constant name", () => {
    expect(TRADES_HALL_DATABASE_VENUE_SLUG).toBe("trades-hall-glasgow");
    expect(TRADES_HALL_DATABASE_VENUE_SLUG).toBe(TRADES_HALL_ENQUIRY_VENUE_SLUG);
    expect(TRADES_HALL_ASSET_VENUE_SLUG).toBe("trades-hall");
    expect(TRADES_HALL_DATABASE_VENUE_SLUG).not.toBe(TRADES_HALL_ASSET_VENUE_SLUG);
  });

  it.each(FLOORS.map((floor) => [floor.slug, floor] as const))("%s: a simple outline of at least three corners, as the stored row accepts", (_slug, floor) => {
    expect(floor.outline.length).toBeGreaterThanOrEqual(3);
    expect(FloorPlanOutlineSchema.safeParse(floor.outline).success).toBe(true);
    expect(isSimple(floor.outline)).toBe(true);
  });

  it.each(FLOORS.map((floor) => [floor.slug, floor] as const))("%s: records its winding", (_slug, floor) => {
    expect(signedTwiceArea(floor.outline) > 0 ? "anticlockwise" : "clockwise").toBe(floor.winding);
  });

  it.each(FLOORS.map((floor) => [floor.slug, floor] as const))("%s: names only real runs as piers, each once", (_slug, floor) => {
    const runs = floor.planner.pierRuns;
    expect(new Set(runs).size).toBe(runs.length);
    for (const run of runs) {
      expect(Number.isInteger(run)).toBe(true);
      expect(run).toBeGreaterThanOrEqual(0);
      expect(run).toBeLessThan(floor.outline.length);
    }
  });

  it("gives the Reception Room's step walls as piers (Blake, 28 November 2026), and no other room any", () => {
    expect(TRADES_HALL_ROOM_FLOORS["reception-room"].planner.pierRuns).toEqual([2, 3, 5, 6]);
    expect(TRADES_HALL_ROOM_FLOORS.saloon.planner.pierRuns).toEqual([]);
    expect(TRADES_HALL_ROOM_FLOORS["robert-adam-room"].planner.pierRuns).toEqual([]);
  });

  it.each(FLOORS.map((floor) => [floor.slug, floor] as const))("%s: round-trips through JSON exactly, so the stored jsonb reads back as these numbers", (_slug, floor) => {
    const back = JSON.parse(JSON.stringify(floor.outline)) as FloorPlanPoint[];
    expect(back).toHaveLength(floor.outline.length);
    for (const [index, point] of floor.outline.entries()) {
      expect(Object.is(back[index]?.x, point.x)).toBe(true);
      expect(Object.is(back[index]?.y, point.y)).toBe(true);
    }
  });

  it.each(FLOORS.map((floor) => [floor.slug, floor] as const))("%s: is written in clean decimals, to the millimetre", (_slug, floor) => {
    for (const point of floor.outline) {
      expect(Number(point.x.toFixed(3))).toBe(point.x);
      expect(Number(point.y.toFixed(3))).toBe(point.y);
    }
  });

  it.each(FLOORS.map((floor) => [floor.slug, floor] as const))("%s: bounds give the numeric(6,2) width and length the migration writes", (_slug, floor) => {
    const box = polygonBoundingBox(floor.outline);
    expect({ widthM: box.widthM.toFixed(2), lengthM: box.lengthM.toFixed(2) }).toEqual(STORED_SIZES[floor.slug]);
  });

  it("measures the drawn floors as the design records them", () => {
    const area = (slug: TradesHallShapedRoomSlug): string => polygonAreaM2(TRADES_HALL_ROOM_FLOORS[slug].outline).toFixed(2);
    expect([area("saloon"), area("reception-room"), area("robert-adam-room")]).toEqual(["86.43", "103.70", "109.61"]);
    const counts = FLOORS.map((floor) => floor.outline.length);
    expect(counts).toEqual([20, 8, 22]);
  });

  it("centres the Saloon and the Reception Room, and not the Robert Adam Room", () => {
    for (const slug of ["saloon", "reception-room"] as const) {
      const outline = TRADES_HALL_ROOM_FLOORS[slug].outline;
      const xs = outline.map((p) => p.x); const ys = outline.map((p) => p.y);
      expect(Math.min(...xs) + Math.max(...xs)).toBeCloseTo(0, 9);
      expect(Math.min(...ys) + Math.max(...ys)).toBeCloseTo(0, 9);
    }
    const adam = TRADES_HALL_ROOM_FLOORS["robert-adam-room"].outline;
    expect([Math.min(...adam.map((p) => p.y)), Math.max(...adam.map((p) => p.y))]).toEqual([-3.7, 9]);
    expect([Math.min(...adam.map((p) => p.x)), Math.max(...adam.map((p) => p.x))]).toEqual([-5.7, 5.7]);
  });

  it.each(FLOORS.map((floor) => [floor.slug, floor] as const))("%s: supersedes the seed rectangle of its published size, corner for corner", (_slug, floor) => {
    const size = SEED_SIZES[floor.slug];
    const [seed] = floor.supersedes;
    expect(seed.source).toBe("seed-rectangle");
    const hw = size.width / 2; const hl = size.length / 2;
    expect(seed.outline).toEqual([{ x: -hw, y: -hl }, { x: hw, y: -hl }, { x: hw, y: hl }, { x: -hw, y: hl }]);
    expect(polygonBoundingBox(seed.outline)).toEqual({ widthM: size.width, lengthM: size.length });
    expect(seed.outline).not.toEqual(floor.outline);
  });

  it("is what TRADES_HALL_ROOMS gives each shaped room, the same arrays", () => {
    for (const floor of FLOORS) {
      const room = TRADES_HALL_ROOMS.find((candidate) => candidate.slug === floor.slug);
      expect(room?.name).toBe(floor.name);
      expect(room?.floorPlanOutline).toBe(floor.outline);
    }
  });

  it("puts the design's sample points on the right side of each wall", () => {
    const { saloon, "reception-room": reception, "robert-adam-room": adam } = TRADES_HALL_ROOM_FLOORS;
    // A Saloon alcove, and the wall between two alcoves.
    expect(placementInFloor(at(6.3, -1.0), saloon.outline)).toBe(true);
    expect(placementInFloor(at(6.2, 0.0), saloon.outline)).toBe(false);
    // Beyond the Reception Room's side wall, inside its old rectangle.
    expect(placementInFloor(at(5.5, 0.0), reception.outline)).toBe(false);
    // The Robert Adam Room's lower section, outside its old rectangle; and a door recess.
    expect(placementInFloor(at(-2.9, 6.0), adam.outline)).toBe(true);
    expect(placementInFloor(at(-2.0, 8.85), adam.outline)).toBe(true);
    expect(placementInFloor(at(-2.9, 6.0), adam.supersedes[0].outline)).toBe(false);
    // The curved west wall bows in: its apex is 1.2 m inside the line of the upper wall.
    expect(placementInFloor(at(-4.7, 6.2), adam.outline)).toBe(false);
    expect(placementInFloor(at(-4.4, 6.2), adam.outline)).toBe(true);
  });
});
