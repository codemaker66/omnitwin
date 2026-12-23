import { describe, expect, it } from "vitest";
import {
  PLACEMENT_EDGE_TOLERANCE_M,
  TRADES_HALL_ROOM_FLOORS,
  TRADES_HALL_SHAPED_ROOM_SLUGS,
  placementInFloor,
  pointInPolygon,
  type FloorPlanPoint,
} from "@omnitwin/types";
import { pierRunsFor, roomFloorOf } from "../../lib/room-floor.js";
import { isPointInPolygon, roomGeometries } from "../room-geometries.js";

// ---------------------------------------------------------------------------
// T-773: the planner and the API judge one floor the same way.
//
// The planner decides whether a point is on a room's floor with this
// package's isPointInPolygon ([x, z] pairs, render space); the API's save check
// uses @omnitwin/types' pointInPolygon ({x, y} metres) inside placementInFloor.
// Two independent implementations of ray casting over the same record: on a
// seeded 1 cm grid with jitter across each shaped room's bounds, they must give
// the same answer at every point at least a millimetre from a wall (on a wall,
// ray casting may answer either way, and the API's millimetre tolerance
// settles it as inside).
// ---------------------------------------------------------------------------

/** A small deterministic generator (mulberry32), so the sweep is the same every run. */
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

/** The distance from a point to the nearest wall of an outline. */
function wallDistance(x: number, y: number, outline: readonly FloorPlanPoint[]): number {
  let least = Infinity;
  for (const [index, a] of outline.entries()) {
    const b = outline[(index + 1) % outline.length] ?? a;
    const dx = b.x - a.x; const dy = b.y - a.y;
    const length2 = dx * dx + dy * dy;
    const t = length2 === 0 ? 0 : Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / length2));
    least = Math.min(least, Math.hypot(x - (a.x + t * dx), y - (a.y + t * dy)));
  }
  return least;
}

describe("the planner's floor and the API's containment agree over every shaped room", () => {
  for (const slug of TRADES_HALL_SHAPED_ROOM_SLUGS) {
    const record = TRADES_HALL_ROOM_FLOORS[slug];

    it(`${slug}: the drawn walls are the record's floor, with its pier runs`, () => {
      const drawn = roomGeometries[record.name]?.wallPolygon;
      if (drawn === undefined) throw new Error(`${record.name} is not drawn`);
      expect(drawn.map(([x, z]) => ({ x, y: z }))).toEqual(record.outline);
      expect(pierRunsFor(slug, drawn, true)).toEqual(record.planner.pierRuns);
      // The planner's floor of the room as stored carries them: the stored row's JSON gives the record's outline back.
      const stored = (JSON.parse(JSON.stringify(record.outline)) as FloorPlanPoint[]).map((point) => [point.x, point.y] as const);
      expect(roomFloorOf(stored, pierRunsFor(slug, stored, true))?.pierEdges ?? []).toEqual(record.planner.pierRuns);
    });

    it(`${slug}: both point tests give the same answer at every point a millimetre or more from a wall`, () => {
      const drawn = roomGeometries[record.name]?.wallPolygon ?? [];
      const xs = record.outline.map((p) => p.x); const ys = record.outline.map((p) => p.y);
      const minX = Math.min(...xs) - 0.25; const maxX = Math.max(...xs) + 0.25;
      const minY = Math.min(...ys) - 0.25; const maxY = Math.max(...ys) + 0.25;
      const random = seeded(773 + record.outline.length);
      let judged = 0; let inside = 0; let outside = 0;
      const disagreements: string[] = [];
      for (let gx = minX; gx <= maxX; gx += 0.01) {
        for (let gy = minY; gy <= maxY; gy += 0.01) {
          const x = gx + (random() - 0.5) * 0.01;
          const y = gy + (random() - 0.5) * 0.01;
          if (wallDistance(x, y, record.outline) < PLACEMENT_EDGE_TOLERANCE_M) continue;
          const planner = isPointInPolygon(x, y, drawn);
          const api = pointInPolygon({ x, y }, record.outline);
          const saves = placementInFloor({ positionX: x, positionZ: y }, record.outline);
          judged += 1;
          if (planner) inside += 1; else outside += 1;
          if (planner !== api || planner !== saves) disagreements.push(`(${x.toFixed(4)}, ${y.toFixed(4)}): planner ${String(planner)}, pointInPolygon ${String(api)}, placementInFloor ${String(saves)}`);
        }
      }
      expect(disagreements.slice(0, 5)).toEqual([]);
      // Not vacuous: the grid covers the floor and the margin beyond it.
      expect(judged).toBeGreaterThan(50_000);
      expect(inside).toBeGreaterThan(10_000);
      expect(outside).toBeGreaterThan(5_000);
    }, 120_000);
  }
});
