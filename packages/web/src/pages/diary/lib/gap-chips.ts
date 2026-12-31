import type { LaneGap } from "./board-layout.js";
import { msToX, widthPx, type BoardRange } from "./board-time.js";

// ---------------------------------------------------------------------------
// Which gaps between two bookings show their time, and where. A gap wide
// enough holds its label itself, and the mark of a changeover too short for
// its room. A narrower one is drawn on a small chip of its own, centred on the
// gap and reaching over the foot of its neighbours, where nothing else stands:
// at a week's or a fortnight's zoom a changeover too short for its room is a
// sliver, and it is the one that has to be seen.
//
// Chips never lie over one another: of two that would, one is drawn. A
// changeover too short for its room comes before one with time enough; among
// equals a gap that holds its own label comes first, then the earlier.
// ---------------------------------------------------------------------------

/** A gap this wide holds its own label; a short one's chip is as wide. */
export const GAP_LABEL_MIN_PX = 56;
/** One this wide also says what the room needs. */
export const GAP_NOTE_MIN_PX = 120;
/** The same for a label with the mark of a changeover too short. */
const GAP_MARKED_MIN_PX = 72;

export interface GapChip {
  readonly gap: LaneGap;
  readonly left: number;
  readonly width: number;
  /** Drawn on a chip wider than the gap, so without the line across it. */
  readonly short: boolean;
}

interface Placed extends GapChip {
  /** Where its words stand: the middle of a wide gap, a whole short chip. */
  readonly from: number;
  readonly to: number;
}

export function placeGapChips(gaps: readonly LaneGap[], range: BoardRange, pxPerHour: number, canvasWidth: number): readonly GapChip[] {
  const all: Placed[] = [];
  for (const gap of gaps) {
    const fromMs = Math.max(gap.drawnFromMs, range.fromMs);
    const toMs = Math.min(gap.drawnToMs, range.toMs);
    if (toMs <= fromMs) continue;
    const left = msToX(fromMs, range, pxPerHour);
    const width = widthPx(fromMs, toMs, pxPerHour);
    const middle = left + width / 2;
    const chip = gap.tight ? GAP_MARKED_MIN_PX : GAP_LABEL_MIN_PX;
    if (width >= chip) {
      const words = gap.tight && width >= GAP_NOTE_MIN_PX ? GAP_NOTE_MIN_PX : chip;
      all.push({ gap, left, width, short: false, from: middle - words / 2, to: middle + words / 2 });
      continue;
    }
    const at = Math.min(Math.max(middle - chip / 2, 0), Math.max(canvasWidth - chip, 0));
    all.push({ gap, left: at, width: chip, short: true, from: at, to: at + chip });
  }
  const turn = (chip: Placed): number => (chip.gap.tight ? 0 : 2) + (chip.short ? 1 : 0);
  const drawn = new Set<Placed>();
  for (const chip of [...all].sort((a, b) => turn(a) - turn(b))) {
    if (![...drawn].some((other) => chip.from < other.to && other.from < chip.to)) drawn.add(chip);
  }
  return all.filter((chip) => drawn.has(chip)).map(({ gap, left, width, short }) => ({ gap, left, width, short }));
}
