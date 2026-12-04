import { describe, expect, it } from "vitest";
import {
  PLACEMENT_EDGE_TOLERANCE_M,
  UNCHANGED_POSITION_TOLERANCE_M,
  placementInFloor,
  placementsOutsideFloor,
  positionUnchanged,
  storedMillimetres,
} from "../placement-containment.js";
import { distanceToEdge, pointInPolygon } from "../solver/geometry.js";
import type { FloorPlanPoint } from "../space.js";

// ---------------------------------------------------------------------------
// Fixtures. The Saloon and the Reception Room are the planner's drawn floors
// (packages/web/src/data/room-geometries.ts), as {x, y} with y = planner z.
// Copied here as test data only: this release reads no registry.
// ---------------------------------------------------------------------------

const SQUARE: readonly FloorPlanPoint[] = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];

/** 10 x 10 with the corner x > 4, y > 4 carved away. */
const L_SHAPE: readonly FloorPlanPoint[] = [
  { x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 4 }, { x: 4, y: 4 }, { x: 4, y: 10 }, { x: 0, y: 10 },
];

/** +/-5.95 x +/-3.45 with four 0.6 x 1.8 m alcoves on the long walls. */
const SALOON: readonly FloorPlanPoint[] = [
  [-5.95, -3.45], [5.95, -3.45], [5.95, -1.95], [6.55, -1.95], [6.55, -0.15], [5.95, -0.15],
  [5.95, 0.15], [6.55, 0.15], [6.55, 1.95], [5.95, 1.95], [5.95, 3.45], [-5.95, 3.45],
  [-5.95, 1.95], [-6.55, 1.95], [-6.55, 0.15], [-5.95, 0.15], [-5.95, -0.15], [-6.55, -0.15],
  [-6.55, -1.95], [-5.95, -1.95],
].map(([x, y]) => ({ x: x ?? 0, y: y ?? 0 }));

/** The drawn L: upper section |x| <= 4.8 for y in [-6, 1], lower |x| <= 3.65 for y in [1, 6]. */
const RECEPTION_ROOM: readonly FloorPlanPoint[] = [
  [-4.8, -6.0], [4.8, -6.0], [4.8, 1.0], [3.65, 1.0], [3.65, 6.0], [-3.65, 6.0], [-3.65, 1.0], [-4.8, 1.0],
].map(([x, y]) => ({ x: x ?? 0, y: y ?? 0 }));

const at = (positionX: number, positionZ: number) => ({ positionX, positionZ });

/** A small deterministic generator (mulberry32), so a sweep is the same every run. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("placementInFloor: the centre is on the floor, to one millimetre", () => {
  it("admits a centre inside and refuses one well outside", () => {
    expect(placementInFloor(at(5, 5), SQUARE)).toBe(true);
    expect(placementInFloor(at(15, 5), SQUARE)).toBe(false);
    expect(placementInFloor(at(5, -0.5), SQUARE)).toBe(false);
  });

  it("reads positionZ as the floor plan's y", () => {
    expect(placementInFloor(at(5, 15), SQUARE)).toBe(false);
    expect(placementInFloor(at(15, 5), L_SHAPE)).toBe(false);
  });

  it("admits a centre exactly on a wall or a corner, which ray casting may answer either way", () => {
    for (const edge of [at(10, 5), at(0, 5), at(5, 0), at(5, 10), at(0, 0), at(10, 10)]) {
      expect(placementInFloor(edge, SQUARE), JSON.stringify(edge)).toBe(true);
    }
    // The L's inner corner and both of its inner walls.
    expect(placementInFloor(at(4, 4), L_SHAPE)).toBe(true);
    expect(placementInFloor(at(7, 4), L_SHAPE)).toBe(true);
    expect(placementInFloor(at(4, 7), L_SHAPE)).toBe(true);
  });

  it("admits a centre up to one millimetre outside a wall and refuses one beyond it", () => {
    expect(placementInFloor(at(10.0005, 5), SQUARE)).toBe(true);
    expect(placementInFloor(at(10.001, 5), SQUARE)).toBe(true);
    expect(placementInFloor(at(-0.001, 5), SQUARE)).toBe(true);
    expect(placementInFloor(at(10.0015, 5), SQUARE)).toBe(false);
    expect(placementInFloor(at(10.002, 5), SQUARE)).toBe(false);
    expect(placementInFloor(at(5, -0.002), SQUARE)).toBe(false);
  });

  it("keeps a stored millimetre on the floor whatever the double arithmetic makes of it", () => {
    // 4.801 - 4.8 is not 0.001 in doubles; a wall at a value like 4.8 is the case.
    for (const wall of [4.8, 3.65, 5.95, 6.55, 10.57, 5.295, -6.0, -1.95]) {
      const room: FloorPlanPoint[] = [{ x: wall - 5, y: -1 }, { x: wall, y: -1 }, { x: wall, y: 1 }, { x: wall - 5, y: 1 }];
      const oneMillimetreOut = Number((wall + 0.001).toFixed(3));
      const twoMillimetresOut = Number((wall + 0.002).toFixed(3));
      expect(placementInFloor(at(oneMillimetreOut, 0), room), `1 mm beyond x = ${String(wall)}`).toBe(true);
      expect(placementInFloor(at(twoMillimetresOut, 0), room), `2 mm beyond x = ${String(wall)}`).toBe(false);
    }
  });

  it("measures the millimetre to the nearest wall, not along an axis, at a corner", () => {
    // 0.8 mm out on each axis is 1.13 mm from the corner: off the floor.
    expect(placementInFloor(at(10.0008, 10.0008), SQUARE)).toBe(false);
    expect(placementInFloor(at(10.0006, 10.0006), SQUARE)).toBe(true);
  });

  it("refuses the carved corner of an L, which its bounding box contains", () => {
    expect(placementInFloor(at(7, 7), L_SHAPE)).toBe(false);
    expect(placementInFloor(at(4.002, 7), L_SHAPE)).toBe(false);
    expect(placementInFloor(at(7, 2), L_SHAPE)).toBe(true);
    expect(placementInFloor(at(2, 7), L_SHAPE)).toBe(true);
  });

  it("admits a Saloon alcove's centre and refuses the wall between two alcoves", () => {
    expect(placementInFloor(at(6.3, -1.0), SALOON)).toBe(true);
    expect(placementInFloor(at(-6.3, 1.0), SALOON)).toBe(true);
    expect(placementInFloor(at(6.2, 0.0), SALOON)).toBe(false);
    expect(placementInFloor(at(6.6, -1.0), SALOON)).toBe(false);
  });

  it("refuses beyond the Reception Room's lower section, which the upper section's width contains", () => {
    expect(placementInFloor(at(4.5, -2.0), RECEPTION_ROOM)).toBe(true);
    expect(placementInFloor(at(4.5, 3.0), RECEPTION_ROOM)).toBe(false);
    expect(placementInFloor(at(5.5, 0.0), RECEPTION_ROOM)).toBe(false);
    expect(placementInFloor(at(0.0, 6.0005), RECEPTION_ROOM)).toBe(true);
  });

  it("refuses every centre for an outline of fewer than three corners, and a position that is not a number", () => {
    expect(placementInFloor(at(0, 0), [{ x: 0, y: 0 }, { x: 1, y: 0 }])).toBe(false);
    expect(placementInFloor(at(0, 0), [])).toBe(false);
    expect(placementInFloor(at(Number.NaN, 5), SQUARE)).toBe(false);
    expect(placementInFloor(at(5, Number.POSITIVE_INFINITY), SQUARE)).toBe(false);
  });

  it("agrees with ray casting wherever a centre stands more than a millimetre from every wall", () => {
    // A seeded 7 cm grid with 1 cm of jitter over each floor's bounds and a metre beyond.
    for (const [name, floor] of [["square", SQUARE], ["L", L_SHAPE], ["Saloon", SALOON], ["Reception Room", RECEPTION_ROOM]] as const) {
      const random = seeded(773);
      const xs = floor.map((point) => point.x);
      const ys = floor.map((point) => point.y);
      const [minX, maxX, minY, maxY] = [Math.min(...xs) - 1, Math.max(...xs) + 1, Math.min(...ys) - 1, Math.max(...ys) + 1];
      let compared = 0;
      for (let x = minX; x <= maxX; x += 0.07) {
        for (let y = minY; y <= maxY; y += 0.07) {
          const point = { x: x + (random() - 0.5) * 0.01, y: y + (random() - 0.5) * 0.01 };
          if (distanceToEdge(point, floor) <= PLACEMENT_EDGE_TOLERANCE_M) continue;
          compared += 1;
          expect(placementInFloor(at(point.x, point.y), floor), `${name} ${JSON.stringify(point)}`)
            .toBe(pointInPolygon(point, floor));
        }
      }
      expect(compared, name).toBeGreaterThan(10_000);
    }
  });
});

describe("placementsOutsideFloor: the placements a save refuses", () => {
  it("names every refused placement by its index, in order", () => {
    const refused = placementsOutsideFloor([at(2, 2), at(7, 7), at(2, 7), at(9, 9), at(-1, 5)], L_SHAPE);
    expect(refused).toEqual([
      { index: 1, positionX: 7, positionZ: 7 },
      { index: 3, positionX: 9, positionZ: 9 },
      { index: 4, positionX: -1, positionZ: 5 },
    ]);
  });

  it("does not judge a placement that stands where it is stored, wherever that is", () => {
    const placements = [at(15, 5), at(15, 5), at(5, 5)];
    expect(placementsOutsideFloor(placements, SQUARE, (index) => index === 0).map((refused) => refused.index)).toEqual([1]);
  });

  it("judges every placement when none stands where it is stored", () => {
    expect(placementsOutsideFloor([at(15, 5)], SQUARE).map((refused) => refused.index)).toEqual([0]);
    expect(placementsOutsideFloor([], SQUARE)).toEqual([]);
  });
});

describe("storedMillimetres: what numeric(8,3) keeps of the text the API sends", () => {
  it("rounds the decimal text half away from zero, not the binary double", () => {
    // 4.8005 is 4.80049999... as a double; PostgreSQL rounds the text "4.8005".
    expect(storedMillimetres(4.8005)).toBe(4801);
    expect(storedMillimetres(-4.8005)).toBe(-4801);
    expect(storedMillimetres(4.80049999)).toBe(4800);
    expect(storedMillimetres(1.0005)).toBe(1001);
    expect(storedMillimetres(10.0015)).toBe(10002);
    expect(storedMillimetres(2.675)).toBe(2675);
  });

  it("keeps the millimetre PostgreSQL keeps where rounding the binary double would lose one", () => {
    // 8.1665 * 1000 is 8166.499999... as a double, so Math.round gives 8166;
    // PostgreSQL rounds the text "8.1665" to 8.167. Binary rounding misses
    // 370 of the 500,001 values a tenth of a millimetre apart within 25 m.
    const binary = (value: number): number => Math.sign(value) * Math.round(Math.abs(value) * 1000);
    for (const [value, kept] of [[8.1665, 8167], [-16.3815, -16382], [0.5005, 501], [-2.0035, -2004],
      [4.0005, 4001], [-4.0245, -4025], [8.0095, 8010]] as const) {
      expect(storedMillimetres(value), String(value)).toBe(kept);
      expect(binary(value), `binary rounding of ${String(value)} must miss, or this value proves nothing`).not.toBe(kept);
    }
  });

  it("reads whole metres, short fractions, negatives and the small values String() writes with an exponent", () => {
    expect(storedMillimetres(0)).toBe(0);
    expect(storedMillimetres(-0)).toBe(0);
    expect(storedMillimetres(12)).toBe(12000);
    expect(storedMillimetres(-6.55)).toBe(-6550);
    expect(storedMillimetres(4.8000001)).toBe(4800);
    expect(storedMillimetres(0.0005)).toBe(1);
    expect(storedMillimetres(-0.0005)).toBe(-1);
    expect(storedMillimetres(-0.0004)).toBe(0);
    expect(storedMillimetres(1e-7)).toBe(0);
    expect(storedMillimetres(5e-7)).toBe(0);
    expect(storedMillimetres(99999.999)).toBe(99_999_999);
  });

  it("has no stored value for a number numeric(8,3) cannot hold", () => {
    expect(storedMillimetres(Number.NaN)).toBeNull();
    expect(storedMillimetres(Number.POSITIVE_INFINITY)).toBeNull();
    expect(storedMillimetres(99999.9995)).toBeNull();
    expect(storedMillimetres(1e21)).toBeNull();
  });
});

describe("positionUnchanged: a piece re-sent where it already stands", () => {
  const stored = at(4.8, -3.65);

  it("is unchanged within half a millimetre on each axis, including values the planner holds unrounded", () => {
    expect(positionUnchanged(at(4.8, -3.65), stored)).toBe(true);
    expect(positionUnchanged(at(4.8000001, -3.6500001), stored)).toBe(true);
    expect(positionUnchanged(at(4.80049, -3.64951), stored)).toBe(true);
    expect(positionUnchanged(at(4.79951, -3.65049), stored)).toBe(true);
  });

  it("is a move beyond half a millimetre on either axis", () => {
    expect(positionUnchanged(at(4.8006, -3.65), stored)).toBe(false);
    expect(positionUnchanged(at(4.8, -3.6494), stored)).toBe(false);
    expect(positionUnchanged(at(4.81, -3.65), stored)).toBe(false);
  });

  it("counts exactly half a millimetre as a move only when it would be stored at another millimetre", () => {
    // Away from zero: stored elsewhere, so judged.
    expect(positionUnchanged(at(4.8005, -3.65), stored)).toBe(false);
    expect(positionUnchanged(at(4.8, -3.6505), stored)).toBe(false);
    expect(positionUnchanged(at(0.0005, 0), at(0, 0))).toBe(false);
    // Towards zero: stored where it stands.
    expect(positionUnchanged(at(4.7995, -3.65), stored)).toBe(true);
    expect(positionUnchanged(at(4.8, -3.6495), stored)).toBe(true);
    expect(positionUnchanged(at(-0.0005, 0), at(-0.001, 0))).toBe(true);
  });

  it("cannot walk a piece through a wall by half-millimetre re-sends that storage rounds outwards", () => {
    // 4.801 is a millimetre beyond the wall at x = 4.8: on the floor. Sent as
    // 4.8015 it would be stored at 4.802, two millimetres out. A distance
    // compare in doubles calls these the same place (each pair is within
    // 0.0005 as doubles), which would re-admit a position never stored.
    for (const [standing, sent] of [[4.801, 4.8015], [5.95, 5.9505], [0, 0.0005], [1, 1.0005], [10.57, 10.5705]] as const) {
      expect(Math.abs(sent - standing) <= UNCHANGED_POSITION_TOLERANCE_M, `${String(sent)} vs ${String(standing)} as doubles`).toBe(true);
      expect(positionUnchanged(at(sent, 0), at(standing, 0)), `${String(sent)} vs ${String(standing)}`).toBe(false);
    }
    const wall: FloorPlanPoint[] = [{ x: 0, y: -1 }, { x: 4.8, y: -1 }, { x: 4.8, y: 1 }, { x: 0, y: 1 }];
    expect(placementInFloor(at(4.801, 0), wall)).toBe(true);
    expect(placementInFloor(at(4.8015, 0), wall)).toBe(false);
  });

  it("is never unchanged for a position that cannot be stored", () => {
    expect(positionUnchanged(at(Number.NaN, 0), at(0, 0))).toBe(false);
    expect(positionUnchanged(at(0, Number.POSITIVE_INFINITY), at(0, 0))).toBe(false);
  });

  it("matches the half-millimetre bound on a seeded sweep of stored positions", () => {
    const random = seeded(5);
    for (let trial = 0; trial < 2000; trial += 1) {
      const storedAt = at(Math.round((random() - 0.5) * 40_000) / 1000, Math.round((random() - 0.5) * 40_000) / 1000);
      const within = (random() - 0.5) * 2 * UNCHANGED_POSITION_TOLERANCE_M * 0.98;
      const beyond = (UNCHANGED_POSITION_TOLERANCE_M * 1.02 + random() * 0.01) * (random() < 0.5 ? -1 : 1);
      expect(positionUnchanged(at(storedAt.positionX + within, storedAt.positionZ - within), storedAt)).toBe(true);
      expect(positionUnchanged(at(storedAt.positionX + beyond, storedAt.positionZ), storedAt)).toBe(false);
      expect(positionUnchanged(at(storedAt.positionX, storedAt.positionZ + beyond), storedAt)).toBe(false);
    }
  });
});
