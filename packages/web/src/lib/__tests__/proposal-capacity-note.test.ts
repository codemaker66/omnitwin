import { describe, expect, it } from "vitest";
import { findUnsupportedProposalClaim, LAYOUT_STYLES, TRADES_HALL_ROOM_CAPACITIES, TRADES_HALL_ROOM_FLOORS, type FloorPlanPoint } from "@omnitwin/types";
import {
  buildProposalCapacityGuidance,
  CAPACITY_GUIDANCE_DISCLOSURE,
  CAPACITY_STYLE_LABELS,
  roomFloorAreaM2,
} from "../proposal-capacity-note.js";
import { publishedCapacityFor, publishedCapacityNote, publishedFormatForStyle } from "../planner-truth.js";

// Grand Hall bounding box: 21m × 10m = 210 m².
const GRAND_HALL_AREA = 210;

describe("buildProposalCapacityGuidance", () => {
  it("computes planning-grade comfortable capacity from floor area", () => {
    const intel = buildProposalCapacityGuidance(GRAND_HALL_AREA, 120, "dinner-rounds");
    expect(intel.comfortableCapacity).toBe(140); // 210 / 1.5 m² per guest
    expect(intel.tightCapacity).toBe(190); // floor(210 / 1.1)
    expect(intel.plannedSeats).toBe(120);
    expect(intel.band).toBe("comfortable"); // 1.75 m²/guest ≥ 1.5
  });

  it("handles zero area and zero guests without claiming anything", () => {
    const empty = buildProposalCapacityGuidance(0, 0, "theatre");
    expect(empty.comfortableCapacity).toBe(0);
    expect(empty.band).toBe("open");
  });
});

function centredRectangle(widthM: number, lengthM: number): FloorPlanPoint[] {
  return [
    { x: -widthM / 2, y: -lengthM / 2 }, { x: widthM / 2, y: -lengthM / 2 },
    { x: widthM / 2, y: lengthM / 2 }, { x: -widthM / 2, y: lengthM / 2 },
  ];
}

// T-773: the staff estimate's area is the stored outline's, not its bounding box's.
describe("roomFloorAreaM2", () => {
  it("gives a rectangular room the same estimate as width times length, at every count and style", () => {
    // The Grand Hall and the galleries as their rows store them.
    for (const [widthM, lengthM] of [[21.14, 10.59], [8, 4], [12, 7], [13.4, 11.2], [9.7, 5.6]] as const) {
      const room = { widthM: widthM.toFixed(2), lengthM: lengthM.toFixed(2), floorPlanOutline: centredRectangle(widthM, lengthM) };
      expect(roomFloorAreaM2(room)).toBeCloseTo(widthM * lengthM, 9);
      for (const style of LAYOUT_STYLES) {
        for (let guests = 0; guests <= 300; guests += 1) {
          expect(buildProposalCapacityGuidance(roomFloorAreaM2(room), guests, style)).toEqual(buildProposalCapacityGuidance(widthM * lengthM, guests, style));
        }
      }
    }
  });

  it("measures a shaped room's floor, not the box around it", () => {
    const row = (slug: keyof typeof TRADES_HALL_ROOM_FLOORS, widthM: string, lengthM: string) =>
      ({ widthM, lengthM, floorPlanOutline: TRADES_HALL_ROOM_FLOORS[slug].outline });
    expect(roomFloorAreaM2(row("reception-room", "9.60", "12.00")).toFixed(2)).toBe("103.70");
    expect(roomFloorAreaM2(row("robert-adam-room", "11.40", "12.70")).toFixed(2)).toBe("109.61");
    expect(roomFloorAreaM2(row("saloon", "13.10", "6.90")).toFixed(2)).toBe("86.43");
  });

  it("falls back to width times length for a row without a usable outline", () => {
    expect(roomFloorAreaM2({ widthM: "10.00", lengthM: "5.00", floorPlanOutline: [] })).toBe(50);
    expect(roomFloorAreaM2({ widthM: "10.00", lengthM: "5.00", floorPlanOutline: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }] })).toBe(50);
  });
});

// The proposal composer puts publishedCapacityNote (planner-truth.ts) into the
// client's capacity note, never the estimate above: the note must pass the
// proposal claim guard and fit the 500-character payload field everywhere.
describe("the capacity note the composer puts in the proposal", () => {
  const rooms = [...Object.keys(TRADES_HALL_ROOM_CAPACITIES), "a-room-nobody-published"];

  it("passes the proposal claim guard for every room, layout style and guest count", () => {
    for (const slug of rooms) {
      for (const tradesHall of [true, false]) {
        for (const style of LAYOUT_STYLES) {
          for (const guests of [null, 120, 9999]) {
            const note = publishedCapacityNote({
              published: publishedCapacityFor({ slug, tradesHall }),
              format: publishedFormatForStyle(style),
              roomName: "Robert Adam Room",
              guests,
            });
            expect(findUnsupportedProposalClaim(note)).toBeNull();
          }
        }
      }
    }
  });

  it("stays inside the 500-character payload limit with long room names", () => {
    const note = publishedCapacityNote({
      published: publishedCapacityFor({ slug: "grand-hall", tradesHall: true }),
      format: null,
      roomName: "The Right Honourable Lady Convenor's Reception Room and North Gallery",
      guests: 9999,
    });
    expect(note.length).toBeLessThanOrEqual(500);
  });
});

describe("CAPACITY_STYLE_LABELS", () => {
  it("labels every layout style", () => {
    for (const style of LAYOUT_STYLES) {
      expect(CAPACITY_STYLE_LABELS[style].length).toBeGreaterThan(0);
    }
  });
});

describe("CAPACITY_GUIDANCE_DISCLOSURE", () => {
  it("the disclosure carries no certainty claim and names the planning-estimate posture", () => {
    expect(findUnsupportedProposalClaim(CAPACITY_GUIDANCE_DISCLOSURE)).toBeNull();
    expect(CAPACITY_GUIDANCE_DISCLOSURE).toContain("Planning estimate");
    expect(CAPACITY_GUIDANCE_DISCLOSURE).toContain("human review required");
    expect(CAPACITY_GUIDANCE_DISCLOSURE).toContain("final capacity confirmed by the venue team");
  });
});
