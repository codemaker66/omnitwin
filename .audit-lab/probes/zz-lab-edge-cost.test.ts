import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { TRADES_HALL_ROOM_FLOORS, TRADES_HALL_ROOMS } from "@omnitwin/types";
import { getCatalogueItemBySlug } from "../catalogue.js";
import { createPlacedItem, isWithinRoomBounds, type PlacedItem } from "../placement.js";
import { keepInRoom, roomEdgeOf, type RoomEdge } from "../room-edge.js";
import { NO_PIER_RUNS, plannerRoomOf, type PlannerRoomDimensions } from "../room-floor.js";

// A probe, not a case: what one pointer move costs the room's edge when a set of 200 chairs is carried toward a wall,
// the hand at several distances past it. The sets: the chairs spread over the whole room, flush against the wall they
// are carried to, and the chairs gathered in a block, carried from where they stand, which is a given distance from the
// wall: the middle of the room, and 1.7 m, 3 m and 6 m from the west wall as near as the room lets a block of 200 stand
// (the distance is measured, and each line says the one it got). A single move carries a gathered set the whole way to
// the wall and the hand's distance on past it, so the move asked is the set's start distance and the hand's distance
// together. Three hands: the distances the first probe used (0.2 m to 6 m past the wall), one room-width past it and
// three room-widths past it. Every line says the set's start distance and the hand's distance. Each line is one set,
// one hand and one room: the time per move, over a path of moves, on this runner. Nothing here fails on a time; the
// lane prints the lines.

const CHAIR = getCatalogueItemBySlug("banquet-chair");

interface Bounds { readonly minX: number; readonly maxX: number; readonly minZ: number; readonly maxZ: number }

function runnerVendor(): string {
  try {
    return readFileSync("/sys/class/dmi/id/sys_vendor", "utf8").trim();
  } catch {
    return "unknown";
  }
}

/** The places on a half-metre grid where a chair stands wholly in the room as the planner draws it. */
function placesIn(walls: PlannerRoomDimensions, bounds: Bounds): readonly { readonly x: number; readonly z: number }[] {
  if (CHAIR === undefined) throw new Error("Missing the chair");
  const places: { readonly x: number; readonly z: number }[] = [];
  for (let x = bounds.minX; x <= bounds.maxX; x += 0.5) {
    for (let z = bounds.minZ; z <= bounds.maxZ; z += 0.5) {
      if (isWithinRoomBounds(x, z, CHAIR, 0, walls, 1)) places.push({ x, z });
    }
  }
  if (places.length < 200) throw new Error("The room holds fewer than 200 chairs on this grid");
  return places;
}

/** 200 chairs spread evenly over the places of the room. */
function chairsSpread(walls: PlannerRoomDimensions, bounds: Bounds): readonly PlacedItem[] {
  if (CHAIR === undefined) throw new Error("Missing the chair");
  const places = placesIn(walls, bounds);
  return Array.from({ length: 200 }, (_unused, index) => {
    const place = places[Math.floor((index * places.length) / 200)];
    if (place === undefined) throw new Error("No place");
    return createPlacedItem(CHAIR.id, place.x, place.z);
  });
}

/** 200 chairs gathered in a block: the places of the room nearest a point on the middle line of its bounds. */
function chairsGatheredAround(walls: PlannerRoomDimensions, bounds: Bounds, centreX: number): readonly PlacedItem[] {
  if (CHAIR === undefined) throw new Error("Missing the chair");
  const middleZ = (bounds.minZ + bounds.maxZ) / 2;
  const nearest = [...placesIn(walls, bounds)].sort((a, b) => Math.hypot(a.x - centreX, a.z - middleZ) - Math.hypot(b.x - centreX, b.z - middleZ));
  return nearest.slice(0, 200).map((place) => createPlacedItem(CHAIR.id, place.x, place.z));
}

/** How far a set can go west before a wall stops it: the distance from the set to the wall it is carried to. A move longer than the room is wide reaches it. */
function gapToWestWall(edge: RoomEdge, pieces: readonly PlacedItem[], roomWidth: number): number {
  const first = keepInRoom(edge, pieces, -(roomWidth + 5), 0);
  if (first === null) throw new Error("The set stands in the room: it can be moved");
  return -first.dx;
}

/** The gathered set whose distance from the west wall is nearest `target` metres, among blocks centred from the west bound to the east. */
function chairsGatheredStartingAt(edge: RoomEdge, walls: PlannerRoomDimensions, bounds: Bounds, target: number): { readonly pieces: readonly PlacedItem[]; readonly gap: number } {
  let best: { readonly pieces: readonly PlacedItem[]; readonly gap: number } | null = null;
  for (let centreX = bounds.minX; centreX <= bounds.maxX; centreX += 0.5) {
    const pieces = chairsGatheredAround(walls, bounds, centreX);
    const gap = gapToWestWall(edge, pieces, bounds.maxX - bounds.minX);
    if (best === null || Math.abs(gap - target) < Math.abs(best.gap - target)) best = { pieces, gap };
  }
  if (best === null) throw new Error("No block of 200 chairs stands in the room");
  return best;
}

function moved(pieces: readonly PlacedItem[], dx: number, dz: number): readonly PlacedItem[] {
  return pieces.map((piece) => ({ ...piece, x: piece.x + dx, z: piece.z + dz }));
}

function quantile(sorted: readonly number[], share: number): number {
  return sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))] ?? Number.NaN;
}

/** A hand: the distances past the wall (metres) it tries, and how the line says it. */
interface Hand {
  readonly said: string;
  readonly distances: readonly number[];
}

function handsFor(roomWidth: number): readonly Hand[] {
  const fixed = (value: number): string => value.toFixed(1);
  return [
    { said: "0.2 m to 6.0 m past the wall (30 distances)", distances: Array.from({ length: 30 }, (_unused, index) => 0.2 * (index + 1)) },
    { said: `${fixed(roomWidth)} m past the wall (one room-width)`, distances: Array.from({ length: 10 }, () => roomWidth) },
    { said: `${fixed(3 * roomWidth)} m past the wall (three room-widths)`, distances: Array.from({ length: 10 }, () => 3 * roomWidth) },
  ];
}

/**
 * Times each hand's moves, three passes over its distances, the hand drifting a little along the wall as it goes. The
 * spread set is first carried to the wall; a gathered set is carried from where it stands, so a hand `distance` past the
 * wall asks one move of the set's start distance and `distance` together.
 */
function measure(room: string, set: "spread" | "gathered", edge: RoomEdge, pieces: readonly PlacedItem[], roomWidth: number): void {
  // How far the set stands from the wall it is carried to: the hand's distance is measured from the wall, so a set not
  // yet against it is carried that much further.
  const first = keepInRoom(edge, pieces, -(roomWidth + 5), 0);
  if (first === null) throw new Error("The set stands in the room: it can be moved");
  const start = set === "spread" ? moved(pieces, first.dx, first.dz) : pieces;
  const gap = set === "spread" ? 0 : -first.dx;
  const where = set === "spread"
    ? "spread over the room, set starts 0.0 m from the west wall (against it)"
    : `gathered, set starts ${gap.toFixed(1)} m from the west wall`;
  for (const hand of handsFor(roomWidth)) {
    const times: number[] = [];
    for (let pass = 0; pass < 3; pass += 1) {
      hand.distances.forEach((distance, index) => {
        const started = performance.now();
        const move = keepInRoom(edge, start, -(gap + distance), 0.4 * Math.sin(index + 1));
        times.push(performance.now() - started);
        expect(move === null || Number.isFinite(move.dx + move.dz)).toBe(true);
      });
    }
    const sorted = [...times].sort((a, b) => a - b);
    const fixed = (value: number): string => value.toFixed(2);
    const nearest = Math.min(...hand.distances);
    const furthest = Math.max(...hand.distances);
    const asked = nearest === furthest ? `${(gap + nearest).toFixed(1)} m` : `${(gap + nearest).toFixed(1)} m to ${(gap + furthest).toFixed(1)} m`;
    console.log(`edge-cost: ${runnerVendor()}; ${room}; ${String(pieces.length)} chairs ${where}; hand ${hand.said}; one move asks ${asked}; ${String(times.length)} moves; median ${fixed(quantile(sorted, 0.5))} ms; 95th percentile ${fixed(quantile(sorted, 0.95))} ms; slowest ${fixed(quantile(sorted, 1))} ms`);
  }
}

/** Each case times many runs of moves over 200 chairs; the time is what it is, so the cases wait as long as they must. */
const PATIENCE_MS = 1_800_000;

/** How far from the west wall a block of 200 gathered chairs is asked to start (metres), as near as the room lets it stand. */
const GATHERED_STARTS: readonly number[] = [1.7, 3, 6];

describe("what a pointer move costs the edge", () => {
  it("in the Saloon, a shaped room", () => {
    const { outline } = TRADES_HALL_ROOM_FLOORS.saloon;
    const walls = plannerRoomOf(outline.map(({ x, y }) => [x, y] as const), 4, NO_PIER_RUNS);
    const xs = outline.map((point) => point.x);
    const zs = outline.map((point) => point.y);
    const bounds = { minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) };
    const edge = roomEdgeOf(walls, outline);
    const width = bounds.maxX - bounds.minX;
    const spread = chairsSpread(walls, bounds);
    expect(spread).toHaveLength(200);
    measure("Saloon", "spread", edge, spread, width);
    for (const target of GATHERED_STARTS) {
      const gathered = chairsGatheredStartingAt(edge, walls, bounds, target);
      expect(gathered.pieces).toHaveLength(200);
      measure("Saloon", "gathered", edge, gathered.pieces, width);
    }
  }, PATIENCE_MS);

  it("in the Grand Hall, a rectangle", () => {
    const walls = { width: 21.135, length: 10.59, height: 6.7 };
    const bounds = { minX: -10, maxX: 10, minZ: -5, maxZ: 5 };
    const edge = roomEdgeOf(walls, TRADES_HALL_ROOMS[0].floorPlanOutline);
    const spread = chairsSpread(walls, bounds);
    expect(spread).toHaveLength(200);
    measure("Grand Hall", "spread", edge, spread, walls.width);
    for (const target of GATHERED_STARTS) {
      const gathered = chairsGatheredStartingAt(edge, walls, bounds, target);
      expect(gathered.pieces).toHaveLength(200);
      measure("Grand Hall", "gathered", edge, gathered.pieces, walls.width);
    }
  }, PATIENCE_MS);
});
