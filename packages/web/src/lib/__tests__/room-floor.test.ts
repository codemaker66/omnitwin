import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { TRADES_HALL_ROOM_FLOORS, type FloorPlanPoint } from "@omnitwin/types";
import { GRAND_HALL_RENDER_DIMENSIONS } from "../../constants/scale.js";
import { resolveRoomGeometry, roomGeometries } from "../../data/room-geometries.js";
import { getCatalogueItemBySlug, type CatalogueItem } from "../catalogue.js";
import { createGhostWorld, judgeGhost } from "../ghost-truth.js";
import { computeRotatedFootprint, createPlacedItem, isWithinRoomBounds, snapToWallEdge } from "../placement.js";
import {
  MAIN_BODY_MAX_LINES,
  discWithinFloor,
  floorCentre,
  floorOfOutline,
  mainBodyCentre,
  NO_PIER_RUNS,
  pierRunsFor,
  plannerRoomOf,
  rectWithinFloor,
  roomFloorOf,
  type PlannerRoomDimensions,
  type RoomFloor,
} from "../room-floor.js";
import { drawnPierRuns } from "./drawn-pier-runs.js";

type Polygon = readonly (readonly [number, number])[];

function rectangle(minX: number, minZ: number, maxX: number, maxZ: number): Polygon {
  return [[minX, minZ], [maxX, minZ], [maxX, maxZ], [minX, maxZ]];
}

function wallsOf(name: string): Polygon {
  const geometry = roomGeometries[name];
  if (geometry === undefined) throw new Error(`no geometry for ${name}`);
  return geometry.wallPolygon;
}

function piece(slug: string): CatalogueItem {
  const found = getCatalogueItemBySlug(slug);
  if (found === undefined) throw new Error(`no catalogue item ${slug}`);
  return found;
}

function floorOf(outline: Polygon): RoomFloor {
  const floor = floorOfOutline(outline);
  if (floor === undefined) throw new Error("no floor");
  return floor;
}

describe("which rooms carry a floor", () => {
  it("gives the Grand Hall none: its walls are the rectangle its dimensions already say", () => {
    expect(roomFloorOf(wallsOf("Grand Hall"), drawnPierRuns("Grand Hall"))).toBeUndefined();
    // The laser scan's 21.135 m by 10.59 m, 6.7 m high (#391).
    expect(plannerRoomOf(wallsOf("Grand Hall"), 6.7, drawnPierRuns("Grand Hall"))).toStrictEqual({ width: 21.135, length: 10.59, height: 6.7 });
    expect(plannerRoomOf(wallsOf("Grand Hall"), 6.7, drawnPierRuns("Grand Hall"))).toStrictEqual(GRAND_HALL_RENDER_DIMENSIONS);
  });

  it("gives none to any rectangle centred on the origin, whichever corner it starts from and whichever way round", () => {
    expect(roomFloorOf(rectangle(-6.7, -5.6, 6.7, 5.6), NO_PIER_RUNS)).toBeUndefined();
    expect(roomFloorOf(rectangle(-4, -2, 4, 2), NO_PIER_RUNS)).toBeUndefined();
    expect(roomFloorOf([[4, 2], [4, -2], [-4, -2], [-4, 2]], NO_PIER_RUNS)).toBeUndefined();
  });

  it.each(["Robert Adam Room", "Reception Room", "Saloon"])("gives the %s its own walls", (name) => {
    const floor = roomFloorOf(wallsOf(name), drawnPierRuns(name));
    expect(floor?.outline).toEqual(wallsOf(name));
    expect(roomFloorOf(wallsOf(name), drawnPierRuns(name))).toBe(floor);
    expect(plannerRoomOf(wallsOf(name), 3, drawnPierRuns(name)).floor).toBe(floor);
  });

  it("gives one to a rectangle that is not centred, and to a centred shape that is not a rectangle", () => {
    expect(roomFloorOf(rectangle(0, 0, 21, 10.5), NO_PIER_RUNS)).toMatchObject({ minX: 0, maxX: 21, minZ: 0, maxZ: 10.5 });
    expect(roomFloorOf([[-2, -2], [2, -2], [2, 2], [0, 3], [-2, 2]], NO_PIER_RUNS)).toBeDefined();
    expect(roomFloorOf([[-2, -2], [2, -2], [0, 2]], NO_PIER_RUNS)).toBeDefined();
  });

  it("puts the Robert Adam Room's bounds where its walls are: 2.65 m off the origin", () => {
    const floor = roomFloorOf(wallsOf("Robert Adam Room"), drawnPierRuns("Robert Adam Room"));
    expect(floor).toMatchObject({ minX: -5.7, maxX: 5.7, minZ: -3.7 });
    expect(floor?.maxZ).toBeCloseTo(9.0, 9);
    expect(floor === undefined ? null : floorCentre(floor).z).toBeCloseTo(2.65, 9);
    expect(plannerRoomOf(wallsOf("Robert Adam Room"), 2.18, drawnPierRuns("Robert Adam Room"))).toMatchObject({ width: 11.4, height: 2.18 });
  });

  it("carries a floor for a room drawn from its stored outline when that outline starts at a corner", () => {
    const geometry = resolveRoomGeometry({ name: "Hired Hall", heightM: "4", floorPlanOutline: [{ x: 0, y: 0 }, { x: 12, y: 0 }, { x: 12, y: 8 }, { x: 0, y: 8 }] }, null);
    if (geometry === null) throw new Error("no geometry");
    const room = plannerRoomOf(geometry.wallPolygon, geometry.ceilingHeight, NO_PIER_RUNS);
    const chair = piece("burgess-turini-18-3");
    expect(room).toMatchObject({ width: 12, length: 8, height: 4 });
    // The box centred on the origin took (−3, −2) for floor and (9, 6) for wall.
    expect(isWithinRoomBounds(9, 6, chair, 0, room)).toBe(true);
    expect(isWithinRoomBounds(-3, -2, chair, 0, room)).toBe(false);
  });
});

describe("pier runs by the record (pierRunsFor)", () => {
  /** The Reception Room's row as the API gives it back: its record's outline through JSON, as [x, z]. */
  const stored: Polygon = (JSON.parse(JSON.stringify(TRADES_HALL_ROOM_FLOORS["reception-room"].outline)) as FloorPlanPoint[]).map((point) => [point.x, point.y] as const);

  it("gives the Reception Room stored at its record its runs while the venue read is still out, as when it says Trades Hall", () => {
    expect(pierRunsFor("reception-room", stored, null)).toEqual([2, 3, 5, 6]);
    expect(pierRunsFor("reception-room", stored, true)).toEqual([2, 3, 5, 6]);
    expect(pierRunsFor("reception-room", stored, false)).toEqual([]);
  });

  it("gives none to the record's corners from another start, the other way round, or with the first repeated at the end", () => {
    const [first, ...rest] = stored;
    if (first === undefined) throw new Error("no corner");
    expect(pierRunsFor("reception-room", [...rest, first], true)).toEqual([]);
    expect(pierRunsFor("reception-room", [...stored].reverse(), true)).toEqual([]);
    expect(pierRunsFor("reception-room", [...stored, first], true)).toEqual([]);
  });
});

describe("a footprint on a floor", () => {
  const lShape = floorOf([[0, 0], [6, 0], [6, 3], [3, 3], [3, 8], [0, 8]]);

  it("stands inside when wholly within the walls, flush against them included", () => {
    expect(rectWithinFloor(lShape, 1, 1, 1, 1)).toBe(true);
    expect(rectWithinFloor(lShape, 5, 2, 1, 1)).toBe(true);
    expect(rectWithinFloor(lShape, 1.5, 6.5, 1.5, 1.5)).toBe(true);
    // The last bit of a sum must not put a flush piece outside.
    expect(rectWithinFloor(lShape, 6 - 0.21, 3 - 0.29, 0.21, 0.29)).toBe(true);
  });

  it("stands outside when any of it is through a wall, the inner corner included", () => {
    expect(rectWithinFloor(lShape, 5.5, 1, 1, 1)).toBe(false);
    expect(rectWithinFloor(lShape, 3, 3, 0.5, 0.5)).toBe(false);
    expect(rectWithinFloor(lShape, 4.5, 5, 0.5, 0.5)).toBe(false);
    expect(rectWithinFloor(lShape, 3.002, 6, 1, 1)).toBe(false);
    // Wide enough to bridge the notch with every corner on floor or beyond it.
    expect(rectWithinFloor(lShape, 3, 4, 3, 4)).toBe(false);
  });

  it("keeps a disc as far from every wall as its radius", () => {
    expect(discWithinFloor(lShape, 1.5, 5, 1.5)).toBe(true);
    expect(discWithinFloor(lShape, 1.5, 5, 1.51)).toBe(false);
    // The inner corner is 1.41 m from (2, 2) and 1.13 m from (2.2, 2.2).
    expect(discWithinFloor(lShape, 2, 2, 1.3)).toBe(true);
    expect(discWithinFloor(lShape, 2.2, 2.2, 1.2)).toBe(false);
    expect(discWithinFloor(lShape, 4.5, 5, 0.1)).toBe(false);
  });

  it("reads the same floor whichever way round the walls are listed", () => {
    const reversed = floorOf([...lShape.outline].reverse());
    for (const [x, z, hw, hd] of [[1, 1, 1, 1], [5.5, 1, 1, 1], [3, 3, 0.5, 0.5], [1.5, 6.5, 1.5, 1.5]] as const) {
      expect(rectWithinFloor(reversed, x, z, hw, hd)).toBe(rectWithinFloor(lShape, x, z, hw, hd));
    }
    expect(reversed.walls.map((wall) => wall.roomSide).sort()).toEqual(lShape.walls.map((wall) => wall.roomSide).sort());
  });
});

describe("the floor's rules on a centred rectangle are the rectangle's own", () => {
  // The Grand Hall never carries a floor. Given one all the same, the walls' rule must say what the rectangle's says.
  const plain: PlannerRoomDimensions = plannerRoomOf(wallsOf("Grand Hall"), 6.7, drawnPierRuns("Grand Hall"));
  const walled: PlannerRoomDimensions = { ...plain, floor: floorOf(wallsOf("Grand Hall")) };
  const poses = [
    { item: piece("burgess-turini-18-3"), rotationY: 0 },
    { item: piece("trestle-6ft"), rotationY: Math.PI / 4 },
    { item: piece("round-table-6ft-white"), rotationY: 0 },
    { item: piece("platform"), rotationY: 0 },
  ];

  it("lets a piece stand on the same floor", () => {
    let compared = 0;
    for (const { item, rotationY } of poses) {
      for (let x = -11.5; x <= 11.5; x += 0.25) {
        for (let z = -6.25; z <= 6.25; z += 0.25) {
          compared += 1;
          expect(isWithinRoomBounds(x, z, item, rotationY, walled), `${item.slug} at (${String(x)}, ${String(z)})`)
            .toBe(isWithinRoomBounds(x, z, item, rotationY, plain));
        }
      }
    }
    expect(compared).toBeGreaterThan(15000);
  });

  it("pulls a piece to the same walls, wherever the rectangle's pull leaves it inside the room", () => {
    let compared = 0;
    for (const { item, rotationY } of poses) {
      for (let x = -11.5; x <= 11.5; x += 0.25) {
        for (let z = -6.25; z <= 6.25; z += 0.25) {
          const was = snapToWallEdge(x, z, item, rotationY, plain);
          if (!isWithinRoomBounds(was.x, was.z, item, rotationY, plain)) continue;
          compared += 1;
          expect(snapToWallEdge(x, z, item, rotationY, walled), `${item.slug} at (${String(x)}, ${String(z)})`).toEqual(was);
        }
      }
    }
    expect(compared).toBeGreaterThan(10000);
  });

  it("gives the ghost the same verdict, push and depth", () => {
    const chair = piece("burgess-turini-18-3");
    const { halfW, halfD } = computeRotatedFootprint(chair, 0);
    const was = createGhostWorld([], plain);
    const now = createGhostWorld([], walled);
    for (let x = -11.4; x <= 11.4; x += 0.19) {
      for (let z = -6.2; z <= 6.2; z += 0.17) {
        // Within a thousandth of a millimetre of a wall the two rules may round differently.
        if (Math.abs(Math.abs(x) + halfW - plain.width / 2) < 1e-5 || Math.abs(Math.abs(z) + halfD - plain.length / 2) < 1e-5) continue;
        const stamp = [createPlacedItem(chair.id, x, z)];
        const a = judgeGhost(stamp, was);
        const b = judgeGhost(stamp, now);
        const at = `(${String(x)}, ${String(z)})`;
        expect(b.state, at).toBe(a.state);
        expect(b.dx, at).toBeCloseTo(a.dx, 9);
        expect(b.dz, at).toBeCloseTo(a.dz, 9);
        expect(b.obstacle?.kind, at).toBe(a.obstacle?.kind);
        expect(b.obstacle?.depthM ?? 0, at).toBeCloseTo(a.obstacle?.depthM ?? 0, 9);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// T-760. A partial banquet fill is balanced on a floor's main body
// (mainBodyCentre): the largest rectangle on the floor with its sides along
// the lines of the walls that run near the axes (a hundredth of their length;
// lines within a centimetre are one). The search is bounded to
// MAIN_BODY_MAX_LINES lines along each axis; an outline with more, or with no
// such walls, takes the middle of its bounds.
// ---------------------------------------------------------------------------

/** An ellipse 12 by 8 m traced with `corners` corners: a drawn curve. */
function tracedEllipse(corners: number): Polygon {
  return Array.from({ length: corners }, (_, i) => {
    const turn = (2 * Math.PI * i) / corners;
    return [6 * Math.cos(turn), 4 * Math.sin(turn)] as const;
  });
}

/** A 12 by 8 m rectangle traced with `corners` corners, each up to 5 mm off its line (a fixed scatter): a survey's walls. */
function scatteredRectangle(corners: number): Polygon {
  let seed = 7;
  const scatter = (): number => {
    seed = (seed * 16807) % 2147483647;
    return (seed / 2147483647 - 0.5) * 0.01;
  };
  const perSide = corners / 4;
  const sides = [[-6, -4, 6, -4], [6, -4, 6, 4], [6, 4, -6, 4], [-6, 4, -6, -4]] as const;
  return sides.flatMap(([ax, az, bx, bz]) => Array.from({ length: perSide }, (_, i) => {
    const t = i / perSide;
    return [ax + (bx - ax) * t + scatter(), az + (bz - az) * t + scatter()] as const;
  }));
}

/** A room 12 by 8 m whose north-east corner steps down in `steps` square steps and whose south-west corner is a quarter circle traced with `curve` corners. */
function steppedAndCurved(steps: number, curve: number): Polygon {
  const corners: (readonly [number, number])[] = [[-2, -4], [6, -4], [6, 0]];
  for (let i = 1; i <= steps; i += 1) {
    corners.push([6 - (4 * (i - 1)) / steps, (4 * i) / steps], [6 - (4 * i) / steps, (4 * i) / steps]);
  }
  corners.push([-6, 4], [-6, 0]);
  for (let i = 1; i < curve; i += 1) {
    const turn = (Math.PI / 2) * (i / curve);
    corners.push([-2 - 4 * Math.cos(turn), -4 * Math.sin(turn)]);
  }
  return corners;
}

/** How many lines the floor's walls square to the axes stand on, along x and along z. */
function wallLines(floor: RoomFloor): readonly [number, number] {
  const along = (axis: "x" | "z"): number => new Set(floor.walls.filter((wall) => wall.axis === axis).map((wall) => wall.at)).size;
  return [along("x"), along("z")];
}

describe("a floor's main body (mainBodyCentre)", () => {
  it("is the Robert Adam Room's upper section, not the middle of its bounds at the step, and the middle of the Saloon's and the Reception Room's bounds", () => {
    const adam = roomFloorOf(wallsOf("Robert Adam Room"), drawnPierRuns("Robert Adam Room"));
    if (adam === undefined) throw new Error("the Robert Adam Room has no floor");
    // The upper section runs x -5.7 to 5.7 and z -3.7 to 3.7; the bounds run to z 9.0, their middle at the step.
    expect(mainBodyCentre(adam).x).toBeCloseTo(0, 9);
    expect(mainBodyCentre(adam).z).toBeCloseTo(0, 9);
    expect(floorCentre(adam).z).toBeCloseTo(2.65, 9);
    for (const name of ["Saloon", "Reception Room"]) {
      const floor = roomFloorOf(wallsOf(name), drawnPierRuns(name));
      if (floor === undefined) throw new Error(`${name} has no floor`);
      expect(mainBodyCentre(floor).x, name).toBeCloseTo(floorCentre(floor).x, 9);
      expect(mainBodyCentre(floor).z, name).toBeCloseTo(floorCentre(floor).z, 9);
    }
  });

  it("is the Robert Adam Room's upper section, and the middle of the Saloon's and the Reception Room's main body, when their walls are measured a hair or a centimetre off the axes", () => {
    const near = (outline: Polygon, x: number, z: number, label: string): void => {
      const centre = mainBodyCentre(floorOf(outline));
      expect(Math.abs(centre.x - x), `${label}: x ${String(centre.x)}`).toBeLessThan(0.01);
      expect(Math.abs(centre.z - z), `${label}: z ${String(centre.z)}`).toBeLessThan(0.01);
    };
    const moved = (outline: Polygon, corner: number, dz: number): Polygon => outline.map(([x, z], i) => (i === corner ? [x, z + dz] as const : [x, z] as const));
    const turned = (outline: Polygon, angle: number): Polygon => outline.map(([x, z]) => [x * Math.cos(angle) - z * Math.sin(angle), x * Math.sin(angle) + z * Math.cos(angle)] as const);
    const jittered = (outline: Polygon, most: number, seed: number): Polygon => {
      let state = seed;
      const next = (): number => {
        state = (state * 16807) % 2147483647;
        return (state / 2147483647 - 0.5) * 2 * most;
      };
      return outline.map(([x, z]) => [x + next(), z + next()] as const);
    };
    const adam = wallsOf("Robert Adam Room");
    // One corner a centimetre out: the north wall's east end (5.7, -3.7) at -3.69, so that wall is out of square.
    expect(adam[1]).toEqual([5.7, -3.7]);
    near(moved(adam, 1, 0.01), 0, 0, "the Robert Adam Room's north wall 1 cm out");
    near(turned(adam, 1e-10), 0, 0, "the Robert Adam Room turned 1e-10 rad");
    for (let seed = 1; seed <= 10; seed += 1) {
      near(jittered(adam, 1e-9, seed * 7919), 0, 0, `the Robert Adam Room, every corner up to 1e-9 m out (seed ${String(seed)})`);
      near(jittered(adam, 0.001, seed * 7919), 0, 0, `the Robert Adam Room, every corner up to 1 mm out (seed ${String(seed)})`);
    }
    near(moved(wallsOf("Saloon"), 1, 0.01), 0, 0, "the Saloon's south wall 1 cm out");
    near(moved(wallsOf("Reception Room"), 1, 0.01), 0, 0, "the Reception Room's north wall 1 cm out");
  });

  it("takes a wall's line while it leans no more than a hundredth of its length from an axis, and not beyond", () => {
    const adam = wallsOf("Robert Adam Room");
    // The north wall, 11.4 m from (-5.7, -3.7) to (5.7, -3.7), its east end moved by 0.113 m (0.991/100) or 0.115 m (1.009/100).
    const leaning = (dz: number): { readonly x: number; readonly z: number } => mainBodyCentre(floorOf(adam.map(([x, z], i) => (i === 1 ? [x, z + dz] as const : [x, z] as const))));
    const under = leaning(0.113);
    expect(Math.abs(under.x)).toBeLessThan(0.01);
    expect(Math.abs(under.z - 0.0565)).toBeLessThan(0.001);
    // Over the lean the wall gives no line, and the upper section has no north side to stand on.
    const over = leaning(0.115);
    expect(Math.hypot(over.x, over.z)).toBeGreaterThan(1);
  });

  it("finds the measured Robert Adam Room's larger section, its outline turned by up to 0.003 rad", () => {
    // The measured outline, checked in with the surveyed-room tools: 64 corners, 22 lines along x and 20 along z.
    const parsed: unknown = JSON.parse(readFileSync(resolve(import.meta.dirname, "../../../../..", "tools/surveyed-rooms/robert-adam-room.room.json"), "utf8"));
    const vertices = typeof parsed === "object" && parsed !== null && "walls" in parsed && typeof parsed.walls === "object" && parsed.walls !== null && "vertices" in parsed.walls ? parsed.walls.vertices : undefined;
    if (!Array.isArray(vertices)) throw new Error("the measured outline has no walls.vertices");
    const measured: Polygon = vertices.map((vertex: unknown) => {
      if (!Array.isArray(vertex) || typeof vertex[0] !== "number" || typeof vertex[1] !== "number") throw new Error("a corner is not [x, z]");
      return [vertex[0], vertex[1]] as const;
    });
    expect(measured).toHaveLength(64);
    for (const angle of [-0.003, -0.002, -0.001, 0, 0.001, 0.002, 0.003]) {
      const floor = floorOf(measured.map(([x, z]) => [x * Math.cos(angle) - z * Math.sin(angle), x * Math.sin(angle) + z * Math.cos(angle)] as const));
      const centre = mainBodyCentre(floor);
      // Searched, not the bounds' middle (on the steps): the larger section about (0.07, -4.79).
      expect(Math.hypot(centre.x - floorCentre(floor).x, centre.z - floorCentre(floor).z), `turned ${String(angle)} rad`).toBeGreaterThan(4);
      expect(Math.hypot(centre.x - 0.0695, centre.z + 4.7945), `turned ${String(angle)} rad`).toBeLessThan(0.05);
    }
  });

  it("is found in milliseconds on outlines of 96 to 150 corners, and is the middle of the bounds where no wall runs near an axis or the lines are more than its budget", () => {
    const ellipse = floorOf(tracedEllipse(128));
    const scattered = floorOf(scatteredRectangle(96));
    const overBudget = floorOf(steppedAndCurved(30, 70));
    const atBudget = floorOf(steppedAndCurved(23, 100));
    expect(wallLines(ellipse)).toEqual([0, 0]);
    expect(Math.min(...wallLines(overBudget))).toBeGreaterThan(MAIN_BODY_MAX_LINES);
    expect(Math.max(...wallLines(atBudget))).toBe(MAIN_BODY_MAX_LINES);
    expect(atBudget.outline.length).toBe(150);
    const started = performance.now();
    const centres = [ellipse, scattered, overBudget, atBudget].map((floor) => mainBodyCentre(floor));
    const took = performance.now() - started;
    // Searched over every corner's lines, these took 1.7 to 22 s each on a desktop; bounded, about 20 ms in all.
    expect(took).toBeLessThan(1000);
    // No wall of the ellipse runs near an axis, and the stepped floor has more lines than the budget.
    for (const [floor, centre] of [[ellipse, centres[0]], [overBudget, centres[2]]] as const) {
      expect(centre).toEqual(floorCentre(floor));
    }
    // The scattered rectangle's walls lean under a hundredth of their length, so it is searched: its main body is
    // itself, within a centimetre of the bounds' middle but not on it, as a fall-back would be.
    const scatteredCentre = centres[1];
    if (scatteredCentre === undefined) throw new Error("no centre");
    const fromMiddle = Math.hypot(scatteredCentre.x - floorCentre(scattered).x, scatteredCentre.z - floorCentre(scattered).z);
    expect(fromMiddle).toBeGreaterThan(0);
    expect(fromMiddle).toBeLessThan(0.01);
    // At the budget the search runs: its main body is the larger part of the floor, off the bounds' middle.
    const searched = centres[3];
    if (searched === undefined) throw new Error("no centre");
    expect(discWithinFloor(atBudget, searched.x, searched.z, 0.01)).toBe(true);
    expect(Math.hypot(searched.x - floorCentre(atBudget).x, searched.z - floorCentre(atBudget).z)).toBeGreaterThan(1);
  });
});
