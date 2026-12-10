import { describe, expect, it } from "vitest";
import { TABLE_SHAPES } from "../model.js";
import {
  PARTY_TONES,
  compactSeatLabel,
  computeTableRingLayout,
  guestInitials,
  guestMonogram,
  partyTone,
} from "../table-ring-layout.js";

describe("guestInitials and guestMonogram", () => {
  it("formats ordinary names, surname-first names, single names and accented letters", () => {
    expect(guestInitials("Sarah Taylor")).toBe("S. T.");
    expect(guestInitials("Ailsa Jean Fraser")).toBe("A. F.");
    expect(guestInitials("Fraser, Ailsa Jean")).toBe("A. F.");
    expect(guestInitials("Madonna")).toBe("M.");
    expect(guestInitials("Élodie Łukasik")).toBe("É. Ł.");

    expect(guestMonogram("Sarah Taylor")).toBe("ST");
    expect(guestMonogram("Fraser, Ailsa Jean")).toBe("AF");
    expect(guestMonogram("Madonna")).toBe("M");
  });

  it("formats compactSeatLabel in initials and short-name modes", () => {
    expect(compactSeatLabel("Daniel Lindsay", "initials")).toBe("D. L.");
    expect(compactSeatLabel("Daniel Lindsay", "short")).toBe("Daniel L.");
    expect(compactSeatLabel("Bartholomew MacPherson", "short")).toBe("Bartholom… M.");
    expect(compactSeatLabel("Fraser, Ailsa Jean", "short")).toBe("Ailsa F.");
  });
});

describe("partyTone", () => {
  it("maps empty parties to none and named parties deterministically to fixed house tones", () => {
    expect(partyTone("")).toBe("none");
    expect(partyTone("   ")).toBe("none");
    const bride = partyTone("Bride's family");
    expect(PARTY_TONES).toContain(bride);
    expect(bride).not.toBe("none");
    expect(partyTone("  bride's   family ")).toBe(bride);
  });
});

describe("computeTableRingLayout", () => {
  it("keeps every pair of seat medallions non-overlapping across all shapes and 1..24 seats", () => {
    const avatarSize = 44;
    for (const shape of TABLE_SHAPES) {
      for (let count = 1; count <= 24; count += 1) {
        const layout = computeTableRingLayout(shape, count, { avatarSize });
        expect(layout.seats).toHaveLength(count);
        expect(layout.seats.map((s) => s.seat)).toEqual(Array.from({ length: count }, (_, i) => i + 1));

        for (let i = 0; i < layout.seats.length; i += 1) {
          const a = layout.seats[i];
          if (a === undefined) continue;
          // Every seat centre lies comfortably inside the layout canvas.
          expect(a.x).toBeGreaterThanOrEqual(avatarSize / 2);
          expect(a.x).toBeLessThanOrEqual(layout.width - avatarSize / 2);
          expect(a.y).toBeGreaterThanOrEqual(avatarSize / 2);
          expect(a.y).toBeLessThanOrEqual(layout.height - avatarSize / 2);

          for (let j = i + 1; j < layout.seats.length; j += 1) {
            const b = layout.seats[j];
            if (b === undefined) continue;
            const dist = Math.hypot(a.x - b.x, a.y - b.y);
            expect(dist, `${shape} ${String(count)} seats #${String(a.seat)} vs #${String(b.seat)}`).toBeGreaterThanOrEqual(avatarSize - 0.5);
          }
        }
      }
    }
  });

  it("places even-count round table top seats symmetrically either side of 12 o'clock", () => {
    const layout = computeTableRingLayout("round", 8, { avatarSize: 44 });
    const first = layout.seats[0];
    const second = layout.seats[1];
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    if (first !== undefined && second !== undefined) {
      expect(Math.abs(first.y - second.y)).toBeLessThanOrEqual(0.2);
      expect(first.x).toBeLessThan(layout.table.cx);
      expect(second.x).toBeGreaterThan(layout.table.cx);
    }
  });

  it("staggers adjacent labels vertically on dense top-table and rectangular rows when wideLabels is set", () => {
    const topWide = computeTableRingLayout("top-table", 8, { avatarSize: 44, wideLabels: true });
    expect(topWide.seats[0]?.labelY).not.toBe(topWide.seats[1]?.labelY);
    expect(topWide.seats[0]?.labelY).toBe(topWide.seats[2]?.labelY);

    const rectWide = computeTableRingLayout("rectangular", 8, { avatarSize: 44, wideLabels: true });
    expect(rectWide.seats[0]?.labelY).not.toBe(rectWide.seats[1]?.labelY);
    expect(rectWide.seats[0]?.labelY).toBe(rectWide.seats[2]?.labelY);
  });

  it("handles up to 12 seats around a round table cleanly in both initials and wide names modes", () => {
    const round12 = computeTableRingLayout("round", 12, { avatarSize: 44 });
    expect(round12.seats).toHaveLength(12);
    expect(round12.seats[0]?.labelHorizontal).toBe("middle");
    expect(round12.seats[1]?.labelHorizontal).toBe("middle");

    const round12Wide = computeTableRingLayout("round", 12, { avatarSize: 44, wideLabels: true });
    expect(round12Wide.seats).toHaveLength(12);
    // Symmetric top pair flows outward (left aligns end, right aligns start) so full names never collide.
    expect(round12Wide.seats[0]?.labelHorizontal).toBe("end");
    expect(round12Wide.seats[1]?.labelHorizontal).toBe("start");
    expect(round12Wide.seats[0]?.labelVertical).toBe("above");
    expect(round12Wide.seats[1]?.labelVertical).toBe("above");
  });
});
