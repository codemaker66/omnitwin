import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { TRADES_HALL_ROOM_FLOORS, TRADES_HALL_ROOMS } from "@omnitwin/types";
import { getCatalogueItemBySlug } from "../catalogue.js";
import { createPlacedItem, isWithinRoomBounds, type PlacedItem } from "../placement.js";
import { keepInRoom, roomEdgeOf, type RoomEdge } from "../room-edge.js";
import { NO_PIER_RUNS, plannerRoomOf, type PlannerRoomDimensions } from "../room-floor.js";

// A probe, not a case: what one pointer move costs the room's edge when a set of 200 chairs is carried past a wall.
// The hand is far past the wall each time (the set stands flush against it, the pointer is up to 6 m beyond), which is
// where the edge asks the most. Every line is one room: the time per move, over a path of moves, on this runner.
// Nothing here fails on a time; the lane prints the lines.

const CHAIR = getCatalogueItemBySlug("banquet-chair");

function runnerVendor(): string {
  try {
    return readFileSync("/sys/class/dmi/id/sys_vendor", "utf8").trim();
  } catch {
    return "unknown";
  }
}

/** 200 chairs spread evenly over a half-metre grid of the places where a chair stands wholly in the room as the planner draws it. */
function chairsIn(walls: PlannerRoomDimensions, bounds: { readonly minX: number; readonly maxX: number; readonly minZ: number; readonly maxZ: number }): readonly PlacedItem[] {
  if (CHAIR === undefined) throw new Error("Missing the chair");
  const places: { readonly x: number; readonly z: number }[] = [];
  for (let x = bounds.minX; x <= bounds.maxX; x += 0.5) {
    for (let z = bounds.minZ; z <= bounds.maxZ; z += 0.5) {
      if (isWithinRoomBounds(x, z, CHAIR, 0, walls, 1)) places.push({ x, z });
    }
  }
  if (places.length < 200) throw new Error("The room holds fewer than 200 chairs on this grid");
  return Array.from({ length: 200 }, (_unused, index) => {
    const place = places[Math.floor((index * places.length) / 200)];
    if (place === undefined) throw new Error("No place");
    return createPlacedItem(CHAIR.id, place.x, place.z);
  });
}

function moved(pieces: readonly PlacedItem[], dx: number, dz: number): readonly PlacedItem[] {
  return pieces.map((piece) => ({ ...piece, x: piece.x + dx, z: piece.z + dz }));
}

function quantile(sorted: readonly number[], share: number): number {
  return sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))] ?? Number.NaN;
}

/** Carries the set west to the wall, then times moves further and further past it, three times over. */
function measure(label: string, edge: RoomEdge, pieces: readonly PlacedItem[]): void {
  const first = keepInRoom(edge, pieces, -6, 0);
  if (first === null) throw new Error("The set stands in the room: it can be moved");
  const flush = moved(pieces, first.dx, first.dz);
  const times: number[] = [];
  for (let pass = 0; pass < 3; pass += 1) {
    for (let step = 1; step <= 30; step += 1) {
      const started = performance.now();
      const move = keepInRoom(edge, flush, -0.2 * step, 0.4 * Math.sin(step));
      times.push(performance.now() - started);
      expect(move === null || Number.isFinite(move.dx + move.dz)).toBe(true);
    }
  }
  const sorted = [...times].sort((a, b) => a - b);
  const fixed = (value: number): string => value.toFixed(2);
  console.log(`edge-cost: ${runnerVendor()}; ${label}; ${String(pieces.length)} chairs; ${String(times.length)} moves; median ${fixed(quantile(sorted, 0.5))} ms; 95th percentile ${fixed(quantile(sorted, 0.95))} ms; slowest ${fixed(quantile(sorted, 1))} ms`);
}

describe("what a pointer move costs the edge", () => {
  it("in the Saloon, a shaped room", () => {
    const { outline } = TRADES_HALL_ROOM_FLOORS.saloon;
    const walls = plannerRoomOf(outline.map(({ x, y }) => [x, y] as const), 4, NO_PIER_RUNS);
    const xs = outline.map((point) => point.x);
    const zs = outline.map((point) => point.y);
    const pieces = chairsIn(walls, { minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) });
    expect(pieces).toHaveLength(200);
    measure("Saloon", roomEdgeOf(walls, outline), pieces);
  });

  it("in the Grand Hall, a rectangle", () => {
    const walls = { width: 21.135, length: 10.59, height: 6.7 };
    const pieces = chairsIn(walls, { minX: -10, maxX: 10, minZ: -5, maxZ: 5 });
    expect(pieces).toHaveLength(200);
    measure("Grand Hall", roomEdgeOf(walls, TRADES_HALL_ROOMS[0].floorPlanOutline), pieces);
  });
});
