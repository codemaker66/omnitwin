import { afterEach, describe, expect, it, vi } from "vitest";
import { toRealWorld, toRenderSpace } from "../../constants/scale.js";
import { roomGeometries } from "../../data/room-geometries.js";
import { usePlannerEventStore } from "../../stores/planner-event-store.js";
import { BANQUET_CHAIR_CLEARANCE_M, planBanquetFill } from "../auto-fill.js";
import { getCatalogueItem, getCatalogueItemBySlug, type CatalogueItem } from "../catalogue.js";
import { DEFAULT_PLANNER_ROUND_TABLE_SLUG, PLANNER_CHAIR_BY_EVENT, PLANNER_CHAIR_SLUGS } from "../furniture-defaults.js";
import { computeRotatedFootprint } from "../placement.js";
import {
  INNER_CORNER_CLEARANCE_M,
  bandedWalls,
  discKeepsBand,
  discWithinFloor,
  innerCornersOf,
  roomFloorOf,
  type RoomFloor,
} from "../room-floor.js";
import { banquetSeatsPerTable, createTableGroup, tableGroupPlanningRadius } from "../table-group.js";
import { footprintInsideWalls, insideWalls, TOUCHING, type Walls } from "./walls-the-slow-way.js";
import { drawnPierRuns } from "./drawn-pier-runs.js";
import { TRADES_HALL_ROOM_FLOORS, TRADES_HALL_SHAPED_ROOM_SLUGS } from "@omnitwin/types";

// ---------------------------------------------------------------------------
// T-760. A banquet fill in the Saloon, the Reception Room and the Robert Adam
// Room keeps the 0.6 m band along every run of wall and comes no nearer than
// INNER_CORNER_CLEARANCE_M to a pier or step corner (Blake's decision, 26
// November 2026), nor to the runs of wall that count as piers along their
// whole length (pierRunsFor: the Reception Room's step walls, Blake's decision,
// 28 November 2026), and it leaves no room for one more group: after the fill, a
// search of the floor finds nowhere another round could stand under the same
// rules. Where a piece may stand is judged here the slow way (walls sampled a
// centimetre at a time, lib/__tests__/walls-the-slow-way), not by the
// planner's own geometry.
// ---------------------------------------------------------------------------

type Point = readonly [number, number];

const SHAPED_ROOMS = [
  { name: "Saloon" },
  { name: "Reception Room" },
  { name: "Robert Adam Room" },
] as const;

/** More guests than any of these rooms takes with either chair: a fill for them is the room's whole fill. */
const MORE_THAN_ANY_ROOM_TAKES = 200;

/** The event that sets each chair the planner sets: none for the unasked chair. */
function eventFor(chair: string): keyof typeof PLANNER_CHAIR_BY_EVENT | null {
  if (chair === "burgess-turini-18-3") return null;
  const kinds = Object.keys(PLANNER_CHAIR_BY_EVENT) as (keyof typeof PLANNER_CHAIR_BY_EVENT)[];
  const kind = kinds.find((candidate) => PLANNER_CHAIR_BY_EVENT[candidate] === chair);
  if (kind === undefined) throw new Error(`no event sets ${chair}`);
  return kind;
}

afterEach(() => {
  usePlannerEventStore.setState({ eventKind: null });
});

function wallsOf(name: string): Walls {
  const geometry = roomGeometries[name];
  if (geometry === undefined) throw new Error(`no geometry for ${name}`);
  return geometry.wallPolygon.map(([x, z]) => [toRenderSpace(x), toRenderSpace(z)] as const);
}

function floorOf(name: string): RoomFloor {
  const geometry = roomGeometries[name];
  const floor = geometry === undefined ? undefined : roomFloorOf(geometry.wallPolygon, drawnPierRuns(name));
  if (floor === undefined) throw new Error(`${name} has no floor of its own`);
  return floor;
}

function piece(slug: string): CatalogueItem {
  const found = getCatalogueItemBySlug(slug);
  if (found === undefined) throw new Error(`no catalogue item ${slug}`);
  return found;
}

/**
 * The inner corners, the slow way: each corner where walking the walls turns
 * back into the room by 45 degrees or more. The room is on the side the
 * winding count says, tested a centimetre off the middle of the wall in.
 */
function innerCornersSlow(walls: Walls): Point[] {
  const corners: Point[] = [];
  walls.forEach((corner, i) => {
    const before = walls[(i - 1 + walls.length) % walls.length] ?? corner;
    const after = walls[(i + 1) % walls.length] ?? corner;
    const inX = corner[0] - before[0];
    const inZ = corner[1] - before[1];
    const length = Math.hypot(inX, inZ);
    // The room's side of the wall coming in: left (+1) or right (−1) of the way walked.
    const leftX = (before[0] + corner[0]) / 2 - (inZ / length) * 0.01;
    const leftZ = (before[1] + corner[1]) / 2 + (inX / length) * 0.01;
    const roomOnLeft = insideWalls(walls, leftX, leftZ);
    const outX = after[0] - corner[0];
    const outZ = after[1] - corner[1];
    const cross = inX * outZ - inZ * outX;
    const turnsAway = roomOnLeft ? cross < 0 : cross > 0;
    const degrees = (Math.atan2(Math.abs(cross), inX * outX + inZ * outZ) * 180) / Math.PI;
    if (turnsAway && degrees >= 45 - 1e-9) corners.push(corner);
  });
  return corners;
}

/**
 * Every centimetre of every wall, with the clearance a group keeps from it:
 * `corner` along the whole of a pier run (`piers`, run i joining corner i to
 * corner i + 1) and within the band of an inner corner, the band elsewhere.
 */
function wallSamples(walls: Walls, band: number, corner: number, piers: readonly number[]): { readonly x: number; readonly z: number; readonly clearance: number }[] {
  const corners = innerCornersSlow(walls);
  const samples: { x: number; z: number; clearance: number }[] = [];
  walls.forEach(([ax, az], i) => {
    const [bx, bz] = walls[(i + 1) % walls.length] ?? [ax, az];
    const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 0.01));
    for (let s = 0; s <= steps; s += 1) {
      const x = ax + ((bx - ax) * s) / steps;
      const z = az + ((bz - az) * s) / steps;
      const nearCorner = piers.includes(i) || corners.some(([cx, cz]) => Math.hypot(x - cx, z - cz) <= band + 1e-9);
      samples.push({ x, z, clearance: nearCorner ? corner : band });
    }
  });
  return samples;
}

/** A room's pier runs, as the planner gives them to the room stored at its drawn floor (pierRunsFor). */
function piersOf(name: string): readonly number[] {
  return drawnPierRuns(name);
}

/** Whether a round of `radius` centred at (x, z) stands inside the walls, keeping each sample's clearance from it. */
function roundKeeps(walls: Walls, samples: ReturnType<typeof wallSamples>, x: number, z: number, radius: number): boolean {
  if (!insideWalls(walls, x, z)) return false;
  // A centimetre between samples brings a wall at most 0.05 mm nearer than its nearest sample at these distances.
  return samples.every((sample) => Math.hypot(x - sample.x, z - sample.z) >= radius + sample.clearance - 1e-4);
}

/** A spot on a grid of `step` (offset from the walls' bounds) where one more round could stand beside `centres`, or null. */
function oneMoreRound(walls: Walls, samples: ReturnType<typeof wallSamples>, radius: number, spacing: number, centres: readonly Point[], step: number, offset: number): Point | null {
  const xs = walls.map(([x]) => x);
  const zs = walls.map(([, z]) => z);
  for (let x = Math.min(...xs) + offset; x <= Math.max(...xs); x += step) {
    for (let z = Math.min(...zs) + offset; z <= Math.max(...zs); z += step) {
      if (!centres.every(([cx, cz]) => Math.hypot(x - cx, z - cz) >= spacing - 1e-6)) continue;
      if (roundKeeps(walls, samples, x, z, radius)) return [x, z];
    }
  }
  return null;
}

/** The fill a room's Lay out sets for its guests, banquet rounds of the planner's table and seats, on the room's own floor. */
function fillOf(name: string, guests: number, fill: typeof planBanquetFill = planBanquetFill): ReturnType<typeof planBanquetFill> {
  const table = piece(DEFAULT_PLANNER_ROUND_TABLE_SLUG);
  const floor = floorOf(name);
  return fill(table, guests, banquetSeatsPerTable(table), toRealWorld(floor.maxX - floor.minX), toRealWorld(floor.maxZ - floor.minZ), { floor });
}

/** The rounds' centres Lay out sets for the guests, metres, to the millimetre and with no negative zero. */
function centres(name: string, guests: number): number[][] {
  return (fillOf(name, guests)?.tables ?? []).map((t) => [Number(t.xM.toFixed(3)) + 0, Number(t.zM.toFixed(3)) + 0]);
}

describe("the inner corners a fill may come near (INNER_CORNER_CLEARANCE_M)", () => {
  it("are the corners of the piers, the steps and the recesses, and not the vertices that draw a curve", () => {
    for (const { name } of SHAPED_ROOMS) {
      const slow = innerCornersSlow(wallsOf(name)).map(([x, z]) => `${x.toFixed(3)},${z.toFixed(3)}`).sort();
      const planner = innerCornersOf(floorOf(name)).map(([x, z]) => `${x.toFixed(3)},${z.toFixed(3)}`).sort();
      expect(planner, name).toEqual(slow);
    }
    // The Saloon's eight alcove mouths, the Reception Room's two step corners, the Robert Adam Room's step and its four door recesses.
    expect(innerCornersOf(floorOf("Saloon"))).toHaveLength(8);
    expect(innerCornersOf(floorOf("Reception Room"))).toHaveLength(2);
    const adam = innerCornersOf(floorOf("Robert Adam Room")).map(([x, z]) => [toRealWorld(x), toRealWorld(z)]);
    expect(adam).toHaveLength(5);
    // The curved wall (x −5.7 to −4.5, z 4.2 to 8.2) keeps the full band: none of its vertices is an inner corner.
    expect(adam.some(([x, z]) => x !== undefined && z !== undefined && x < -4.4 && z > 4.1 && z < 8.3)).toBe(false);
  });

  it("let a round come to the clearance across a step corner and along the step's walls, and keep the band along a run of wall that is not one", () => {
    const floor = floorOf("Reception Room");
    const radius = 1.5;
    const band = toRenderSpace(BANQUET_CHAIR_CLEARANCE_M);
    const corner = toRenderSpace(INNER_CORNER_CLEARANCE_M);
    // Across the step corner at (3.65, 1.0), on its bisector, from the upper floor.
    const across = (gap: number): boolean => {
      const away = (radius + gap) / Math.SQRT2;
      return discKeepsBand(floor, toRenderSpace(3.65 - away), toRenderSpace(1.0 - away), toRenderSpace(radius), band, corner);
    };
    expect(across(INNER_CORNER_CLEARANCE_M + 0.001)).toBe(true);
    expect(across(INNER_CORNER_CLEARANCE_M - 0.001)).toBe(false);
    // Facing the lower section's side wall (x = 3.65, a step wall) halfway down it, 2.5 m from the step corner: the corner's clearance.
    const facingStep = (gap: number): boolean => discKeepsBand(floor, toRenderSpace(3.65 - radius - gap), toRenderSpace(3.5), toRenderSpace(radius), band, corner);
    expect(facingStep(INNER_CORNER_CLEARANCE_M + 0.001)).toBe(true);
    expect(facingStep(INNER_CORNER_CLEARANCE_M - 0.001)).toBe(false);
    // Facing the upper section's side wall (x = 4.8), 4 m from the step corner: the band.
    const facingSide = (gap: number): boolean => discKeepsBand(floor, toRenderSpace(4.8 - radius - gap), toRenderSpace(-3.0), toRenderSpace(radius), band, corner);
    expect(facingSide(BANQUET_CHAIR_CLEARANCE_M + 0.001)).toBe(true);
    expect(facingSide(BANQUET_CHAIR_CLEARANCE_M - 0.001)).toBe(false);
  });

  it("count the Reception Room's step walls as piers, the runs that meet at its step corners, and keep the band on every other run beyond the corners' stretch", () => {
    const walls = wallsOf("Reception Room");
    const corners = innerCornersSlow(walls);
    const piers = piersOf("Reception Room");
    // Each step corner and the two runs that meet there: run i joins corner i to corner i + 1.
    const meeting = walls.flatMap((corner, i) => (corners.some(([x, z]) => x === corner[0] && z === corner[1]) ? [(i - 1 + walls.length) % walls.length, i] : []));
    expect([...piers].sort((a, b) => a - b)).toEqual([...meeting].sort((a, b) => a - b));
    expect(piers).toHaveLength(4);
    // No other room has pier runs.
    expect(TRADES_HALL_SHAPED_ROOM_SLUGS.filter((slug) => TRADES_HALL_ROOM_FLOORS[slug].planner.pierRuns.length > 0)).toEqual(["reception-room"]);
    // On the planner's floor, every stretch of a run that is not a step wall keeps the band, but within the band of a corner.
    const floor = floorOf("Reception Room");
    const band = toRenderSpace(BANQUET_CHAIR_CLEARANCE_M);
    const corner = toRenderSpace(INNER_CORNER_CLEARANCE_M);
    const onRun = (run: number, x: number, z: number): boolean => {
      const [ax, az] = walls[run] ?? [0, 0];
      const [bx, bz] = walls[(run + 1) % walls.length] ?? [0, 0];
      return Math.abs((bx - ax) * (z - az) - (bz - az) * (x - ax)) < 1e-9 && x >= Math.min(ax, bx) - 1e-9 && x <= Math.max(ax, bx) + 1e-9 && z >= Math.min(az, bz) - 1e-9 && z <= Math.max(az, bz) + 1e-9;
    };
    for (const stretch of bandedWalls(floor, band, corner)) {
      const run = walls.findIndex((_corner, i) => onRun(i, stretch.ax, stretch.az) && onRun(i, stretch.bx, stretch.bz));
      expect(run, `stretch (${String(stretch.ax)}, ${String(stretch.az)})-(${String(stretch.bx)}, ${String(stretch.bz)})`).toBeGreaterThanOrEqual(0);
      const middle = [(stretch.ax + stretch.bx) / 2, (stretch.az + stretch.bz) / 2] as const;
      const nearCorner = corners.some(([x, z]) => Math.hypot(middle[0] - x, middle[1] - z) <= band + 1e-9);
      expect(stretch.clearance, `run ${String(run)} at (${middle[0].toFixed(2)}, ${middle[1].toFixed(2)})`).toBe(piers.includes(run) || nearCorner ? corner : band);
    }
  });

  it("with the clearance set to the band, keep the band from every wall, as a disc on the floor did before", () => {
    for (const { name } of SHAPED_ROOMS) {
      const floor = floorOf(name);
      const band = toRenderSpace(BANQUET_CHAIR_CLEARANCE_M);
      const radius = toRenderSpace(1.5);
      expect(bandedWalls(floor, band, band).every((wall) => wall.clearance === band), name).toBe(true);
      for (let x = floor.minX; x <= floor.maxX; x += 0.25) {
        for (let z = floor.minZ; z <= floor.maxZ; z += 0.25) {
          expect(discKeepsBand(floor, x, z, radius, band, band), `${name} (${x.toFixed(2)}, ${z.toFixed(2)})`).toBe(discWithinFloor(floor, x, z, radius + band));
        }
      }
    }
  });
});

/**
 * The fill's maximality and walls, for one clearance at the inner corners:
 * the fill as it is laid (`fill`), judged by a clearance of `corner` metres,
 * with the chair the planner's event store sets. Gives back what each room seats.
 */
function judgeTheFill(fill: typeof planBanquetFill, corner: number): Record<string, number> {
  const table = piece(DEFAULT_PLANNER_ROUND_TABLE_SLUG);
  const seats = banquetSeatsPerTable(table);
  const radius = tableGroupPlanningRadius(table, seats);
  const spacing = 2 * radius + BANQUET_CHAIR_CLEARANCE_M;
  const seated: Record<string, number> = {};
  for (const { name } of SHAPED_ROOMS) {
    const walls = wallsOf(name);
    const plan = fillOf(name, MORE_THAN_ANY_ROOM_TAKES, fill);
    expect(plan, name).not.toBeNull();
    if (plan === null) continue;
    // More guests than the room takes, so the fill is the room's whole fill.
    expect(plan.meetsTarget, name).toBe(false);
    seated[name] = plan.chairs;
    const centres: Point[] = plan.tables.map((t) => [toRenderSpace(t.xM), toRenderSpace(t.zM)] as const);
    // The step walls keep the corners' clearance, whatever it is set to: they count as piers.
    const samples = wallSamples(walls, toRenderSpace(BANQUET_CHAIR_CLEARANCE_M), toRenderSpace(corner), piersOf(name));

    // Every round keeps the walls' clearances, and the aisle between rings is kept.
    for (const [x, z] of centres) expect(roundKeeps(walls, samples, x, z, toRenderSpace(radius)), `${name}: the round at (${x.toFixed(2)}, ${z.toFixed(2)})`).toBe(true);
    centres.forEach(([ax, az], i) => {
      for (const [bx, bz] of centres.slice(i + 1)) {
        expect(Math.hypot(ax - bx, az - bz), `${name}: rounds at (${ax.toFixed(2)}, ${az.toFixed(2)}) and (${bx.toFixed(2)}, ${bz.toFixed(2)})`).toBeGreaterThanOrEqual(toRenderSpace(spacing) - 1e-6);
      }
    });

    // Every piece set, table and chair, stands wholly inside the walls.
    for (const t of plan.tables) {
      for (const placed of createTableGroup(table.id, toRenderSpace(t.xM), toRenderSpace(t.zM), t.rotationY, seats)) {
        const item = getCatalogueItem(placed.catalogueItemId);
        if (item === undefined) throw new Error(`no catalogue item ${placed.catalogueItemId}`);
        const { halfW, halfD } = computeRotatedFootprint(item, placed.rotationY, placed.scale);
        expect(footprintInsideWalls(walls, placed.x, placed.z, halfW, halfD, TOUCHING), `${name}: ${item.slug} at (${placed.x.toFixed(2)}, ${placed.z.toFixed(2)})`).toBe(true);
      }
    }

    // No room for one more: a round is the same disc at every turn, and the fill sets its rounds square,
    // so a 10 cm grid set off the fill's own (and a 2.5 cm one set off again) is searched for one spot.
    for (const [step, offset] of [[0.1, 0.03], [0.025, 0.0125]] as const) {
      const extra = oneMoreRound(walls, samples, toRenderSpace(radius), toRenderSpace(spacing), centres, toRenderSpace(step), toRenderSpace(offset));
      expect(extra === null ? null : extra.map((v) => Number(toRealWorld(v).toFixed(3))), `${name}: one more round fits beside the ${String(centres.length)} the fill set (grid ${String(step)} m)`).toBeNull();
    }
  }
  return seated;
}

/**
 * What each room's whole fill seats, by the chair the planner sets (the
 * Burgess Turini unasked and for corporate and other events, the Chiavari
 * for a wedding; a round's ring follows its chair) and the inner corners'
 * clearance: 0.15 m as set, and 0.3 m and 0.6 m in its place. Each fill is
 * maximal (judgeTheFill: no spot for one more round beside it), not always the
 * floor's maximum: with the Chiavari at 0.15 m a least-slack search finds
 * seven rounds (70) on the Reception Room's floor, each about 4 cm inside its
 * limits, that the fill's grid and sweeps do not find; it lays six.
 */
const SEATS: Readonly<Record<string, Readonly<Record<string, Readonly<Record<string, number>>>>>> = {
  "burgess-turini-18-3": {
    "0.15": { Saloon: 40, "Reception Room": 60, "Robert Adam Room": 50 },
    "0.3": { Saloon: 30, "Reception Room": 50, "Robert Adam Room": 50 },
    "0.6": { Saloon: 30, "Reception Room": 40, "Robert Adam Room": 50 },
  },
  "chiavari-chair": {
    "0.15": { Saloon: 50, "Reception Room": 60, "Robert Adam Room": 70 },
    "0.3": { Saloon: 50, "Reception Room": 60, "Robert Adam Room": 60 },
    "0.6": { Saloon: 50, "Reception Room": 60, "Robert Adam Room": 60 },
  },
};

describe("a banquet fill on a shaped room's floor", () => {
  it("is pinned for every chair the planner sets", () => {
    expect(Object.keys(SEATS).sort()).toEqual([...PLANNER_CHAIR_SLUGS].sort());
  });

  for (const chair of PLANNER_CHAIR_SLUGS) {
    it(`${chair}: leaves no room for one more round, and seats ${JSON.stringify(SEATS[chair]?.["0.15"])}, at the inner corners' clearance (${String(INNER_CORNER_CLEARANCE_M)} m)`, () => {
      expect(INNER_CORNER_CLEARANCE_M).toBe(0.15);
      usePlannerEventStore.setState({ eventKind: eventFor(chair) });
      expect(judgeTheFill(planBanquetFill, INNER_CORNER_CLEARANCE_M)).toEqual(SEATS[chair]?.["0.15"]);
    }, 120_000);

    for (const corner of [0.3, 0.6]) {
      it(`${chair}: leaves no room for one more round, and seats ${JSON.stringify(SEATS[chair]?.[String(corner)])}, with the inner corners' clearance set to ${String(corner)} m`, async () => {
        vi.resetModules();
        vi.doMock("../room-floor.js", async (importOriginal) => ({ ...(await importOriginal<typeof import("../room-floor.js")>()), INNER_CORNER_CLEARANCE_M: corner }));
        try {
          const { planBanquetFill: fillAt } = await import("../auto-fill.js");
          // The fresh modules read their own event store; this file's table-group reads this one.
          const { usePlannerEventStore: freshEvents } = await import("../../stores/planner-event-store.js");
          freshEvents.setState({ eventKind: eventFor(chair) });
          usePlannerEventStore.setState({ eventKind: eventFor(chair) });
          expect(judgeTheFill(fillAt, corner)).toEqual(SEATS[chair]?.[String(corner)]);
        } finally {
          vi.doUnmock("../room-floor.js");
          vi.resetModules();
        }
      }, 120_000);
    }
  }

  it("with the planner's default chair, sets the Saloon's and the Robert Adam Room's rounds where it set them before the step walls counted as piers, and the Reception Room's where today's planner sets them", () => {
    expect(centres("Saloon", 60)).toEqual([[1.35, -1.25], [-4.35, -1.1], [4.15, 1.2], [-1.45, 1.25]]);
    expect(centres("Robert Adam Room", 60)).toEqual([[-3.541, -1.541], [3.541, -1.541], [0, 0.555], [-3.541, 2.65], [-2.35, 6.4]]);
    // The six rounds master lays on the bounds of the Reception Room's walls (b2ccfc7c), chairs 0.257 m from the lower
    // section's side walls and 0.503 m from the step's returns. The step-wall rule lays the same at every guest count
    // with this chair, by run; pinned here at the whole fill, and at partial counts below.
    expect(centres("Reception Room", 80)).toEqual([[-1.859, -3.718], [1.859, -3.718], [-1.859, 0], [1.859, 0], [-1.859, 3.718], [1.859, 3.718]]);
  });

  it("with the planner's default chair, lays the Reception Room's partial fills and one of the Saloon's where master lays them", () => {
    // Measured on master 98a533f4 (28 November 2026): its store's Lay out, planBanquetFill on the bounds of the drawn
    // walls, centred, with no floor of the room's own, and the planner's default chair; its rounds at these counts.
    const masterLays: Readonly<Record<string, Readonly<Record<string, readonly (readonly [number, number])[]>>>> = {
      "Reception Room": {
        "10": [[-1.859, 0]],
        "30": [[-1.859, -3.718], [-1.859, 0], [1.859, 0]],
        "50": [[-1.859, -3.718], [1.859, -3.718], [-1.859, 0], [1.859, 0], [-1.859, 3.718]],
      },
      // Counts whose fill is trimmed, so a balance anywhere else would move them.
      Saloon: { "10": [[0, 0]], "20": [[-3.718, 0], [0, 0]] },
    };
    for (const [name, counts] of Object.entries(masterLays)) {
      for (const [guests, rounds] of Object.entries(counts)) {
        expect(centres(name, Number(guests)), `${name}, ${guests} guests`).toEqual(rounds);
      }
    }
  });
});
