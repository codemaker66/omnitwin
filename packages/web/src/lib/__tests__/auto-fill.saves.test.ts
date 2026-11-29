import { afterEach, describe, expect, it } from "vitest";
import { TRADES_HALL_ROOMS, pointInPolygon } from "@omnitwin/types";
import { toRealWorld } from "../../constants/scale.js";
import { roomGeometries } from "../../data/room-geometries.js";
import { planBanquetFill } from "../auto-fill.js";
import { getCatalogueItemBySlug, type CatalogueItem } from "../catalogue.js";
import { DEFAULT_PLANNER_ROUND_TABLE_SLUG, PLANNER_CHAIR_BY_EVENT, PLANNER_CHAIR_SLUGS } from "../furniture-defaults.js";
import { floorOfOutline, roomFloorOf } from "../room-floor.js";
import { banquetSeatsPerTable, createTableGroup } from "../table-group.js";
import { usePlannerEventStore } from "../../stores/planner-event-store.js";

// ---------------------------------------------------------------------------
// T-760. A layout saves only if every piece's centre lies inside the outline
// the API stores for its room: the API's save check (validatePlacementsInPolygon,
// packages/api lib/placement-validation) applies pointInPolygon from
// @omnitwin/types to each piece, and the seed (packages/api db/seed.ts
// rectOutline) stores each room as the rectangle centred on the origin that
// TRADES_HALL_ROOMS gives, with the same sizes. Until the API judges a shaped
// room by its drawn floor (T-773), Lay out in a shaped room must not stop
// saving any guest count that master's Lay out saves.
//
// MASTER_SAVES was measured on master c9026205 (28 November 2026): master's
// planBanquetFill, which lays a shaped room on the bounds of its drawn walls,
// centred, run for every guest count from 1 to 100 with each chair the planner
// sets, every piece of every group judged as here. Counts not listed were
// refused there; above each room's maximum a fill lays the maximum.
// ---------------------------------------------------------------------------

type ShapedRoom = "Saloon" | "Reception Room" | "Robert Adam Room";
const SHAPED_ROOMS: readonly ShapedRoom[] = ["Saloon", "Reception Room", "Robert Adam Room"];

type GuestRanges = readonly (readonly [number, number])[];
const MASTER_SAVES: Readonly<Record<string, Readonly<Record<ShapedRoom, GuestRanges>>>> = {
  "burgess-turini-18-3": { Saloon: [[1, 100]], "Reception Room": [[1, 100]], "Robert Adam Room": [[1, 20]] },
  "chiavari-chair": { Saloon: [[1, 100]], "Reception Room": [[1, 100]], "Robert Adam Room": [[1, 30]] },
};

function masterSaves(chair: string, room: ShapedRoom, guests: number): boolean {
  return (MASTER_SAVES[chair]?.[room] ?? []).some(([from, to]) => guests >= from && guests <= to);
}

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

afterEach(() => {
  usePlannerEventStore.setState({ eventKind: null });
});

describe("a banquet Lay out in a shaped room, saved against the API's stored outline", () => {
  it("holds master's figures for every chair the planner sets", () => {
    expect(Object.keys(MASTER_SAVES).sort()).toEqual([...PLANNER_CHAIR_SLUGS].sort());
  });

  for (const chair of PLANNER_CHAIR_SLUGS) {
    for (const room of SHAPED_ROOMS) {
      it(`${room}, ${chair}: every guest count master's Lay out saves still saves`, () => {
        usePlannerEventStore.setState({ eventKind: eventFor(chair) });
        const table = piece(DEFAULT_PLANNER_ROUND_TABLE_SLUG);
        const seats = banquetSeatsPerTable(table);
        const geometry = roomGeometries[room];
        const floor = geometry === undefined ? undefined : roomFloorOf(geometry.wallPolygon);
        const stored = TRADES_HALL_ROOMS.find((candidate) => candidate.name === room)?.floorPlanOutline;
        if (floor === undefined || stored === undefined) throw new Error(`${room} has no drawn floor or no stored outline`);
        const fill = (guests: number): ReturnType<typeof planBanquetFill> => planBanquetFill(table, guests, seats, toRealWorld(floor.maxX - floor.minX), toRealWorld(floor.maxZ - floor.minZ), { floor });
        // The room's maximum: a fill of the room (0 guests).
        const most = fill(0)?.chairs ?? 0;
        expect(most, room).toBeGreaterThan(0);
        const lost: string[] = [];
        for (let guests = 1; guests <= most; guests += 1) {
          if (!masterSaves(chair, room, guests)) continue;
          const plan = fill(guests);
          const pieces = (plan?.tables ?? []).flatMap((t) => createTableGroup(table.id, t.xM, t.zM, t.rotationY, plan?.seatsPerTable ?? seats));
          const refused = pieces.filter((p) => !pointInPolygon({ x: p.x, y: p.z }, stored));
          const first = refused[0];
          if (first !== undefined) lost.push(`${String(guests)} guests: ${String(refused.length)} of ${String(pieces.length)} pieces refused, the first at (${first.x.toFixed(3)}, ${first.z.toFixed(3)})`);
        }
        expect(lost, `${room}, ${chair}: guest counts master saves that are refused here`).toEqual([]);
      }, 120_000);
    }

    // A measured outline is square only to a centimetre: the Robert Adam Room with its north wall's east corner 1 cm
    // out still starts its partial fills in the upper section, and saves every count master saves.
    it(`Robert Adam Room measured 1 cm out of square, ${chair}: every guest count master's Lay out saves still saves`, () => {
      usePlannerEventStore.setState({ eventKind: eventFor(chair) });
      const table = piece(DEFAULT_PLANNER_ROUND_TABLE_SLUG);
      const seats = banquetSeatsPerTable(table);
      const drawn = roomGeometries["Robert Adam Room"]?.wallPolygon ?? [];
      const floor = floorOfOutline(drawn.map(([x, z], i) => (i === 1 ? [x, z + 0.01] as const : [x, z] as const)));
      const stored = TRADES_HALL_ROOMS.find((candidate) => candidate.name === "Robert Adam Room")?.floorPlanOutline;
      if (floor === undefined || stored === undefined) throw new Error("no floor or no stored outline");
      const lost: number[] = [];
      for (let guests = 1; guests <= 60; guests += 1) {
        if (!masterSaves(chair, "Robert Adam Room", guests)) continue;
        const plan = planBanquetFill(table, guests, seats, toRealWorld(floor.maxX - floor.minX), toRealWorld(floor.maxZ - floor.minZ), { floor });
        const pieces = (plan?.tables ?? []).flatMap((t) => createTableGroup(table.id, t.xM, t.zM, t.rotationY, plan?.seatsPerTable ?? seats));
        if (pieces.some((p) => !pointInPolygon({ x: p.x, y: p.z }, stored))) lost.push(guests);
      }
      expect(lost, `${chair}: counts master saves that are refused here`).toEqual([]);
    }, 120_000);
  }
});
