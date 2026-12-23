import { describe, it, expect } from "vitest";
import { TRADES_HALL_ROOM_FLOORS, polygonBoundingBox, type FloorPlanPoint } from "@omnitwin/types";
import { classifyZoneV2, roomFrameOf, zoneSortKey, type RoomDimensions } from "../services/spatial-classifier-v2.js";

// ---------------------------------------------------------------------------
// Grand Hall test dimensions — 21m wide × 10m long, origin at centre.
// x ranges [-10.5, 10.5], z ranges [-5, 5].
// ---------------------------------------------------------------------------
const GRAND_HALL: RoomDimensions = { widthM: 21, lengthM: 10.5 };

describe("classifyZoneV2 — cardinal walls", () => {
  it("tags the top strip (low nz) as North wall", () => {
    expect(classifyZoneV2(0, -4.5, GRAND_HALL)).toBe("North wall");
    expect(classifyZoneV2(5, -4.8, GRAND_HALL)).toBe("North wall");
  });

  it("tags the bottom strip (high nz) as South wall", () => {
    expect(classifyZoneV2(0, 4.5, GRAND_HALL)).toBe("South wall");
  });

  it("tags the right strip (high nx) as East wall", () => {
    expect(classifyZoneV2(10, 0, GRAND_HALL)).toBe("East wall");
  });

  it("tags the left strip (low nx) NOT in the entrance slice as West wall", () => {
    // Low nx, upper half of the room (nz < 0.7 * 0.8 = 0.56 → NOT entrance)
    expect(classifyZoneV2(-10, -2, GRAND_HALL)).toBe("West wall");
  });
});

describe("classifyZoneV2 — entrance precedence", () => {
  it("places a low-nx + south-back point in Entrance, not West wall", () => {
    // Entrance condition: nx < 0.15 AND nz > 0.8 * 0.7 = 0.56
    // So nx=-9 (nx≈0.07), nz=3 (nz≈0.8) → Entrance
    expect(classifyZoneV2(-9, 3, GRAND_HALL)).toBe("Entrance");
  });

  it("picks West wall when low-nx but not in the entrance band", () => {
    expect(classifyZoneV2(-9, -1, GRAND_HALL)).toBe("West wall");
  });
});

describe("classifyZoneV2 — Centre vs Perimeter", () => {
  it("origin is Centre", () => {
    expect(classifyZoneV2(0, 0, GRAND_HALL)).toBe("Centre");
  });

  it("a point just inside the perimeter band is Perimeter", () => {
    // PERIMETER_X_INNER = 0.25 — so nx = 0.2 (x ≈ -6.3) is Perimeter
    expect(classifyZoneV2(-6.3, 0, GRAND_HALL)).toBe("Perimeter");
  });

  it("a point well inside the centre inner box is Centre", () => {
    expect(classifyZoneV2(0, 1, GRAND_HALL)).toBe("Centre");
  });
});

describe("classifyZoneV2 — boundary handling", () => {
  it("never throws for points at the exact wall", () => {
    expect(() => classifyZoneV2(10.5, 5.25, GRAND_HALL)).not.toThrow();
  });

  it("handles zero-sized room defensively (division, not NaN zones)", () => {
    // Degenerate input — the classifier shouldn't crash even if widthM=0.
    const result = classifyZoneV2(0, 0, { widthM: 0, lengthM: 10 });
    expect(typeof result).toBe("string");
  });
});

// T-773: a stored room's frame is its outline's bounds, which are not always centred on the origin.
describe("classifyZoneV2 — a room's frame from its stored row", () => {
  function centred(widthM: number, lengthM: number): FloorPlanPoint[] {
    return [{ x: -widthM / 2, y: -lengthM / 2 }, { x: widthM / 2, y: -lengthM / 2 }, { x: widthM / 2, y: lengthM / 2 }, { x: -widthM / 2, y: lengthM / 2 }];
  }
  function row(outline: readonly FloorPlanPoint[]) {
    const box = polygonBoundingBox(outline);
    return { widthM: box.widthM.toFixed(2), lengthM: box.lengthM.toFixed(2), floorPlanOutline: outline };
  }

  it("gives every room centred on the origin the zones the centred arithmetic gave, point for point", () => {
    const rooms = [
      row(centred(21.14, 10.59)), row(centred(12, 7)), row(centred(13.4, 11.2)), row(centred(9.7, 5.6)), row(centred(8, 4)),
      row(TRADES_HALL_ROOM_FLOORS.saloon.outline), row(TRADES_HALL_ROOM_FLOORS["reception-room"].outline),
    ];
    for (const stored of rooms) {
      const frame = roomFrameOf(stored);
      expect([frame.centreX, frame.centreZ]).toEqual([0, 0]);
      const plain: RoomDimensions = { widthM: Number(stored.widthM), lengthM: Number(stored.lengthM) };
      for (let x = -12; x <= 12; x += 0.137) {
        for (let z = -7; z <= 7; z += 0.113) expect(classifyZoneV2(x, z, frame)).toBe(classifyZoneV2(x, z, plain));
      }
    }
  });

  it("classifies the Robert Adam Room by its real walls: z from -3.7 to +9.0", () => {
    const adam = roomFrameOf(row(TRADES_HALL_ROOM_FLOORS["robert-adam-room"].outline));
    expect(adam).toEqual({ widthM: 11.4, lengthM: 12.7, centreX: 0, centreZ: 2.65 });
    // By the north wall of the upper section.
    expect(classifyZoneV2(0, -3.1, adam)).toBe("North wall");
    // The middle of the lower section: not against the south wall, as a centred box would have it.
    expect(classifyZoneV2(-2.9, 6.0, adam)).not.toBe("South wall");
    expect(classifyZoneV2(-2.9, 6.0, { widthM: 11.4, lengthM: 12.7 })).toBe("South wall");
    // Against the lower section's south wall, and the upper section's east wall.
    expect(classifyZoneV2(-2.0, 8.6, adam)).toBe("South wall");
    expect(classifyZoneV2(5.4, 0, adam)).toBe("East wall");
    // The middle of the whole floor's bounds is the centre.
    expect(classifyZoneV2(0, 2.65, adam)).toBe("Centre");
  });

  it("takes a row with no usable outline as centred", () => {
    expect(roomFrameOf({ widthM: "10.00", lengthM: "5.00", floorPlanOutline: [] })).toEqual({ widthM: 10, lengthM: 5 });
    expect(roomFrameOf({ widthM: "10.00", lengthM: "5.00", floorPlanOutline: "not an outline" })).toEqual({ widthM: 10, lengthM: 5 });
  });
});

describe("zoneSortKey — walk order", () => {
  it("Entrance comes before any wall", () => {
    expect(zoneSortKey("Entrance")).toBeLessThan(zoneSortKey("North wall"));
    expect(zoneSortKey("Entrance")).toBeLessThan(zoneSortKey("West wall"));
  });

  it("Centre comes last (hallkeeper finishes in the middle)", () => {
    const all: ReturnType<typeof zoneSortKey>[] = [
      zoneSortKey("Entrance"),
      zoneSortKey("North wall"),
      zoneSortKey("West wall"),
      zoneSortKey("East wall"),
      zoneSortKey("South wall"),
      zoneSortKey("Perimeter"),
      zoneSortKey("Centre"),
    ];
    for (let i = 0; i < all.length; i++) {
      for (let j = i + 1; j < all.length; j++) {
        const a = all[i];
        const b = all[j];
        if (a !== undefined && b !== undefined) expect(a).toBeLessThan(b);
      }
    }
  });
});
