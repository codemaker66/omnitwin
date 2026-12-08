import {
  TRADES_HALL_GRAND_HALL_DIMENSIONS,
  TRADES_HALL_RECEPTION_ROOM_DIMENSIONS,
  TRADES_HALL_ROBERT_ADAM_ROOM_DIMENSIONS,
  TRADES_HALL_SALOON_DIMENSIONS,
  type FloorPlanPoint,
} from "./space.js";

// ---------------------------------------------------------------------------
// Trades Hall's shaped rooms: the one source text of each room's floor.
//
// The Saloon, the Reception Room and the Robert Adam Room are not the
// rectangles their sizes suggest: the Saloon has four alcoves, the Reception
// Room steps in to a narrower lower section, and the Robert Adam Room has a
// lower section half its width with a curved wall and two door recesses. Each
// record here is the floor the planner draws for the room, and everything that
// needs the shape takes it from here:
//
//   - the named entries the planner keeps for each room's presentation
//     (packages/web data/room-geometries), and the pier runs it applies while
//     a room's stored outline is this record's (packages/web lib/room-floor
//     pierRunsFor);
//   - TRADES_HALL_ROOMS (below) and the API's seed (db/seed.ts);
//   - the guarded migration that writes the floor into each room's stored row
//     (spaces.floor_plan_outline), whose literals a test pins to these records.
//
// At runtime the stored row is the room: the API judges a placed piece against
// it (placement-containment.ts), the planner draws it, and every sheet, plan
// and snapshot draws it.
// These records are the text that row was written from, so a later change of
// shape (the surveyed outlines of T-662) is decided here, in one place, and
// reaches the row through another guarded migration that names the outline it
// replaces in `supersedes`.
//
// Coordinates are metres, room-centred as the planner places pieces: `x` is the
// planner's x and `y` is its z (a placed piece's positionZ). The Robert Adam
// Room's origin is the middle of its upper section, so its floor runs from
// y = -3.7 to y = +9.0 and is not centred on the origin.
// ---------------------------------------------------------------------------

/**
 * Trades Hall's venue slug in the database (`venues.slug`). Rows are keyed by
 * this and a space slug, never by a name or an id.
 *
 * Not to be confused with TRADES_HALL_VENUE_SLUG in trades-hall-runtime-rooms
 * ("trades-hall"), which names the venue's assets and twin, not its rows. This
 * is the API's TRADES_HALL_VENUE_SLUG (lib/venue-site.ts) and
 * TRADES_HALL_ENQUIRY_VENUE_SLUG (enquiry.ts); tests pin all three together.
 */
export const TRADES_HALL_DATABASE_VENUE_SLUG = "trades-hall-glasgow";

export type TradesHallShapedRoomSlug = "saloon" | "reception-room" | "robert-adam-room";

/** A shape a room's stored row held before this record's outline, which a migration may rewrite from. */
export interface SupersededFloor {
  /** Where the shape came from: the centred rectangle the API's seed wrote
   *  from the room's published size, or a hand-drawn floor a later outline
   *  (T-662's survey) replaces. */
  readonly source: "seed-rectangle" | "hand-drawn";
  readonly outline: readonly FloorPlanPoint[];
}

export interface TradesHallRoomFloor {
  /** The room's space slug (`spaces.slug`), unique within its venue and never changed. */
  readonly slug: TradesHallShapedRoomSlug;
  /** The room's name as the planner's drawn geometry is keyed (packages/web data/room-geometries). */
  readonly name: "Saloon" | "Reception Room" | "Robert Adam Room";
  /**
   * The floor, {x, y} metres with y the planner's z, in the drawn polygon's
   * vertex order: pier-run indices depend on it.
   */
  readonly outline: readonly FloorPlanPoint[];
  /**
   * The outline's turning direction with y pointing up (a positive shoelace
   * sum is anticlockwise). With the planner's +z pointing down the page, an
   * anticlockwise outline here is drawn clockwise.
   */
  readonly winding: "anticlockwise" | "clockwise";
  /** What only the planner reads. The API never reads it. */
  readonly planner: {
    /**
     * The runs of wall that count as piers along their whole length (Blake's
     * decision of 28 November 2026 for the Reception Room's step walls): run i
     * joins outline corner i to corner i + 1.
     */
    readonly pierRuns: readonly number[];
  };
  readonly source: "hand-drawn";
  /** Where the outline came from, and what it is not. */
  readonly provenance: string;
  /** The stored shapes a guarded migration may replace with `outline`. */
  readonly supersedes: readonly [SupersededFloor, ...SupersededFloor[]];
}

/** The centred rectangle the API's seed writes for a room of this size: corners from (-w/2, -l/2), anticlockwise. */
function centredRectangle(widthM: number, lengthM: number): readonly FloorPlanPoint[] {
  const hw = widthM / 2;
  const hl = lengthM / 2;
  return [{ x: -hw, y: -hl }, { x: hw, y: -hl }, { x: hw, y: hl }, { x: -hw, y: hl }];
}

const HAND_DRAWN =
  "Hand-drawn for the planner from the venue's floor plan drawings; not surveyed. The surveyed outlines (T-662) differ, the Robert Adam Room's most.";

/**
 * The Saloon: 11.9 m by 6.9 m between its walls, with two alcoves 0.6 m deep
 * and 1.8 m wide in each end wall (the 6.9 m walls at x = ±5.95), 1.5 m from
 * the corners. Bounds 13.1 m by 6.9 m, centred.
 */
const SALOON: TradesHallRoomFloor = {
  slug: "saloon",
  name: "Saloon",
  outline: [
    { x: -5.95, y: -3.45 },
    { x: 5.95, y: -3.45 },
    { x: 5.95, y: -1.95 },
    { x: 6.55, y: -1.95 },
    { x: 6.55, y: -0.15 },
    { x: 5.95, y: -0.15 },
    { x: 5.95, y: 0.15 },
    { x: 6.55, y: 0.15 },
    { x: 6.55, y: 1.95 },
    { x: 5.95, y: 1.95 },
    { x: 5.95, y: 3.45 },
    { x: -5.95, y: 3.45 },
    { x: -5.95, y: 1.95 },
    { x: -6.55, y: 1.95 },
    { x: -6.55, y: 0.15 },
    { x: -5.95, y: 0.15 },
    { x: -5.95, y: -0.15 },
    { x: -6.55, y: -0.15 },
    { x: -6.55, y: -1.95 },
    { x: -5.95, y: -1.95 },
  ],
  winding: "anticlockwise",
  planner: { pierRuns: [] },
  source: "hand-drawn",
  provenance: HAND_DRAWN,
  supersedes: [{ source: "seed-rectangle", outline: centredRectangle(TRADES_HALL_SALOON_DIMENSIONS.width, TRADES_HALL_SALOON_DIMENSIONS.length) }],
};

/**
 * The Reception Room: an upper section 9.6 m wide and 7 m deep, stepping in by
 * 1.15 m each side to a lower section 7.3 m wide and 5 m deep. Traced from the
 * venue's floor plan drawing. Bounds 9.6 m by 12 m, centred.
 */
const RECEPTION_ROOM: TradesHallRoomFloor = {
  slug: "reception-room",
  name: "Reception Room",
  outline: [
    { x: -4.8, y: -6 },
    { x: 4.8, y: -6 },
    { x: 4.8, y: 1 },
    { x: 3.65, y: 1 },
    { x: 3.65, y: 6 },
    { x: -3.65, y: 6 },
    { x: -3.65, y: 1 },
    { x: -4.8, y: 1 },
  ],
  winding: "anticlockwise",
  // The two runs that meet at each step corner (corners 3 and 6): the step's own short run and the lower section's
  // side wall.
  planner: { pierRuns: [2, 3, 5, 6] },
  source: "hand-drawn",
  provenance: HAND_DRAWN,
  supersedes: [{ source: "seed-rectangle", outline: centredRectangle(TRADES_HALL_RECEPTION_ROOM_DIMENSIONS.width, TRADES_HALL_RECEPTION_ROOM_DIMENSIONS.length) }],
};

/**
 * The Robert Adam Room: an upper section 11.4 m wide and 7.4 m deep, its
 * middle the origin, and a lower section 5.6 m wide and 5 m deep flush with
 * its west wall (x = -5.7 to -0.1). The lower section's south wall has two
 * door recesses 0.3 m deep; its west wall bows inward by up to 1.2 m. Bounds
 * 11.4 m by 12.7 m, from y = -3.7 to y = +9.0: not centred.
 */
const ROBERT_ADAM_ROOM: TradesHallRoomFloor = {
  slug: "robert-adam-room",
  name: "Robert Adam Room",
  outline: [
    { x: -5.7, y: -3.7 },
    { x: 5.7, y: -3.7 },
    { x: 5.7, y: 3.7 },
    { x: -0.1, y: 3.7 },
    { x: -0.1, y: 8.7 },
    { x: -1.6, y: 8.7 },
    { x: -1.6, y: 9 },
    { x: -2.4, y: 9 },
    { x: -2.4, y: 8.7 },
    { x: -3.3, y: 8.7 },
    { x: -3.3, y: 9 },
    { x: -4.1, y: 9 },
    { x: -4.1, y: 8.7 },
    { x: -5.7, y: 8.7 },
    { x: -5.7, y: 8.2 },
    { x: -4.9, y: 7.5 },
    { x: -4.6, y: 6.7 },
    { x: -4.5, y: 6.2 },
    { x: -4.6, y: 5.7 },
    { x: -4.9, y: 4.9 },
    { x: -5.7, y: 4.2 },
    { x: -5.7, y: 3.7 },
  ],
  winding: "anticlockwise",
  planner: { pierRuns: [] },
  source: "hand-drawn",
  provenance: HAND_DRAWN,
  supersedes: [{ source: "seed-rectangle", outline: centredRectangle(TRADES_HALL_ROBERT_ADAM_ROOM_DIMENSIONS.width, TRADES_HALL_ROBERT_ADAM_ROOM_DIMENSIONS.length) }],
};

/** Every shaped room's floor, by slug. */
export const TRADES_HALL_ROOM_FLOORS: Readonly<Record<TradesHallShapedRoomSlug, TradesHallRoomFloor>> = {
  saloon: SALOON,
  "reception-room": RECEPTION_ROOM,
  "robert-adam-room": ROBERT_ADAM_ROOM,
};

/** The shaped rooms' slugs, in a fixed order. */
export const TRADES_HALL_SHAPED_ROOM_SLUGS: readonly TradesHallShapedRoomSlug[] = ["saloon", "reception-room", "robert-adam-room"];

/** Whether a space slug is one of the shaped rooms recorded here. */
export function isTradesHallShapedRoomSlug(slug: string): slug is TradesHallShapedRoomSlug {
  return Object.prototype.hasOwnProperty.call(TRADES_HALL_ROOM_FLOORS, slug);
}

/** Trades Hall's four photographed rooms. `dimensions` is each room's
 *  published size (the Grand Hall's measured), for surfaces that state a size.
 *  `floorPlanOutline` is the room's floor as its stored row holds it: the Grand
 *  Hall's scanned interior, the centred rectangle of its size, and each shaped
 *  room's floor record above. A shaped room's floor is not the rectangle of its
 *  published size, and the Robert Adam Room's is not centred on the origin: it
 *  runs from y = -3.7 to y = +9.0. `description` keeps each room's published
 *  wording, sizes included; it is not a measure of the floor. */
export const TRADES_HALL_ROOMS = [
  { name: "Grand Hall", slug: "grand-hall", description: "The flagship hall, 21.14m x 10.59m and about 6.7m to the coffered ceiling, with the dome rising above part of the hall.", dimensions: TRADES_HALL_GRAND_HALL_DIMENSIONS, sortOrder: 0, floorPlanOutline: centredRectangle(TRADES_HALL_GRAND_HALL_DIMENSIONS.width, TRADES_HALL_GRAND_HALL_DIMENSIONS.length) },
  { name: "Robert Adam Room", slug: "robert-adam-room", description: "Elegant intimate room, 9.7m x 5.6m.", dimensions: TRADES_HALL_ROBERT_ADAM_ROOM_DIMENSIONS, sortOrder: 1, floorPlanOutline: ROBERT_ADAM_ROOM.outline },
  { name: "Reception Room", slug: "reception-room", description: "Versatile event space, 13.4m x 11.2m.", dimensions: TRADES_HALL_RECEPTION_ROOM_DIMENSIONS, sortOrder: 2, floorPlanOutline: RECEPTION_ROOM.outline },
  { name: "Saloon", slug: "saloon", description: "Grand entertaining room, 12m x 7m.", dimensions: TRADES_HALL_SALOON_DIMENSIONS, sortOrder: 3, floorPlanOutline: SALOON.outline },
] as const;
