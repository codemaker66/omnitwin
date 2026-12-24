import { describe, expect, it } from "vitest";
import type { FloorPlanPoint } from "@omnitwin/types";
import type { Database } from "../db/client.js";
import { placedObjects, spaces } from "../db/schema.js";
import { placementOutOfBoundsBody, refusedPlacements } from "../lib/placement-validation.js";

// ---------------------------------------------------------------------------
// The question both saves of a layout ask, `refusedPlacements`: which of these
// pieces stand off the room's floor? Asked here of a stand-in for the database.
//
// The stand-in ignores every condition, so nothing here shows which room or
// which layout is read. placement-floor-postgres.test.ts proves that on
// PostgreSQL. The wall's millimetre, the half millimetre that is no move and
// the L-shaped room are in placement-validation.test.ts.
// ---------------------------------------------------------------------------

/** What the database answers with, under the names the reads select. */
interface HeldRows {
  readonly rooms: readonly { readonly outline: readonly FloorPlanPoint[] }[];
  /** Positions are text, as numeric(8,3) columns come back. */
  readonly pieces: readonly { readonly id: string; readonly positionX: string; readonly positionZ: string }[];
}

function databaseHolding({ rooms, pieces }: HeldRows): Database {
  return {
    select: () => ({
      from: (table: unknown) => ({
        where: () => {
          if (table === spaces) {
            return Object.assign(Promise.resolve(rooms), { limit: (count: number) => Promise.resolve(rooms.slice(0, count)) });
          }
          if (table === placedObjects) return Promise.resolve(pieces);
          throw new Error("The stand-in holds rows for spaces and placed objects only.");
        },
      }),
    }),
  } as never as Database;
}

const ROOM = "room";
const LAYOUT = "layout";

/** The room's floor: a square from (0, 0) to (10, 10). */
const SQUARE_FLOOR: readonly FloorPlanPoint[] = [
  { x: 0, y: 0 },
  { x: 10, y: 0 },
  { x: 10, y: 10 },
  { x: 0, y: 10 },
];

describe("refusedPlacements: a room with no floor on record", () => {
  const db = databaseHolding({ rooms: [], pieces: [] });

  // Both saves answer null with a 500 and write nothing. An empty list would
  // save the piece unjudged; a list naming it would say it stands off the
  // floor, which nobody knows.
  it("says that the room has no floor on record, rather than letting the pieces through or refusing them", async () => {
    expect(await refusedPlacements(db, ROOM, LAYOUT, [{ positionX: 5, positionZ: 5 }])).toBeNull();
  });

  it("lets a layout be emptied whatever is known about its room", async () => {
    expect(await refusedPlacements(db, ROOM, LAYOUT, [])).toEqual([]);
  });
});

describe("refusedPlacements: a save over pieces the layout already holds", () => {
  it("judges the new and the moved pieces of a save, and leaves alone one that stays where it stood", async () => {
    const db = databaseHolding({
      rooms: [{ outline: SQUARE_FLOOR }],
      pieces: [
        // Off the floor since the room was redrawn.
        { id: "standing", positionX: "15.000", positionZ: "5.000" },
        { id: "neighbour", positionX: "5.000", positionZ: "5.000" },
      ],
    });
    const save = [
      { id: "standing", positionX: 15, positionZ: 5, rotationY: 1.2 }, // turned where it stands
      { id: "neighbour", positionX: 12, positionZ: 5 }, // moved off the floor
      { positionX: 5, positionZ: 6 }, // new, on the floor
      { positionX: 11, positionZ: 5 }, // new, off the floor
    ];

    expect(await refusedPlacements(db, ROOM, LAYOUT, save)).toEqual([
      { index: 1, positionX: 12, positionZ: 5 },
      { index: 3, positionX: 11, positionZ: 5 },
    ]);
  });
});

describe("placementOutOfBoundsBody: what the person's screen is told", () => {
  it("tells the screen which pieces were refused, in the words and the code it knows", () => {
    const refused = [
      { index: 1, positionX: 12, positionZ: 5 },
      { index: 3, positionX: 11, positionZ: 5 },
    ];

    // The code is written out, not imported: the pages that read it hold the
    // same literal, so a change to the constant alone would leave them behind.
    expect(placementOutOfBoundsBody(refused)).toEqual({
      error: "One or more placements fall outside the space's floor plan.",
      code: "PLACEMENT_OUT_OF_BOUNDS",
      details: {
        invalid: [
          { index: 1, positionX: 12, positionZ: 5 },
          { index: 3, positionX: 11, positionZ: 5 },
        ],
      },
    });
  });
});
