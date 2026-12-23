import { describe, expect, it } from "vitest";
import { changedRoomFields, outlineWords, pickRoomFields, storedRoom, type RoomFormValues } from "../registry-lost-answer.js";

const SQUARE = [{ x: -5, y: -5 }, { x: 5, y: -5 }, { x: 5, y: 5 }, { x: -5, y: 5 }];
const ROOM: RoomFormValues = { name: "Grand Hall", heightM: 7, floorPlanOutline: SQUARE };

describe("a room as the form holds it and as it is stored", () => {
  it("reads the stored height as a number, so 7.00 and 7 are one height", () => {
    expect(changedRoomFields(ROOM, storedRoom({ name: "Grand Hall", heightM: "7.00", floorPlanOutline: SQUARE }))).toEqual([]);
    expect(changedRoomFields({ ...ROOM, heightM: 7.01 }, ROOM)).toEqual(["heightM"]);
  });
  it("finds a plan that differs in one corner, or in how many there are", () => {
    expect(changedRoomFields({ ...ROOM, floorPlanOutline: [...SQUARE.slice(0, 3), { x: -5, y: 5.01 }] }, ROOM)).toEqual(["floorPlanOutline"]);
    expect(changedRoomFields({ ...ROOM, floorPlanOutline: SQUARE.slice(0, 3) }, ROOM)).toEqual(["floorPlanOutline"]);
  });
  it("sends only the fields named", () => {
    expect(pickRoomFields(ROOM, ["heightM"])).toEqual({ heightM: 7 });
    expect(pickRoomFields(ROOM, [])).toEqual({});
  });
  it("writes out every corner, so two plans that differ never read the same", () => {
    expect(outlineWords(SQUARE)).toBe("4 corners\n1: -5 m across, -5 m down\n2: 5 m across, -5 m down\n3: 5 m across, 5 m down\n4: -5 m across, 5 m down");
    expect(outlineWords([])).toBe("No corners");
  });
});
