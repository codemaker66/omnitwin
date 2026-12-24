import { describe, expect, it } from "vitest";
import type { FloorPlanPoint } from "@omnitwin/types";
import type { Database } from "../db/client.js";
import { placedObjects, spaces } from "../db/schema.js";
import { refusedPlacements } from "../lib/placement-validation.js";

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
