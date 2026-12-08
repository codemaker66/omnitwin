import { afterEach, describe, expect, it } from "vitest";
import {
  TRADES_HALL_ROOMS,
  TRADES_HALL_ROOM_FLOORS,
  placementsOutsideFloor,
  type FloorPlanPoint,
  type TradesHallShapedRoomSlug,
} from "@omnitwin/types";
import { toRealWorld } from "../../constants/scale.js";
import { roomGeometries } from "../../data/room-geometries.js";
import { planBanquetFill } from "../auto-fill.js";
import { getCatalogueItemBySlug, type CatalogueItem } from "../catalogue.js";
import { DEFAULT_PLANNER_ROUND_TABLE_SLUG, PLANNER_CHAIR_BY_EVENT, PLANNER_CHAIR_SLUGS } from "../furniture-defaults.js";
import { floorOfOutline, pierRunsFor, roomFloorOf, type RoomFloor } from "../room-floor.js";
import { banquetSeatsPerTable, createTableGroup } from "../table-group.js";
import { usePlannerEventStore } from "../../stores/planner-event-store.js";

// ---------------------------------------------------------------------------
// T-760 and T-773. A layout saves only if every new or moved piece's centre
// stands on the floor the API stores for its room: the API's save check
// (packages/api lib/placement-validation) applies placementsOutsideFloor from
// @omnitwin/types to each piece. T-773's data release writes each shaped
// room's floor into its stored row from its record in @omnitwin/types
// (trades-hall-room-floors), the record the planner draws the room from. So
// Lay out in a shaped room must save at every guest count: every piece of every
// group, judged as new, by the function the routes call, against the outline
// the migration writes and the planner reads.
//
// The negative control holds the same fills against each record's superseded
// seed rectangle, which the rows stored before T-773: the Robert Adam Room's
// fills from 21 guests with the default chair and from 31 with the Chiavari
// were refused there (the design's measurement), so the sweep above cannot pass
// for want of pieces.
// ---------------------------------------------------------------------------

const SHAPED_ROOMS: readonly TradesHallShapedRoomSlug[] = ["saloon", "reception-room", "robert-adam-room"];

/** Counts each chair's fills were refused at against the seed rectangle, from the first to the room's maximum. */
const REFUSED_BY_SEED_RECTANGLE: Readonly<Record<string, Readonly<Record<TradesHallShapedRoomSlug, number | null>>>> = {
  "burgess-turini-18-3": { saloon: null, "reception-room": null, "robert-adam-room": 21 },
  "chiavari-chair": { saloon: null, "reception-room": null, "robert-adam-room": 31 },
};

/** The event that sets each chair: none for the unasked chair. */
function eventFor(chair: string): keyof typeof PLANNER_CHAIR_BY_EVENT | null {
  if (chair === "burgess-turini-18-3") return null;
  const kinds = Object.keys(PLANNER_CHAIR_BY_EVENT) as (keyof typeof PLANNER_CHAIR_BY_EVENT)[];
  const kind = kinds.find((candidate) => PLANNER_CHAIR_BY_EVENT[candidate] === chair);
  if (kind === undefined) throw new Error(`no event sets ${chair}`);
  return kind;
}

function piece(slug: string): CatalogueItem {
  const found = getCatalogueItemBySlug(slug);
  if (found === undefined) throw new Error(`no catalogue item ${slug}`);
  return found;
}

interface Filled {
  readonly most: number;
  /** Every piece of every group of the fill for `guests`, as the save sends them. */
  readonly pieces: (guests: number) => readonly { readonly positionX: number; readonly positionZ: number }[];
}

/** Lay out's banquet fill on `floor`, as the planner asks it. */
function filled(chair: string, floor: RoomFloor): Filled {
  usePlannerEventStore.setState({ eventKind: eventFor(chair) });
  const table = piece(DEFAULT_PLANNER_ROUND_TABLE_SLUG);
  const seats = banquetSeatsPerTable(table);
  const fill = (guests: number): ReturnType<typeof planBanquetFill> => planBanquetFill(table, guests, seats, toRealWorld(floor.maxX - floor.minX), toRealWorld(floor.maxZ - floor.minZ), { floor });
  return {
    // The room's maximum: a fill of the room (0 guests).
    most: fill(0)?.chairs ?? 0,
    pieces: (guests) => {
      const plan = fill(guests);
      return (plan?.tables ?? [])
        .flatMap((t) => createTableGroup(table.id, t.xM, t.zM, t.rotationY, plan?.seatsPerTable ?? seats))
        .map((p) => ({ positionX: p.x, positionZ: p.z }));
    },
  };
}

/** The guest counts from 1 to the room's maximum whose fill has a piece off `outline`. */
function refusedCounts(fills: Filled, outline: readonly FloorPlanPoint[]): number[] {
  const refused: number[] = [];
  for (let guests = 1; guests <= fills.most; guests += 1) {
    if (placementsOutsideFloor(fills.pieces(guests), outline).length > 0) refused.push(guests);
  }
  return refused;
}

function drawnFloor(slug: TradesHallShapedRoomSlug): RoomFloor {
  const geometry = roomGeometries[TRADES_HALL_ROOM_FLOORS[slug].name];
  const floor = geometry === undefined ? undefined : roomFloorOf(geometry.wallPolygon, pierRunsFor(slug, geometry.wallPolygon, true));
  if (floor === undefined) throw new Error(`${slug} has no drawn floor`);
  return floor;
}

afterEach(() => {
  usePlannerEventStore.setState({ eventKind: null });
});

describe("a banquet Lay out in a shaped room, saved against the floor its stored row holds", () => {
  it("holds a negative control for every chair the planner sets", () => {
    expect(Object.keys(REFUSED_BY_SEED_RECTANGLE).sort()).toEqual([...PLANNER_CHAIR_SLUGS].sort());
  });

  it("draws each shaped room from the record the migration writes and TRADES_HALL_ROOMS gives", () => {
    for (const slug of SHAPED_ROOMS) {
      const record = TRADES_HALL_ROOM_FLOORS[slug];
      expect(roomGeometries[record.name]?.wallPolygon.map(([x, z]) => ({ x, y: z }))).toEqual(record.outline);
      expect(TRADES_HALL_ROOMS.find((room) => room.slug === slug)?.floorPlanOutline).toBe(record.outline);
    }
  });

  for (const chair of PLANNER_CHAIR_SLUGS) {
    for (const slug of SHAPED_ROOMS) {
      it(`${slug}, ${chair}: every guest count saves, and the seed rectangle refused only the counts measured`, () => {
        const record = TRADES_HALL_ROOM_FLOORS[slug];
        const fills = filled(chair, drawnFloor(slug));
        expect(fills.most, slug).toBeGreaterThan(0);
        expect(refusedCounts(fills, record.outline), `${slug}, ${chair}: counts refused by the stored floor`).toEqual([]);
        const from = REFUSED_BY_SEED_RECTANGLE[chair]?.[slug] ?? null;
        const expected = from === null ? [] : Array.from({ length: fills.most - from + 1 }, (_, i) => from + i);
        expect(refusedCounts(fills, record.supersedes[0].outline), `${slug}, ${chair}: counts the seed rectangle refused`).toEqual(expected);
      }, 120_000);
    }

    // A measured outline is square only to a centimetre: the Robert Adam Room with its north wall's east corner 1 cm
    // out still starts its partial fills in the upper section, and every count saves against that outline.
    it(`Robert Adam Room measured 1 cm out of square, ${chair}: every guest count saves against its own outline`, () => {
      const drawn = roomGeometries["Robert Adam Room"]?.wallPolygon ?? [];
      const perturbed = drawn.map(([x, z], i) => (i === 1 ? [x, z + 0.01] as const : [x, z] as const));
      const floor = floorOfOutline(perturbed);
      if (floor === undefined) throw new Error("no floor");
      const fills = filled(chair, floor);
      expect(fills.most).toBeGreaterThan(0);
      expect(refusedCounts(fills, perturbed.map(([x, z]) => ({ x, y: z }))), `${chair}: counts refused here`).toEqual([]);
    }, 120_000);
  }
});
