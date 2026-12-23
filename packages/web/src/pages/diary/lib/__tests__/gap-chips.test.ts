import { describe, expect, it } from "vitest";
import { GAP_LABEL_MIN_PX, placeGapChips } from "../gap-chips.js";
import type { GapNeighbour, LaneGap } from "../board-layout.js";
import { boardRange, msToX } from "../board-time.js";

// ---------------------------------------------------------------------------
// Which gaps on a lane show their time. At a fortnight's zoom a gap of three
// hours is a sliver, and one too short for the room's changeover used to show
// nothing at all there.
// ---------------------------------------------------------------------------

const range = boardRange(Date.parse("2026-09-07T12:00:00.000Z"), "week");
const HOUR = 3_600_000;
const PX = 10;
const CANVAS = 7 * 24 * PX;
const SIDE: GapNeighbour = { id: "booking", title: "Booking", eventType: null };

function gap(id: string, fromHour: number, hours: number, tight = false): LaneGap {
  const startMs = range.fromMs + fromHour * HOUR;
  const endMs = startMs + hours * HOUR;
  return {
    id, startMs, endMs, minutes: hours * 60, drawnFromMs: startMs, drawnToMs: endMs, guidelineMinutes: tight ? 240 : 60,
    guidelineName: "Any event", tight, unchecked: null, before: SIDE, after: SIDE,
  };
}

describe("placeGapChips", () => {
  it("leaves a gap wide enough for its time where it is", () => {
    const [chip] = placeGapChips([gap("wide", 20, 8)], range, PX, CANVAS);
    expect(chip).toMatchObject({ left: 200, width: 80, short: false });
  });

  it("shows a gap too narrow for its time on a chip of its own, centred on it", () => {
    const [short, tight] = placeGapChips([gap("short", 20, 2), gap("tight", 60, 2, true)], range, PX, CANVAS);
    expect(short).toMatchObject({ short: true, width: GAP_LABEL_MIN_PX });
    expect((short?.left ?? 0) + (short?.width ?? 0) / 2).toBe(210);
    expect(tight?.short).toBe(true);
    expect((tight?.left ?? 0) + (tight?.width ?? 0) / 2).toBe(610);
    // Room for the mark of a changeover too short.
    expect(tight?.width).toBeGreaterThan(short?.width ?? 0);
  });

  it("lays no chip over another, and gives the place to a changeover too short for its room", () => {
    const chips = placeGapChips([gap("roomy", 20, 2), gap("tight", 24, 1, true), gap("far", 60, 2)], range, PX, CANVAS);
    expect(chips.map((chip) => chip.gap.id)).toEqual(["tight", "far"]);
    for (const [at, chip] of chips.entries()) {
      const next = chips[at + 1];
      if (next !== undefined) expect(chip.left + chip.width).toBeLessThanOrEqual(next.left);
    }
  });

  it("keeps the place its mark takes for one too short that stands on its own gap", () => {
    // Its time alone would end four pixels before the next chip; with the
    // mark it ends four pixels into it.
    expect(placeGapChips([gap("tight", 20, 8, true), gap("next", 29, 2)], range, PX, CANVAS)).toEqual([
      expect.objectContaining({ left: 200, width: 80, short: false }),
    ]);
    // Wide enough for the time and not for the mark: a chip of its own.
    const [chip] = placeGapChips([gap("tight", 20, 6, true)], range, PX, CANVAS);
    expect(chip?.short).toBe(true);
    expect((chip?.left ?? 0) + (chip?.width ?? 0) / 2).toBe(230);
  });

  it("keeps every chip on the lane, at either end of the range", () => {
    const chips = placeGapChips([gap("first", 0, 1, true), gap("last", 167, 1, true)], range, PX, CANVAS);
    expect(chips).toHaveLength(2);
    expect(chips[0]?.left).toBe(0);
    expect((chips[1]?.left ?? 0) + (chips[1]?.width ?? 0)).toBe(CANVAS);
  });

  it("draws nothing for a gap outside the range, and only the part inside for one across its edge", () => {
    expect(placeGapChips([gap("before", -10, 4), gap("after", 170, 4)], range, PX, CANVAS)).toEqual([]);
    const [chip] = placeGapChips([gap("across", -5, 15)], range, PX, CANVAS);
    expect(chip).toMatchObject({ left: msToX(range.fromMs, range, PX), width: 100, short: false });
  });
});
