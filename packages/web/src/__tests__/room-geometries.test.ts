import { describe, it, expect } from "vitest";
import { TRADES_HALL_ROOMS } from "@omnitwin/types";
import {
  KEPT_ROOMS,
  roomGeometries,
  computeBoundingBox,
  isPointInPolygon,
  isRecordedGrandHall,
  resolveRoomGeometry,
  type GrandHallCandidate,
  type SpaceLike,
} from "../data/room-geometries.js";
import {
  HALL_HALF_LENGTH,
  HALL_HALF_WIDTH,
  HALL_HEIGHT,
  HALL_LENGTH,
  HALL_WALLS,
  HALL_WIDTH,
} from "../components/grand-hall/hall-spec.js";
import { scaleForRendering } from "../constants/scale.js";
import { getCatalogueItemBySlug } from "../lib/catalogue.js";
import { UNASKED_PLANNER_CHAIR_SLUG } from "../lib/furniture-defaults.js";
import { computeRotatedFootprint, isWithinRoomBounds, snapToWallEdge } from "../lib/placement.js";
import { plannerInteractionFloorShape } from "../lib/planner-interaction-floor.js";

// ---------------------------------------------------------------------------
// Room geometry data tests
// ---------------------------------------------------------------------------

const ROOM_NAMES = ["Grand Hall", "Saloon", "Reception Room", "Robert Adam Room"] as const;

describe("a room named like something else", () => {
  // The names every JavaScript object already answers to.
  it.each(["constructor", "toString", "__proto__", "hasOwnProperty"])("draws a room called %s from its own walls and height", (name) => {
    const outline = [{ x: 0, y: 0 }, { x: 8, y: 0 }, { x: 8, y: 6 }, { x: 0, y: 6 }];
    const room = resolveRoomGeometry({ name, heightM: "4", floorPlanOutline: outline }, null);
    expect(room).toMatchObject({
      wallPolygon: [[0, 0], [8, 0], [8, 6], [0, 6]], ceilingHeight: 4, features: [], hasDome: false, domeRadius: 0,
    });
  });
});

describe("room geometries — all rooms", () => {
  it("defines all 4 Trades Hall rooms", () => {
    for (const name of ROOM_NAMES) {
      expect(roomGeometries[name]).toBeDefined();
    }
  });

  it("every room has at least 4 polygon points", () => {
    for (const name of ROOM_NAMES) {
      const geom = roomGeometries[name];
      expect(geom).toBeDefined();
      if (geom !== undefined) {
        expect(geom.wallPolygon.length).toBeGreaterThanOrEqual(4);
      }
    }
  });

  it("no polygon has self-intersecting edges (basic: all points are distinct)", () => {
    for (const name of ROOM_NAMES) {
      const geom = roomGeometries[name];
      if (geom === undefined) continue;
      const seen = new Set<string>();
      for (const [x, z] of geom.wallPolygon) {
        const key = `${String(x)},${String(z)}`;
        expect(seen.has(key)).toBe(false);
        seen.add(key);
      }
    }
  });

  it("polygons have clockwise winding (positive signed area)", () => {
    for (const name of ROOM_NAMES) {
      const geom = roomGeometries[name];
      if (geom === undefined) continue;
      // Shoelace formula — clockwise in screen coords = positive area
      let area = 0;
      const n = geom.wallPolygon.length;
      for (let i = 0; i < n; i++) {
        const a = geom.wallPolygon[i];
        const b = geom.wallPolygon[(i + 1) % n];
        if (a !== undefined && b !== undefined) {
          area += a[0] * b[1] - b[0] * a[1];
        }
      }
      // Clockwise = negative in standard math coords, positive in screen coords
      // Either sign is fine as long as it's consistent — just check it's non-zero
      expect(Math.abs(area)).toBeGreaterThan(0);
    }
  });
});

describe("ceiling heights", () => {
  it("Grand Hall is the scan's clear 6.7 m to the coffered ceiling, not the dome", () => {
    // The release lead's decision of 11 November 2026: the room's height is
    // hall-spec's HALL_HEIGHT, the one the drawn hall is built to.
    expect(roomGeometries["Grand Hall"]?.ceilingHeight).toBe(HALL_HEIGHT);
    expect(HALL_HEIGHT).toBe(6.7);
  });

  it("Saloon is 5.4m", () => {
    expect(roomGeometries["Saloon"]?.ceilingHeight).toBe(5.4);
  });

  it("Reception Room is 3.2m", () => {
    expect(roomGeometries["Reception Room"]?.ceilingHeight).toBe(3.2);
  });

  it("Robert Adam Room is 2.18m", () => {
    expect(roomGeometries["Robert Adam Room"]?.ceilingHeight).toBe(2.18);
  });
});

describe("Grand Hall features", () => {
  it("places on the E57 interior the planner draws, not the old hand-drawn 21 m × 10.5 m", () => {
    const geom = roomGeometries["Grand Hall"];
    if (geom === undefined) throw new Error("Grand Hall geometry missing");
    const box = computeBoundingBox(geom.wallPolygon);
    expect([box.minX, box.maxX, box.minZ, box.maxZ]).toEqual([
      -HALL_HALF_LENGTH, HALL_HALF_LENGTH, -HALL_HALF_WIDTH, HALL_HALF_WIDTH,
    ]);
    expect(box.width).toBe(HALL_LENGTH);
    expect(box.depth).toBe(HALL_WIDTH);
    // The scan's own figures, so a change to either side shows here.
    expect(box.width).toBeCloseTo(21.135, 9);
    expect(box.depth).toBeCloseTo(10.59, 9);
  });

  it("has a vertex at both ends of every wall the planner draws", () => {
    const polygon = roomGeometries["Grand Hall"]?.wallPolygon ?? [];
    const isVertex = (x: number, z: number): boolean =>
      polygon.some(([px, pz]) => Math.abs(px - x) < 1e-9 && Math.abs(pz - z) < 1e-9);
    expect(HALL_WALLS).toHaveLength(4);
    for (const wall of HALL_WALLS) {
      const [x0, , z0] = wall.origin;
      expect(isVertex(x0, z0), `${wall.id} wall start`).toBe(true);
      expect(isVertex(x0 + wall.tangent[0] * wall.length, z0 + wall.tangent[2] * wall.length), `${wall.id} wall end`).toBe(true);
    }
  });

  it("has a dome", () => {
    const geom = roomGeometries["Grand Hall"];
    expect(geom?.hasDome).toBe(true);
    expect(geom?.domeRadius).toBe(3.5);
  });
});

describe("computeBoundingBox", () => {
  it("returns correct bounds for a simple rectangle", () => {
    const box = computeBoundingBox([[-5, -3], [5, -3], [5, 3], [-5, 3]]);
    expect(box.minX).toBe(-5);
    expect(box.maxX).toBe(5);
    expect(box.minZ).toBe(-3);
    expect(box.maxZ).toBe(3);
    expect(box.width).toBe(10);
    expect(box.depth).toBe(6);
  });
});

describe("isPointInPolygon", () => {
  const square: readonly (readonly [number, number])[] = [[-5, -5], [5, -5], [5, 5], [-5, 5]];

  it("returns true for point inside polygon", () => {
    expect(isPointInPolygon(0, 0, square)).toBe(true);
    expect(isPointInPolygon(3, 3, square)).toBe(true);
  });

  it("returns false for point outside polygon", () => {
    expect(isPointInPolygon(6, 0, square)).toBe(false);
    expect(isPointInPolygon(0, 6, square)).toBe(false);
  });

  it("works with L-shaped polygon", () => {
    const reception = roomGeometries["Reception Room"]?.wallPolygon ?? [];
    // Centre of upper section should be inside
    expect(isPointInPolygon(0, -3, reception)).toBe(true);
    // Centre of lower section should be inside
    expect(isPointInPolygon(0, 4, reception)).toBe(true);
    // Far corner outside L should be outside
    expect(isPointInPolygon(4.5, 4, reception)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// resolveRoomGeometry — per-space fallback resolution
// ---------------------------------------------------------------------------

describe("resolveRoomGeometry", () => {
  it("keeps a named Trades Hall room's presentation on the walls of its own row", () => {
    const space: SpaceLike = {
      name: "Saloon",
      heightM: "7",
      // A row is drawn as stored (T-773's third release); the room's ceiling,
      // which the polygon alone can't express, comes from its entry while the
      // venue is not another.
      floorPlanOutline: [
        { x: 0, y: 0 }, { x: 12, y: 0 }, { x: 12, y: 7 }, { x: 0, y: 7 },
      ],
    };
    const geom = resolveRoomGeometry(space, true);
    expect(geom).not.toBeNull();
    expect(geom?.wallPolygon).toEqual([[0, 0], [12, 0], [12, 7], [0, 7]]);
    expect(geom?.ceilingHeight).toBe(5.4);
    expect(geom?.hasDome).toBe(false);
  });

  it("gives a row named Grand Hall that is not the recorded hall nothing of the hall's entry: a plain room", () => {
    // The Grand Hall's entry (the scan's walls, the coffered ceiling, the dome) is the recorded hall's alone
    // (isRecordedGrandHall); any other row of the name is its own walls at its own height (the release lead's
    // ruling A on #544).
    const space: SpaceLike = {
      name: "Grand Hall",
      heightM: "7",
      floorPlanOutline: [
        { x: 0, y: 0 }, { x: 21, y: 0 }, { x: 21, y: 10 }, { x: 0, y: 10 },
      ],
    };
    for (const venue of [true, null, false]) {
      expect(resolveRoomGeometry(space, venue)).toEqual({
        wallPolygon: [[0, 0], [21, 0], [21, 10], [0, 10]], ceilingHeight: 7, features: [], hasDome: false, domeRadius: 0,
      });
    }
  });

  it("asks every caller for the venue read: it has no default", () => {
    const space: SpaceLike = { name: "Some Custom Room", heightM: "3", floorPlanOutline: [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 4 }] };
    // @ts-expect-error The venue read is required, so a caller that has none must say null.
    expect(resolveRoomGeometry(space)?.wallPolygon).toEqual(resolveRoomGeometry(space, null)?.wallPolygon);
  });

  it("derives a polygon geometry from floorPlanOutline when the name is unknown", () => {
    const space: SpaceLike = {
      name: "Some Custom Room",
      heightM: "3.5",
      floorPlanOutline: [
        { x: 0, y: 0 },
        { x: 8, y: 0 },
        { x: 8, y: 6 },
        { x: 0, y: 6 },
      ],
    };
    const geom = resolveRoomGeometry(space, null);
    expect(geom).not.toBeNull();
    expect(geom?.ceilingHeight).toBe(3.5);
    expect(geom?.hasDome).toBe(false);
    // wallPolygon is the outline mapped to [x, z] tuples in the same order.
    expect(geom?.wallPolygon).toEqual([[0, 0], [8, 0], [8, 6], [0, 6]]);
  });

  it("preserves L-shaped outlines end-to-end", () => {
    // A non-rectangular outline — the whole point of the polygon-as-truth
    // invariant. If the resolver degraded to a bbox rectangle here, the
    // test below would see a 4-vertex polygon instead of 6.
    const space: SpaceLike = {
      name: "L-Shaped Hall",
      heightM: "3",
      floorPlanOutline: [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 10, y: 4 },
        { x: 4, y: 4 },
        { x: 4, y: 10 },
        { x: 0, y: 10 },
      ],
    };
    const geom = resolveRoomGeometry(space, null);
    expect(geom).not.toBeNull();
    expect(geom?.wallPolygon).toHaveLength(6);
    // The carved-out corner at (7, 7) is outside the rendered polygon,
    // proving the fallback preserves the shape (not just a bbox).
    expect(isPointInPolygon(7, 7, geom?.wallPolygon ?? [])).toBe(false);
    // And a point in the L's occupied arm is inside.
    expect(isPointInPolygon(2, 7, geom?.wallPolygon ?? [])).toBe(true);
  });

  it("returns null when the space has neither a known name nor a usable polygon", () => {
    const space: SpaceLike = {
      name: "Degenerate",
      heightM: "3",
      floorPlanOutline: [{ x: 0, y: 0 }, { x: 1, y: 0 }], // < 3 points
    };
    expect(resolveRoomGeometry(space, null)).toBeNull();
  });

  it("falls back to a safe ceiling height when heightM is not a positive number", () => {
    const space: SpaceLike = {
      name: "Bad Height",
      heightM: "nope",
      floorPlanOutline: [
        { x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 4 }, { x: 0, y: 4 },
      ],
    };
    const geom = resolveRoomGeometry(space, null);
    expect(geom).not.toBeNull();
    expect(geom?.ceilingHeight).toBe(3); // the defensive default
  });
});

// ---------------------------------------------------------------------------
// The release lead's ruling on #544 (T-773's third release): the scan's walls
// are drawn for a room named "Grand Hall" only while its venue read is not
// false and its stored row is the recorded hall (TRADES_HALL_ROOMS, migration
// 0106), point for point and in the same order. Any other row is drawn as
// stored, so the planner and the API's save check judge the same floor.
// ---------------------------------------------------------------------------

describe("the Grand Hall's walls: the scan's only on the recorded row", () => {
  const recorded = TRADES_HALL_ROOMS[0];
  const hallRow = (floorPlanOutline: SpaceLike["floorPlanOutline"]): SpaceLike => ({ name: "Grand Hall", heightM: "6.70", floorPlanOutline });

  it("takes the recorded row from the Grand Hall's record: migration 0106's outline, ±10.57 × ±5.295 m", () => {
    expect([recorded.name, recorded.slug]).toEqual(["Grand Hall", "grand-hall"]);
    expect(recorded.floorPlanOutline).toEqual([{ x: -10.57, y: -5.295 }, { x: 10.57, y: -5.295 }, { x: 10.57, y: 5.295 }, { x: -10.57, y: 5.295 }]);
  });

  it.each([true, null])("draws the scan's 21.135 × 10.59 m walls on the recorded row, its JSON copy included (venue read %s)", (venue) => {
    const named = roomGeometries["Grand Hall"];
    expect(resolveRoomGeometry(hallRow(recorded.floorPlanOutline), venue)).toBe(named);
    const copy = JSON.parse(JSON.stringify(recorded.floorPlanOutline)) as SpaceLike["floorPlanOutline"];
    const geom = resolveRoomGeometry({ ...hallRow(copy), id: "s-recorded-hall" }, venue);
    expect(geom).toBe(named);
    const box = computeBoundingBox(geom?.wallPolygon ?? []);
    expect([box.width, box.depth]).toEqual([HALL_LENGTH, HALL_WIDTH]);
  });

  it("draws the recorded row as stored, with no dome, once the venue read says another venue", () => {
    const geom = resolveRoomGeometry(hallRow(recorded.floorPlanOutline), false);
    expect(geom?.wallPolygon).toEqual([[-10.57, -5.295], [10.57, -5.295], [10.57, 5.295], [-10.57, 5.295]]);
    expect(geom?.hasDome).toBe(false);
  });

  it("draws a row that starts at another corner of the recorded rectangle as stored: the same order is part of the match", () => {
    const [first, ...rest] = recorded.floorPlanOutline;
    if (first === undefined) throw new Error("no recorded corner");
    const geom = resolveRoomGeometry(hallRow([...rest, first]), true);
    expect(geom).not.toBe(roomGeometries["Grand Hall"]);
    expect(computeBoundingBox(geom?.wallPolygon ?? []).width).toBeCloseTo(21.14, 9);
  });

  it("draws an edited row as stored, one corner moved 1 cm, as a plain room: its own height and no dome", () => {
    const edited = recorded.floorPlanOutline.map((point, i) => (i === 0 ? { x: point.x + 0.01, y: point.y } : point));
    const geom = resolveRoomGeometry({ ...hallRow(edited), heightM: "7.25" }, true);
    expect(geom?.wallPolygon[0]?.[0]).toBeCloseTo(-10.56, 9);
    expect(computeBoundingBox(geom?.wallPolygon ?? []).width).toBeCloseTo(21.14, 9);
    expect([geom?.ceilingHeight, geom?.hasDome, geom?.domeRadius]).toEqual([7.25, false, 0]);
  });
});

// ---------------------------------------------------------------------------
// The one predicate (the release lead's ruling A on #544): the recorded Grand
// Hall is a space named "Grand Hall" whose venue read is not false and whose
// stored row is the recorded hall's, point for point in the record's order.
// The scan's walls, the modelled hall, its views, walk, captions, capture,
// arrival and surveyed doors all ask this one test.
// ---------------------------------------------------------------------------

describe("isRecordedGrandHall", () => {
  const recorded = TRADES_HALL_ROOMS[0];
  const hall = (floorPlanOutline: GrandHallCandidate["floorPlanOutline"], name = "Grand Hall"): GrandHallCandidate => ({ name, floorPlanOutline });
  const moved = (i: number, dx: number): GrandHallCandidate["floorPlanOutline"] =>
    recorded.floorPlanOutline.map((point, j) => (j === i ? { x: point.x + dx, y: point.y } : point));
  const [first, ...rest] = recorded.floorPlanOutline;
  if (first === undefined) throw new Error("no recorded corner");
  const corner = (x: number, z: number): { readonly x: number; readonly y: number } => ({ x, y: z });

  /** Rows named "Grand Hall" that are not the recorded hall: each is a room like any other. */
  const OTHER_ROWS: readonly (readonly [string, GrandHallCandidate["floorPlanOutline"]])[] = [
    ["an edit with one corner moved 1 cm", moved(0, 0.01)],
    ["an edit with one corner moved 1 cm outward", moved(3, -0.01)],
    ["a corner moved a micrometre, well past the JSON rounding the comparison allows", moved(2, 1e-6)],
    ["the recorded corners from another start", [...rest, first]],
    ["the recorded corners reversed", [...recorded.floorPlanOutline].reverse()],
    ["the recorded corners with the first repeated at the end", [...recorded.floorPlanOutline, first]],
    ["a second space's own outline, 12 x 8 m from the corner", [corner(0, 0), corner(12, 0), corner(12, 8), corner(0, 8)]],
    ["another venue's hall, 21 x 10.5 m from the corner", [corner(0, 0), corner(21, 0), corner(21, 10.5), corner(0, 10.5)]],
    ["the old hand-drawn hall, 21 x 10.5 m centred", [corner(-10.5, -5.25), corner(10.5, -5.25), corner(10.5, 5.25), corner(-10.5, 5.25)]],
    ["no outline", []],
  ];

  it.each([true, null])("holds for the recorded row, and for its JSON copy, while the venue read is %s", (venue) => {
    expect(isRecordedGrandHall(hall(recorded.floorPlanOutline), venue)).toBe(true);
    const copy = JSON.parse(JSON.stringify(recorded.floorPlanOutline)) as GrandHallCandidate["floorPlanOutline"];
    expect(isRecordedGrandHall(hall(copy), venue)).toBe(true);
    // Within the comparison's 1e-9 m a corner is the record's: what a row's JSON gives back.
    expect(isRecordedGrandHall(hall(moved(1, 1e-10)), venue)).toBe(true);
  });

  it("fails for the recorded row once the venue read says another venue", () => {
    expect(isRecordedGrandHall(hall(recorded.floorPlanOutline), false)).toBe(false);
  });

  it.each(OTHER_ROWS)("fails for %s, whatever the venue read", (_what, outline) => {
    for (const venue of [true, null, false]) expect(isRecordedGrandHall(hall(outline), venue)).toBe(false);
  });

  it.each(["Great Hall", "grand hall", "Grand Hall ", "Saloon"])("fails for the recorded row named %j: the name is part of the test", (name) => {
    for (const venue of [true, null, false]) expect(isRecordedGrandHall(hall(recorded.floorPlanOutline, name), venue)).toBe(false);
  });

  it("is the test of the scan's walls: resolveRoomGeometry draws them exactly where it holds", () => {
    const rows: readonly GrandHallCandidate["floorPlanOutline"][] = [recorded.floorPlanOutline, ...OTHER_ROWS.map(([, outline]) => outline)];
    for (const outline of rows) {
      for (const name of ["Grand Hall", "Great Hall"]) {
        for (const venue of [true, null, false]) {
          const walls = resolveRoomGeometry({ name, heightM: "6.70", floorPlanOutline: outline }, venue) === roomGeometries["Grand Hall"];
          expect(walls, `${name} ${JSON.stringify(outline)} venue ${String(venue)}`).toBe(isRecordedGrandHall({ name, floorPlanOutline: outline }, venue));
        }
      }
    }
  });
});

describe("the kept rooms", () => {
  const square = (id: string): SpaceLike => ({ id, name: "Side Room", heightM: "3", floorPlanOutline: [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 4 }, { x: 0, y: 4 }] });

  it("keeps the room read most recently, and drops the one read least recently", () => {
    // The open room, then enough others to fill the kept rooms: the open room is the oldest kept.
    const open = resolveRoomGeometry(square("s-kept-open"), true);
    const others = Array.from({ length: KEPT_ROOMS - 1 }, (_, i) => resolveRoomGeometry(square(`s-kept-${String(i + 1)}`), true));
    // The planner reads the open room again: now it is the most recently read.
    expect(resolveRoomGeometry(square("s-kept-open"), true)).toBe(open);
    // One more room: the least recently read is dropped, which is no longer the open one.
    resolveRoomGeometry(square(`s-kept-${String(KEPT_ROOMS)}`), true);
    expect(resolveRoomGeometry(square("s-kept-open"), true)).toBe(open);
    const dropped = resolveRoomGeometry(square("s-kept-1"), true);
    expect(dropped).not.toBe(others[0]);
    expect(dropped).toEqual(others[0]);
  });
});

// ---------------------------------------------------------------------------
// The Grand Hall as the planner uses it: the room size it derives from the
// outline (usePlannerRoomDimensions), and the bounds, wall snap and placement
// floor that read it. A piece set against a long wall stands on the drawn wall.
// ---------------------------------------------------------------------------

describe("Grand Hall — placing against the walls the planner draws", () => {
  // The hall as Trades Hall stores its row (migration 0106), which the planner draws at the scan's walls.
  const hall = resolveRoomGeometry({ name: "Grand Hall", heightM: "6.70", floorPlanOutline: TRADES_HALL_ROOMS[0].floorPlanOutline }, true);
  if (hall === null) throw new Error("Grand Hall geometry missing");
  const box = computeBoundingBox(hall.wallPolygon);
  // What usePlannerRoomDimensions hands the room-size store.
  const room = scaleForRendering({ width: box.width, length: box.depth, height: hall.ceilingHeight });
  const chair = getCatalogueItemBySlug(UNASKED_PLANNER_CHAIR_SLUG);
  if (chair === undefined) throw new Error("planner chair missing from the catalogue");
  const { halfW, halfD } = computeRotatedFootprint(chair, 0);

  it("lets a chair stand flush against each long wall and no further", () => {
    const flush = HALL_HALF_WIDTH - halfD;
    // The old 10.5 m outline stopped 4.5 cm short of the wall the hall draws.
    expect(flush).toBeGreaterThan(5.25 - halfD + 0.04);
    for (const side of [1, -1]) {
      expect(isWithinRoomBounds(0, side * flush, chair, 0, room)).toBe(true);
      expect(isWithinRoomBounds(0, side * (flush + 0.005), chair, 0, room)).toBe(false);
    }
  });

  it("lets a chair stand flush against each end wall", () => {
    const flush = HALL_HALF_LENGTH - halfW;
    for (const side of [1, -1]) {
      expect(isWithinRoomBounds(side * flush, 0, chair, 0, room)).toBe(true);
      expect(isWithinRoomBounds(side * (flush + 0.005), 0, chair, 0, room)).toBe(false);
    }
  });

  it("snaps a chair near a wall onto the drawn wall", () => {
    expect(snapToWallEdge(0, HALL_HALF_WIDTH - halfD - 0.04, chair, 0, room).z).toBeCloseTo(HALL_HALF_WIDTH - halfD, 9);
    expect(snapToWallEdge(0, -(HALL_HALF_WIDTH - halfD - 0.04), chair, 0, room).z).toBeCloseTo(-(HALL_HALF_WIDTH - halfD), 9);
    expect(snapToWallEdge(HALL_HALF_LENGTH - halfW - 0.04, 0, chair, 0, room).x).toBeCloseTo(HALL_HALF_LENGTH - halfW, 9);
  });

  it("raycasts placement over the whole scanned floor", () => {
    const points = plannerInteractionFloorShape(hall, room).getPoints();
    const xs = points.map((point) => point.x);
    // The shape's y is the floor's -z (planner-interaction-floor.ts).
    const zs = points.map((point) => -point.y);
    expect(Math.min(...xs)).toBeCloseTo(-HALL_HALF_LENGTH, 9);
    expect(Math.max(...xs)).toBeCloseTo(HALL_HALF_LENGTH, 9);
    expect(Math.min(...zs)).toBeCloseTo(-HALL_HALF_WIDTH, 9);
    expect(Math.max(...zs)).toBeCloseTo(HALL_HALF_WIDTH, 9);
  });

  it("measures the floor area the planner reports from the scanned interior", () => {
    expect(room.width * room.length).toBeCloseTo(223.82, 2);
  });
});
