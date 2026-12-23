import { describe, expect, it } from "vitest";
import { ROUND_SEATS_MAX, TABLE_SHAPES } from "../model.js";
import {
  PARTY_TONES,
  compactSeatLabel,
  computeTableRingLayout,
  guestInitials,
  guestMonogram,
  partyTone,
  type SeatPosition,
} from "../table-ring-layout.js";

describe("guestInitials and guestMonogram", () => {
  it("formats ordinary names, surname-first names, single names and accented letters", () => {
    expect(guestInitials("Sarah Taylor")).toBe("S. T.");
    expect(guestInitials("Ailsa Jean Fraser")).toBe("A. F.");
    expect(guestInitials("Fraser, Ailsa Jean")).toBe("A. F.");
    expect(guestInitials("Madonna")).toBe("M.");
    // Letters and notes after a name are not its surname, here or in the A to Z.
    expect(guestInitials("Ian Smith OBE")).toBe("I. S.");
    expect(guestInitials("Ailsa Fraser (plus one)")).toBe("A. F.");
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

// Label boxes, drawn as the ring draws them (GuestListPage.css and GuestPaperPage.css: Inter 500,
// 13 units with 0.02em tracking on screen, 14 units untracked in print, line height 1.15), at a
// width no real label reaches: initials "W. W." measure about 2.8 em, and the widest first-name
// label the ring writes ("Bartholom… M.": nine letters, an ellipsis and an initial) about 7.2 em.
const LABEL_MODES = [
  { mode: "Initials", options: { avatarSize: 44 }, width: 3.0 * 13, height: 13 * 1.15 },
  { mode: "Names", options: { avatarSize: 44, wideLabels: true }, width: 7.4 * 13, height: 13 * 1.15 },
  { mode: "print", options: { avatarSize: 34, compact: true }, width: 2.9 * 14, height: 14 * 1.15 },
] as const;

interface Box {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

function labelBox(seat: SeatPosition, width: number, height: number): Box {
  const x0 = seat.labelHorizontal === "start" ? seat.labelX : seat.labelHorizontal === "end" ? seat.labelX - width : seat.labelX - width / 2;
  const y0 = seat.labelVertical === "above" ? seat.labelY - height : seat.labelVertical === "below" ? seat.labelY : seat.labelY - height / 2;
  return { x0, y0, x1: x0 + width, y1: y0 + height };
}

function boxesMeet(a: Box, b: Box): boolean {
  return Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > 0 && Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > 0;
}

function boxMeetsCircle(box: Box, cx: number, cy: number, r: number): boolean {
  const nearestX = Math.max(box.x0, Math.min(cx, box.x1));
  const nearestY = Math.max(box.y0, Math.min(cy, box.y1));
  return (nearestX - cx) ** 2 + (nearestY - cy) ** 2 < r * r;
}

describe("seat labels", () => {
  it("never meet each other or a seat, and stay on the stage, for every shape, count and label mode", () => {
    const problems: string[] = [];
    for (const { mode, options, width, height } of LABEL_MODES) {
      for (const shape of TABLE_SHAPES) {
        const most = shape === "round" ? ROUND_SEATS_MAX : 24;
        for (let count = 1; count <= most; count += 1) {
          const layout = computeTableRingLayout(shape, count, options);
          const where = `${mode} ${shape} ${String(count)}`;
          const boxes = layout.seats.map((seat) => labelBox(seat, width, height));
          boxes.forEach((box, i) => {
            if (box.x0 < 0 || box.y0 < 0 || box.x1 > layout.width || box.y1 > layout.height) problems.push(`${where}: label ${String(i + 1)} leaves the stage`);
            boxes.forEach((other, j) => {
              if (j > i && boxesMeet(box, other)) problems.push(`${where}: labels ${String(i + 1)} and ${String(j + 1)} meet`);
            });
            layout.seats.forEach((seat) => {
              if (boxMeetsCircle(box, seat.x, seat.y, layout.avatarSize / 2)) problems.push(`${where}: label ${String(i + 1)} meets seat ${String(seat.seat)}`);
            });
          });
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it("stagger the labels of short straight rows in Names mode", () => {
    for (const [shape, count] of [["rectangular", 4], ["rectangular", 6], ["top-table", 2], ["top-table", 4]] as const) {
      const layout = computeTableRingLayout(shape, count, { avatarSize: 44, wideLabels: true });
      expect(layout.seats[0]?.labelY, `${shape} ${String(count)}`).not.toBe(layout.seats[1]?.labelY);
    }
  });

  it("keep an Initials round table narrow enough for a 360 px phone: every round of 1 to 12 seats fits its 299 px stage at three quarters of its size", () => {
    // The stage GuestListPage.css gives a 360 px phone; guest-list-css.test.ts derives it from the stylesheet.
    for (let count = 1; count <= ROUND_SEATS_MAX; count += 1) {
      expect(computeTableRingLayout("round", count, { avatarSize: 44 }).width * 0.75, `round ${String(count)}`).toBeLessThanOrEqual(299);
    }
  });
});
