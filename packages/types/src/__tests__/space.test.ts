import { describe, it, expect } from "vitest";
import {
  SpaceIdSchema,
  SpaceSlugSchema,
  SpaceDimensionsSchema,
  FloorPlanPointSchema,
  FloorPlanOutlineSchema,
  SpaceSchema,
  CreateSpaceSchema,
  polygonBoundingBox,
  floorPlanOutlineFault,
  floorPlanOutlineFaultWords,
  MAX_OUTLINE_CORNERS,
  TRADES_HALL_GRAND_HALL_DIMENSIONS,
  TRADES_HALL_ROBERT_ADAM_ROOM_DIMENSIONS,
  TRADES_HALL_RECEPTION_ROOM_DIMENSIONS,
  TRADES_HALL_SALOON_DIMENSIONS,
} from "../space.js";
import { TRADES_HALL_ROOMS, TRADES_HALL_ROOM_FLOORS, TRADES_HALL_SHAPED_ROOM_SLUGS, isTradesHallShapedRoomSlug } from "../trades-hall-room-floors.js";

// ---------------------------------------------------------------------------
// Test fixtures
// ---------------------------------------------------------------------------

const VALID_UUID = "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d";
const VALID_VENUE_UUID = "b2c3d4e5-f6a7-4b8c-9d0e-1f2a3b4c5d6e";
const VALID_DATETIME = "2025-01-15T10:30:00.000Z";

const validTriangle = [
  { x: 0, y: 0 },
  { x: 10, y: 0 },
  { x: 5, y: 8 },
];

const validRectangle = [
  { x: 0, y: 0 },
  { x: 21, y: 0 },
  { x: 21, y: 10.5 },
  { x: 0, y: 10.5 },
];

// New flat shape: widthM/lengthM/heightM as strings (numeric columns from DB).
// description is string | null (not optional with default).
const validSpace = {
  id: VALID_UUID,
  venueId: VALID_VENUE_UUID,
  name: "Grand Hall",
  slug: "grand-hall",
  description: "The flagship hall.",
  widthM: "21.00",
  lengthM: "10.50",
  heightM: "8.00",
  sortOrder: 0,
  floorPlanOutline: validRectangle,
  meshUrl: "https://example.com/mesh.glb",
  thumbnailUrl: "https://example.com/thumb.jpg",
  createdAt: VALID_DATETIME,
  updatedAt: VALID_DATETIME,
};

// CreateSpaceSchema uses numeric widthM/lengthM/heightM (not strings).
const validCreateSpace = {
  venueId: VALID_VENUE_UUID,
  name: "Grand Hall",
  slug: "grand-hall",
  widthM: 21,
  lengthM: 10.5,
  heightM: 8,
  sortOrder: 0,
  floorPlanOutline: validRectangle,
};

describe("SpaceIdSchema", () => {
  it.each([
    ["accepts a valid UUID", VALID_UUID, true],
    ["rejects a non-UUID string", "not-a-uuid", false],
    ["rejects an empty string", "", false],
  ] as const)("%s", (_case, value, taken) => {
    expect(SpaceIdSchema.safeParse(value).success).toBe(taken);
  });
});

describe("SpaceSlugSchema", () => {
  it.each([
    ["accepts a valid slug", "grand-hall", true],
    ["rejects uppercase", "Grand-Hall", false],
    ["rejects spaces", "grand hall", false],
    ["rejects empty string", "", false],
    ["rejects leading hyphen", "-grand", false],
    ["rejects trailing hyphen", "grand-", false],
  ] as const)("%s", (_case, value, taken) => {
    expect(SpaceSlugSchema.safeParse(value).success).toBe(taken);
  });
});

// The client's own convenience type: numbers, not the strings of a stored row.
describe("SpaceDimensionsSchema", () => {
  it.each([
    ["accepts valid dimensions", { width: 21, length: 10.5, height: 8 }, true],
    ["accepts fractional dimensions", { width: 0.5, length: 0.1, height: 0.01 }, true],
    ["rejects zero width", { width: 0, length: 10, height: 3 }, false],
    ["rejects negative width", { width: -5, length: 10, height: 3 }, false],
    ["rejects zero length", { width: 10, length: 0, height: 3 }, false],
    ["rejects negative length", { width: 10, length: -5, height: 3 }, false],
    ["rejects zero height", { width: 10, length: 10, height: 0 }, false],
    ["rejects negative height", { width: 10, length: 10, height: -2 }, false],
    ["rejects width exceeding 200m", { width: 201, length: 10, height: 3 }, false],
    ["accepts width of exactly 200m", { width: 200, length: 10, height: 3 }, true],
    ["rejects height exceeding 50m", { width: 10, length: 10, height: 51 }, false],
    ["accepts height of exactly 50m", { width: 10, length: 10, height: 50 }, true],
    ["rejects NaN width", { width: NaN, length: 10, height: 3 }, false],
    ["rejects missing width", { length: 10, height: 3 }, false],
    ["rejects missing length", { width: 10, height: 3 }, false],
    ["rejects missing height", { width: 10, length: 10 }, false],
  ] as const)("%s", (_case, size, taken) => {
    expect(SpaceDimensionsSchema.safeParse(size).success).toBe(taken);
  });
});

describe("FloorPlanPointSchema", () => {
  it.each([
    ["accepts valid coordinates", { x: 0, y: 0 }, true],
    ["accepts negative coordinates", { x: -10.5, y: -20.3 }, true],
    ["rejects Infinity for x", { x: Infinity, y: 0 }, false],
    ["rejects -Infinity for y", { x: 0, y: -Infinity }, false],
    ["rejects NaN for x", { x: NaN, y: 0 }, false],
    ["rejects NaN for y", { x: 0, y: NaN }, false],
    ["rejects missing x", { y: 0 }, false],
    ["rejects missing y", { x: 0 }, false],
    ["rejects string coordinates", { x: "10", y: "20" }, false],
  ] as const)("%s", (_case, point, taken) => {
    expect(FloorPlanPointSchema.safeParse(point).success).toBe(taken);
  });
});

describe("FloorPlanOutlineSchema", () => {
  it.each([
    ["accepts a triangle (3 points — minimum)", validTriangle, true],
    ["accepts a rectangle (4 points)", validRectangle, true],
    ["rejects 2 points (not a polygon)", [{ x: 0, y: 0 }, { x: 1, y: 1 }], false],
    ["rejects 1 point", [{ x: 0, y: 0 }], false],
    ["rejects empty array", [], false],
    ["rejects array with invalid point", [{ x: 0, y: 0 }, { x: Infinity, y: 0 }, { x: 5, y: 8 }], false],
  ] as const)("%s", (_case, outline, taken) => {
    expect(FloorPlanOutlineSchema.safeParse(outline).success).toBe(taken);
  });
});

describe("SpaceSchema", () => {
  it("accepts a fully valid space", () => {
    const result = SpaceSchema.safeParse(validSpace);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.name).toBe("Grand Hall");
      expect(result.data.widthM).toBe("21.00");
    }
  });

  it("accepts null description", () => {
    const result = SpaceSchema.safeParse({ ...validSpace, description: null });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.description).toBeNull();
    }
  });

  it("trims whitespace from name", () => {
    const result = SpaceSchema.safeParse({ ...validSpace, name: "  Grand Hall  " });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.name).toBe("Grand Hall");
    }
  });

  it.each([
    ["rejects missing id", "id"],
    ["rejects missing venueId", "venueId"],
    ["rejects missing name", "name"],
    ["rejects missing slug", "slug"],
    ["rejects missing widthM", "widthM"],
    ["rejects missing lengthM", "lengthM"],
    ["rejects missing heightM", "heightM"],
    ["rejects missing sortOrder", "sortOrder"],
    ["rejects missing floorPlanOutline", "floorPlanOutline"],
    ["rejects missing meshUrl (required but nullable)", "meshUrl"],
    ["rejects missing thumbnailUrl (required but nullable)", "thumbnailUrl"],
    ["rejects missing createdAt", "createdAt"],
    ["rejects missing updatedAt", "updatedAt"],
  ] as const)("%s", (_case, field) => {
    const { [field]: _, ...rest } = validSpace;
    expect(SpaceSchema.safeParse(rest).success).toBe(false);
  });

  it.each([
    ["accepts null meshUrl", { meshUrl: null }, true],
    ["accepts null thumbnailUrl", { thumbnailUrl: null }, true],
    ["rejects whitespace-only name (empty after trim)", { name: "   " }, false],
    ["rejects invalid UUID for id", { id: "bad" }, false],
    ["rejects invalid UUID for venueId", { venueId: "bad" }, false],
    ["rejects invalid URL for meshUrl", { meshUrl: "not-a-url" }, false],
    ["rejects invalid URL for thumbnailUrl", { thumbnailUrl: "not-a-url" }, false],
    ["rejects negative sortOrder", { sortOrder: -1 }, false],
    ["rejects float sortOrder", { sortOrder: 1.5 }, false],
    ["rejects name exceeding 200 characters", { name: "A".repeat(201) }, false],
    ["rejects description exceeding 2000 characters", { description: "A".repeat(2001) }, false],
    ["accepts description of exactly 2000 characters", { description: "A".repeat(2000) }, true],
    ["rejects invalid datetime for createdAt", { createdAt: "nope" }, false],
    ["rejects floorPlanOutline with fewer than 3 points", { floorPlanOutline: [{ x: 0, y: 0 }] }, false],
  ] as const)("%s", (_case, change, taken) => {
    expect(SpaceSchema.safeParse({ ...validSpace, ...change }).success).toBe(taken);
  });
});

describe("CreateSpaceSchema", () => {
  it("accepts a valid create space payload", () => {
    const result = CreateSpaceSchema.safeParse(validCreateSpace);
    expect(result.success).toBe(true);
  });

  it("defaults sortOrder to 0 when omitted", () => {
    const { sortOrder: _, ...noSort } = validCreateSpace;
    const result = CreateSpaceSchema.safeParse(noSort);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.sortOrder).toBe(0);
    }
  });

  it.each(["venueId", "name", "widthM", "lengthM", "heightM"] as const)("rejects missing %s", (field) => {
    const { [field]: _, ...rest } = validCreateSpace;
    expect(CreateSpaceSchema.safeParse(rest).success).toBe(false);
  });

  it.each([
    ["id", VALID_UUID],
    ["createdAt", VALID_DATETIME],
  ] as const)("does not accept %s field (strips extra keys)", (field, value) => {
    expect(field in CreateSpaceSchema.parse({ ...validCreateSpace, [field]: value })).toBe(false);
  });

  it("rejects zero widthM", () => {
    expect(CreateSpaceSchema.safeParse({ ...validCreateSpace, widthM: 0 }).success).toBe(false);
  });

  it("rejects negative heightM", () => {
    expect(CreateSpaceSchema.safeParse({ ...validCreateSpace, heightM: -1 }).success).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Trades Hall Room Constants — validate through schemas
// ---------------------------------------------------------------------------

describe("Trades Hall room constants", () => {
  it("Grand Hall has its laser-scanned dimensions and clear height", () => {
    // Blake's decision, 11 November 2026: the measured size; the height is
    // the clear 6.7 m to the coffered ceiling, never the dome's.
    expect(TRADES_HALL_GRAND_HALL_DIMENSIONS).toEqual({ width: 21.14, length: 10.59, height: 6.7 });
  });

  it("Robert Adam Room has correct dimensions", () => {
    expect(TRADES_HALL_ROBERT_ADAM_ROOM_DIMENSIONS).toEqual({ width: 9.7, length: 5.6, height: 2.18 });
  });

  it("Reception Room has correct dimensions", () => {
    expect(TRADES_HALL_RECEPTION_ROOM_DIMENSIONS).toEqual({ width: 13.4, length: 11.2, height: 3.2 });
  });

  it("Saloon has correct dimensions", () => {
    expect(TRADES_HALL_SALOON_DIMENSIONS).toEqual({ width: 12, length: 7, height: 5.4 });
  });

  it("room sort orders are sequential from 0", () => {
    const orders = TRADES_HALL_ROOMS.map((r) => r.sortOrder);
    expect(orders).toEqual([0, 1, 2, 3]);
  });

  it("Grand Hall outline corners match dimensions, centred on the origin", () => {
    // The outline the API stores for the scanned hall: ±10.57 × ±5.295 m.
    const room = TRADES_HALL_ROOMS[0];
    expect(room.floorPlanOutline).toEqual([
      { x: -10.57, y: -5.295 },
      { x: 10.57, y: -5.295 },
      { x: 10.57, y: 5.295 },
      { x: -10.57, y: 5.295 },
    ]);
  });

  it("gives every shaped room its registry floor, not the rectangle of its published size", () => {
    // T-773: the Robert Adam Room's floor is not centred on the origin (y from -3.7 to +9.0), so no
    // test may assume a room is; each shaped room's outline is its record in trades-hall-room-floors.
    for (const slug of TRADES_HALL_SHAPED_ROOM_SLUGS) {
      const room = TRADES_HALL_ROOMS.find((candidate) => candidate.slug === slug);
      expect(room?.name, slug).toBe(TRADES_HALL_ROOM_FLOORS[slug].name);
      expect(room?.floorPlanOutline, slug).toBe(TRADES_HALL_ROOM_FLOORS[slug].outline);
    }
    expect(TRADES_HALL_ROOMS.map((room) => room.slug).filter((slug) => !isTradesHallShapedRoomSlug(slug))).toEqual(["grand-hall"]);
  });

  it("each room has a non-empty name and slug", () => {
    for (const room of TRADES_HALL_ROOMS) {
      expect(room.name.length).toBeGreaterThan(0);
      expect(room.slug.length).toBeGreaterThan(0);
    }
  });
});

describe("polygonBoundingBox", () => {
  it("computes bbox of a unit square anchored at origin", () => {
    const bbox = polygonBoundingBox([
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 0, y: 1 },
    ]);
    expect(bbox).toEqual({ widthM: 1, lengthM: 1 });
  });

  it("computes bbox of a 21 x 10.5 rectangle (the Grand Hall's old hand-drawn size)", () => {
    const bbox = polygonBoundingBox([
      { x: 0, y: 0 },
      { x: 21, y: 0 },
      { x: 21, y: 10.5 },
      { x: 0, y: 10.5 },
    ]);
    expect(bbox).toEqual({ widthM: 21, lengthM: 10.5 });
  });

  it("handles rectangles centered on origin (negative coordinates)", () => {
    const bbox = polygonBoundingBox([
      { x: -10.5, y: -5.25 },
      { x: 10.5, y: -5.25 },
      { x: 10.5, y: 5.25 },
      { x: -10.5, y: 5.25 },
    ]);
    expect(bbox).toEqual({ widthM: 21, lengthM: 10.5 });
  });

  it("handles non-rectangular convex polygons (L-shape via bbox)", () => {
    // L-shaped room: the bbox is the axis-aligned enclosing rectangle,
    // which ignores the indented corner.
    const bbox = polygonBoundingBox([
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 4 },
      { x: 4, y: 4 },
      { x: 4, y: 8 },
      { x: 0, y: 8 },
    ]);
    expect(bbox).toEqual({ widthM: 10, lengthM: 8 });
  });

  it("throws when given fewer than 3 points (matches FloorPlanOutlineSchema)", () => {
    expect(() => polygonBoundingBox([{ x: 0, y: 0 }, { x: 1, y: 1 }]))
      .toThrow(/at least 3 points/);
  });

  it("produces the bbox the stored rows hold for every room", () => {
    // The Grand Hall's scanned interior, and each shaped room's drawn floor's bounds (T-773).
    const expected: Record<string, { w: number; l: number }> = {
      "grand-hall": { w: 21.14, l: 10.59 },
      "robert-adam-room": { w: 11.4, l: 12.7 },
      "reception-room": { w: 9.6, l: 12 },
      "saloon": { w: 13.1, l: 6.9 },
    };
    for (const room of TRADES_HALL_ROOMS) {
      const bbox = polygonBoundingBox(room.floorPlanOutline);
      const target = expected[room.slug];
      expect(target).toBeDefined();
      expect(bbox.widthM).toBeCloseTo(target!.w, 5);
      expect(bbox.lengthM).toBeCloseTo(target!.l, 5);
    }
  });
});

describe("floorPlanOutlineFault", () => {
  it("passes a triangle, a box, and every floor and room this repository keeps for Trades Hall", () => {
    expect(floorPlanOutlineFault(validTriangle)).toBeNull();
    expect(floorPlanOutlineFault(validRectangle)).toBeNull();
    expect(floorPlanOutlineFault([...validRectangle].reverse())).toBeNull();
    for (const slug of TRADES_HALL_SHAPED_ROOM_SLUGS) expect(floorPlanOutlineFault(TRADES_HALL_ROOM_FLOORS[slug].outline), slug).toBeNull();
    for (const room of TRADES_HALL_ROOMS) expect(floorPlanOutlineFault(room.floorPlanOutline), room.slug).toBeNull();
  });

  it("names the two walls that cross, by the corners they start from", () => {
    const bow = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 5 }, { x: 10, y: 5 }];
    const fault = floorPlanOutlineFault(bow);
    expect(fault).toEqual({ kind: "walls-cross", first: 2, second: 4 });
    if (fault === null) throw new Error("no fault");
    expect(floorPlanOutlineFaultWords(fault)).toBe("The wall from corner 2 crosses the wall from corner 4. Put the corners in order round the edge of the room.");
  });

  it("finds no floor in corners that stand in one line, or in one place", () => {
    for (const outline of [
      [{ x: 0, y: 0 }, { x: 5, y: 5 }, { x: 10, y: 10 }],
      [{ x: 2, y: 2 }, { x: 2, y: 2 }, { x: 2, y: 2 }],
      [{ x: 0, y: 0 }, { x: 10, y: 0 }],
    ]) expect(floorPlanOutlineFault(outline)).toEqual({ kind: "no-floor" });
    expect(floorPlanOutlineFaultWords({ kind: "no-floor" })).toBe("These corners enclose no floor. A room needs at least three that are not in one line.");
  });

  it("looks at no outline of more corners than a room is drawn with", () => {
    const ring = (corners: number, turns: number): { x: number; y: number }[] => Array.from({ length: corners }, (_, at) => ({
      x: 10 + 10 * Math.cos((2 * Math.PI * turns * at) / corners), y: 10 + 10 * Math.sin((2 * Math.PI * turns * at) / corners),
    }));
    expect(floorPlanOutlineFault(ring(MAX_OUTLINE_CORNERS, 1))).toBeNull();
    // Seven times round, its walls cross: had they been looked at, the answer would name two of them.
    const fault = floorPlanOutlineFault(ring(MAX_OUTLINE_CORNERS + 1, 7));
    expect(fault).toEqual({ kind: "too-many-corners", corners: 501 });
    if (fault === null) throw new Error("no fault");
    expect(floorPlanOutlineFaultWords(fault)).toBe("This outline has 501 corners. A room can have 500 at most.");
  });

  it("lets walls touch: a corner given twice, an alcove that meets a wall, a hall round a courtyard", () => {
    expect(floorPlanOutlineFault([...validRectangle, { x: 0, y: 10.5 }])).toBeNull();
    expect(floorPlanOutlineFault([
      { x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 5, y: 0 }, { x: 0, y: 10 },
    ])).toBeNull();
    // Out to the courtyard's edge, round it, and back along the same line.
    expect(floorPlanOutlineFault([
      { x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }, { x: 0, y: 20 }, { x: 0, y: 0 },
      { x: 5, y: 5 }, { x: 5, y: 15 }, { x: 15, y: 15 }, { x: 15, y: 5 }, { x: 5, y: 5 },
    ])).toBeNull();
  });
});
