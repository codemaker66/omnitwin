import { describe, expect, it } from "vitest";
import { besideNumber } from "../chair-places.js";

describe("besideNumber", () => {
  it("tells a chair by the number beside it, on whichever side that is, and claims no more than it can say", () => {
    const row = Array.from({ length: 6 }, (_, n) => ({ x: n * 0.55, z: 0 })), numbered = row.flatMap((chair, n) => (n % 3 === 0 ? [{ ...chair, number: n + 1 }] : []));
    expect(row.map((chair) => besideNumber(chair, numbered, row))).toEqual(["near 4", "right of 1", "left of 4", "near 1", "right of 4", "near 4"]);
    expect(besideNumber({ x: 0.55, z: 0 }, [], row)).toBeNull();
  });

  it("tells it by its row or table where no number stands beside it, and calls none near that is not", () => {
    const row = Array.from({ length: 12 }, (_, n) => ({ x: n * 0.55, z: 0 })), numbered = [{ x: 0, z: 0, number: 7 }], place = (seat: number, counted?: string): string | null => besideNumber(row[seat] ?? { x: 0, z: 0 }, numbered, row, counted);
    expect([place(1, "row 1, 2nd"), place(3, "row 1, 4th"), place(3), place(9, "row 1, 10th"), place(9)]).toEqual(["right of 7", "row 1, 4th", "near 7", "row 1, 10th", null]);
    // The next chair the same way, but a room's width off.
    expect(besideNumber({ x: 2, z: 0 }, numbered, [{ x: 0, z: 0 }, { x: 2, z: 0 }], "Table 4, 1st")).toBe("Table 4, 1st");
  });

  it("reads a round table and a curved row by eight directions", () => {
    const middle = { x: 0, z: 0, number: 9 };
    const ring = Array.from({ length: 8 }, (_, n) => ({ x: Math.cos(n * Math.PI / 4), z: Math.sin(n * Math.PI / 4) }));
    expect(ring.map((chair) => besideNumber(chair, [middle], [middle, ...ring])))
      .toEqual(["right of 9", "below 9, to the right", "below 9", "below 9, to the left", "left of 9", "above 9, to the left", "above 9", "above 9, to the right"]);
  });
});
