import { describe, expect, it } from "vitest";
import type { GangwayLocation } from "../gangway-review.js";
import { gangwaySpots, planLabel, plateBox, platesApart, type GangwayPlate, type MarkedPlace, type PlateBox } from "../gangway-marks.js";

const round = (objectId: string, x: number, z: number, widthM = 1.8): Parameters<typeof gangwaySpots>[1][number] =>
  ({ objectId, x, z, widthM, depthM: widthM, scale: 1, rotationY: 0, collisionType: "cylinder" });
const along = (x: number, from: number, to: number): GangwayLocation => ({ kind: "segment", from: { x, z: from }, to: { x, z: to } });
const place = (id: string, widthM: number, location: GangwayLocation, pieceIds: string[] = []): MarkedPlace =>
  ({ id, gangway: "the middle", widthM, location, pieceIds });

describe("the spots of the tight places", () => {
  it("come in the order of their marks, each with the floor that was recorded", () => {
    const spots = gangwaySpots([place("gangway:zMin:b+wall:zMin", 0.8, along(4, 0, 0.8)), place("gangway:zMin:a+wall:zMin", 0.6, along(2, 0, 0.6))], []);
    expect(spots.map(({ mark, place: { id }, centre }) => [mark, id, centre])).toEqual([["1a", "gangway:zMin:a+wall:zMin", { x: 2, z: 0.3 }], ["1b", "gangway:zMin:b+wall:zMin", { x: 4, z: 0.4 }]]);
  });
  it("find the gap of a middle gangway between the two pieces that narrow it, not the stretch that was planned there", () => {
    // Two rounds 0.7 m apart, and a planned stretch that one of them stands in.
    const [spot] = gangwaySpots([place("gangway:spine:one+two", 0.7, along(0, 0, 1.1), ["one", "two"])], [round("one", 0, 0), round("two", 0, 2.5), round("three", 5, 5)]);
    expect(spot?.centre.x).toBeCloseTo(0, 2);
    expect(spot?.centre.z).toBeCloseTo(1.25, 2);
    // Where no gap between them is as wide as was measured, the recorded stretch is what is known.
    expect(gangwaySpots([place("gangway:spine:one+two", 0.5, along(0, 0, 1.1), ["one", "two"])], [round("one", 0, 0), round("two", 0, 2.5)])[0]?.centre).toEqual({ x: 0, z: 0.55 });
  });
  it("leave a place along a wall by that wall, also where two pieces are named that stand as far apart as it is wide", () => {
    const [spot] = gangwaySpots([place("gangway:zMin:one+wall:zMin", 0.7, along(4, 0, 0.7), ["one", "two"])], [round("one", 0, 0), round("two", 0, 2.5)]);
    expect(spot?.centre).toEqual({ x: 4, z: 0.35 });
  });
});

describe("what a drawing writes on a piece", () => {
  it("is the number of a numbered table, and any other name as it was typed", () => {
    expect(["Table 5", " table 12 ", "Table 7A", "Top table", "Table for the cake", " Bar "].map(planLabel)).toEqual(["5", "12", "7A", "Top table", "Table for the cake", "Bar"]);
  });
});

describe("the plates", () => {
  const sheet: PlateBox = { left: 0, top: 0, right: 400, bottom: 200 };
  const plate = (x: number, y: number): GangwayPlate => ({ at: { x, y }, width: 40, height: 20 });
  const boxes = (plates: readonly GangwayPlate[], written: readonly PlateBox[] = []): readonly PlateBox[] =>
    platesApart(plates, sheet, written).map((at, index) => plateBox({ ...(plates[index] ?? plate(0, 0)), at }));
  const meet = (a: PlateBox, b: PlateBox): boolean => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

  it("stay on their places while nothing is in the way", () => {
    expect(platesApart([plate(100, 100), plate(200, 100)], sheet)).toEqual([{ x: 100, y: 100 }, { x: 200, y: 100 }]);
  });
  it("lie on no other plate, on nothing that is written there and over no edge, and the first keeps its place", () => {
    const written: PlateBox[] = [{ left: 70, top: 60, right: 130, bottom: 90 }];
    const plates = [plate(100, 100), plate(102, 101), plate(104, 99), plate(98, 100), plate(100, 75), plate(1, 1), plate(399, 199)];
    const placed = boxes(plates, written);
    expect(placed[0]).toEqual({ left: 80, top: 90, right: 120, bottom: 110 });
    for (const [index, box] of placed.entries()) {
      for (const other of [...written, ...placed.slice(index + 1)]) expect(meet(box, other)).toBe(false);
      expect(box.left >= 0 && box.top >= 0 && box.right <= 400 && box.bottom <= 200).toBe(true);
    }
  });
  it("stay near: one of two that share a place goes no farther than its own width", () => {
    const [, second] = platesApart([plate(100, 100), plate(100, 100)], sheet);
    expect(Math.hypot((second?.x ?? 0) - 100, (second?.y ?? 0) - 100)).toBeLessThanOrEqual(40);
  });
  it("stay on their places on a sheet that has no free ground", () => {
    expect(platesApart([plate(100, 100)], sheet, [sheet])).toEqual([{ x: 100, y: 100 }]);
  });
});
