import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook } from "@testing-library/react";
import { TRADES_HALL_ROOMS, type FloorPlanPoint } from "@omnitwin/types";
import type { Space } from "../../../api/spaces.js";

// ---------------------------------------------------------------------------
// The modelled Grand Hall is the recorded hall (the release lead's ruling A on
// #544): the model, its views, walk, captions and controls ask the walls' own
// test, isRecordedGrandHall, of the planner's space: its name, its stored
// outline and its venue read. A row named "Grand Hall" that is not the
// recorded hall is drawn and judged as stored, with no model.
// ---------------------------------------------------------------------------

// The venue read is answered here; the hook asks it only for a space that would be the hall while unread.
const venue = vi.hoisted(() => ({ tradesHall: true as boolean | null, asked: [] as (string | null)[] }));
vi.mock("../../../hooks/use-trades-hall-venue.js", () => ({
  useTradesHallVenue: (venueId: string | null) => {
    venue.asked.push(venueId);
    return venueId === null ? null : venue.tradesHall;
  },
}));

const { useModelledGrandHall } = await import("../hall-space.js");
const { isModelledGrandHall } = await import("../hall-identity.js");
const { isRecordedGrandHall } = await import("../../../data/room-geometries.js");
const { useEditorStore } = await import("../../../stores/editor-store.js");

const RECORDED = TRADES_HALL_ROOMS[0].floorPlanOutline;

/** A space named "Grand Hall" at Trades Hall, stored with this outline; the recorded row unless a case says otherwise. */
function hallSpace(floorPlanOutline: readonly FloorPlanPoint[] = RECORDED, overrides: Partial<Space> = {}): Space {
  return {
    id: "s-hall", venueId: "v-trades-hall", name: "Grand Hall", slug: "grand-hall",
    widthM: "21.14", lengthM: "10.59", heightM: "6.70",
    floorPlanOutline: floorPlanOutline.map((point) => ({ x: point.x, y: point.y })),
    ...overrides,
  };
}

/** The recorded row with one corner moved 1 cm: an admin's edit. */
const EDITED = RECORDED.map((point, i) => (i === 0 ? { x: point.x + 0.01, y: point.y } : point));
const SECOND_SPACE = hallSpace([{ x: 0, y: 0 }, { x: 12, y: 0 }, { x: 12, y: 8 }, { x: 0, y: 8 }], { id: "s-second-hall", slug: "grand-hall-annexe", widthM: "12.00", lengthM: "8.00" });
const OTHER_VENUES_HALL = hallSpace([{ x: 0, y: 0 }, { x: 21, y: 0 }, { x: 21, y: 10.5 }, { x: 0, y: 10.5 }], { id: "s-elsewhere-hall", venueId: "v-elsewhere", widthM: "21.00", lengthM: "10.50" });

function modelled(space: Space | null): boolean {
  useEditorStore.setState({ space });
  return renderHook(() => useModelledGrandHall()).result.current;
}

beforeEach(() => {
  venue.tradesHall = true;
  venue.asked = [];
});
afterEach(() => {
  cleanup();
  useEditorStore.setState({ space: null });
});

describe("isModelledGrandHall", () => {
  it("is the walls' own test of a space, and false with no space", () => {
    expect(isModelledGrandHall(null, true)).toBe(false);
    expect(isModelledGrandHall(undefined, null)).toBe(false);
    for (const space of [hallSpace(), hallSpace(EDITED), SECOND_SPACE, OTHER_VENUES_HALL, hallSpace(RECORDED, { name: "Saloon" })]) {
      for (const read of [true, null, false]) expect(isModelledGrandHall(space, read)).toBe(isRecordedGrandHall(space, read));
    }
  });

  it.each([true, null])("models the recorded row while the venue read is %s", (read) => {
    expect(isModelledGrandHall(hallSpace(), read)).toBe(true);
  });

  it.each([
    ["an edited row, one corner moved 1 cm", hallSpace(EDITED), true],
    ["a second Trades Hall space named Grand Hall, with its own outline", SECOND_SPACE, true],
    ["another venue's hall while its venue read is still out", OTHER_VENUES_HALL, null],
    ["the recorded row once the venue read says another venue", hallSpace(), false],
  ] as const)("models no hall for %s", (_what, space, read) => {
    expect(isModelledGrandHall(space, read)).toBe(false);
  });
});

describe("useModelledGrandHall reads the planner space's name, outline and venue", () => {
  it.each([true, null])("is true for the recorded row while the venue read is %s", (read) => {
    venue.tradesHall = read;
    expect(modelled(hallSpace())).toBe(true);
  });

  it("is false for the recorded row once the venue read says another venue", () => {
    venue.tradesHall = false;
    expect(modelled(hallSpace())).toBe(false);
  });

  it.each([
    ["an edited row, one corner moved 1 cm", hallSpace(EDITED), true],
    ["a second Trades Hall space named Grand Hall", SECOND_SPACE, true],
    ["another venue's hall while its venue read is still out", OTHER_VENUES_HALL, null],
  ] as const)("is false for %s: the outline decides, not the name", (_what, space, read) => {
    venue.tradesHall = read;
    expect(modelled(space)).toBe(false);
  });

  it("is false with no space", () => {
    expect(modelled(null)).toBe(false);
  });

  it("reads the venue only for a space that would be the hall while its venue is unread", () => {
    modelled(hallSpace());
    expect(venue.asked).toContain("v-trades-hall");
    venue.asked = [];
    modelled(OTHER_VENUES_HALL);
    modelled(SECOND_SPACE);
    expect(venue.asked.every((venueId) => venueId === null)).toBe(true);
  });
});
