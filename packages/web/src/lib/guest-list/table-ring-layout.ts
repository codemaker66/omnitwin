/**
 * Pure geometry and typography helpers for visual table seating rings:
 * round banquet tables, long rectangular tables and one-sided top tables.
 *
 * Every coordinate is deterministic and collision-free across 1 to 24 seats:
 * medallions never touch, and no label meets another label or a medallion.
 * Distances are in layout units; the screen and the print draw them at a
 * scale (at least 0.75 on screen, where a 13-unit label is 9.75 px or more).
 * Nothing here touches the DOM, storage, or the network, and no fixed tone
 * word ever carries guest text.
 */

import { nameAndAfter } from "./after-a-name.js";
import { SEATS_MAX, SEATS_MIN, type TableShape } from "./model.js";

// ---------------------------------------------------------------------------
// Initials & compact labels
// ---------------------------------------------------------------------------

function wordsOf(name: string): readonly string[] {
  return name.trim().split(/\s+/).filter((word) => word !== "");
}

/** First Unicode letter (or first grapheme if none) upper-cased. */
function firstInitial(word: string): string {
  const clean = word.replace(/^[^\p{L}\p{N}]+/u, "");
  const first = Array.from(clean !== "" ? clean : word)[0];
  return first === undefined ? "" : first.toLocaleUpperCase("en-GB");
}

/**
 * Given & family words in display order: handles "Fraser, Ailsa Jean" as
 * given ["Ailsa", "Jean"], family ["Fraser"], and "Ailsa Jean Fraser" as
 * given ["Ailsa", "Jean"], family ["Fraser"]. What follows a surname ("OBE",
 * "(plus one)") is neither.
 */
function splitDisplayName(asWritten: string): { readonly given: readonly string[]; readonly family: readonly string[] } {
  const { name } = nameAndAfter(asWritten);
  const parts = name.split(",");
  if (parts.length === 2) {
    const family = wordsOf(parts[0] ?? "");
    const given = wordsOf(parts[1] ?? "");
    if (family.length > 0 && given.length > 0) return { given, family };
  }
  const words = wordsOf(name);
  if (words.length <= 1) return { given: words, family: [] };
  return { given: words.slice(0, -1), family: words.slice(-1) };
}

/**
 * Spaced initials for the seat ring: "Sarah Taylor" -> "S. T.",
 * "Fraser, Ailsa Jean" -> "A. F.", "Madonna" -> "M.".
 */
export function guestInitials(name: string): string {
  const { given, family } = splitDisplayName(name);
  const first = given[0] === undefined ? "" : firstInitial(given[0]);
  const last = family[0] === undefined ? "" : firstInitial(family[0]);
  if (first !== "" && last !== "") return `${first}. ${last}.`;
  if (first !== "") return `${first}.`;
  if (last !== "") return `${last}.`;
  return "?";
}

/**
 * Compact avatar monogram inside a medallion circle: "Sarah Taylor" -> "ST",
 * "Madonna" -> "M". Two characters max so the medallion stays balanced.
 */
export function guestMonogram(name: string): string {
  const { given, family } = splitDisplayName(name);
  const first = given[0] === undefined ? "" : firstInitial(given[0]);
  const last = family[0] === undefined ? "" : firstInitial(family[0]);
  const joined = `${first}${last}`;
  return joined !== "" ? joined : "?";
}

export type SeatLabelMode = "initials" | "short";

/**
 * Label rendered beside a seat medallion:
 * - "initials": "S. T." (cleanest at any seat count, matching the reference card).
 * - "short": "Sarah T." for compact tables, truncated cleanly if the first name is long.
 */
export function compactSeatLabel(name: string, mode: SeatLabelMode): string {
  if (mode === "initials") return guestInitials(name);
  const { given, family } = splitDisplayName(name);
  const rawFirst = given[0] ?? family[0] ?? "";
  if (rawFirst === "") return "?";
  const chars = Array.from(rawFirst);
  const first = chars.length > 10 ? `${chars.slice(0, 9).join("")}…` : rawFirst;
  const lastInit = family[0] === undefined ? "" : firstInitial(family[0]);
  return lastInit !== "" ? `${first} ${lastInit}.` : first;
}

// ---------------------------------------------------------------------------
// Party cohesion tone (fixed house-register words only — never guest text)
// ---------------------------------------------------------------------------

export const PARTY_TONES = ["none", "forest", "copper", "sage", "slate", "heather", "brick"] as const;
export type PartyTone = (typeof PARTY_TONES)[number];

const ASSIGNED_TONES: readonly Exclude<PartyTone, "none">[] = [
  "forest",
  "copper",
  "sage",
  "slate",
  "heather",
  "brick",
];

/**
 * Deterministic house-register tone for a guest's party/household.
 * Guests with no party take "none"; guests in the same party share one subtle
 * medallion ring tone so households read visually around a table.
 */
export function partyTone(party: string): PartyTone {
  const normalised = party.trim().toLowerCase().replace(/\s+/g, " ");
  if (normalised === "") return "none";
  let hash = 2166136261;
  for (let i = 0; i < normalised.length; i += 1) {
    hash ^= normalised.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const index = Math.abs(hash) % ASSIGNED_TONES.length;
  return ASSIGNED_TONES[index] ?? "forest";
}

// ---------------------------------------------------------------------------
// Table Ring Geometry
// ---------------------------------------------------------------------------

export type LabelHorizontal = "start" | "middle" | "end";
export type LabelVertical = "above" | "middle" | "below";

export interface SeatPosition {
  readonly seat: number;
  /** Centre of the circular medallion in layout coordinates (px). */
  readonly x: number;
  readonly y: number;
  /** Anchor point of the outward seat label in layout coordinates (px). */
  readonly labelX: number;
  readonly labelY: number;
  readonly labelHorizontal: LabelHorizontal;
  readonly labelVertical: LabelVertical;
}

export interface TableSurfaceGeometry {
  readonly shape: TableShape;
  readonly cx: number;
  readonly cy: number;
  /** Circle radius for round tables; half-width for rectangular / top tables. */
  readonly rx: number;
  /** Circle radius for round tables; half-height for rectangular / top tables. */
  readonly ry: number;
}

export interface TableRingLayout {
  readonly width: number;
  readonly height: number;
  readonly avatarSize: number;
  readonly table: TableSurfaceGeometry;
  readonly seats: readonly SeatPosition[];
}

export interface RingLayoutOptions {
  /** Medallion diameter in layout units. Defaults to 44; on a touch screen each seat's hit area is 44 px or more (GuestListPage.css). */
  readonly avatarSize?: number;
  /** Compact print variant uses tighter dimensions while staying collision-free. */
  readonly compact?: boolean;
  /** Wider labels ("Names" mode) take wider margins, and stagger straight rows so first names never touch. */
  readonly wideLabels?: boolean;
}

/**
 * Room beyond a label's anchor for an outward label, in layout units: a first name and an
 * initial ("Bartholom… M.", about 94 units of 13-unit text), or initials alone ("W. W.", about 36).
 */
function labelMargin(wideLabels: boolean): number {
  return wideLabels ? 100 : 46;
}

/** How far alternate labels of a straight row step away from the table in Names mode: more than a label's height. */
const NAMES_STAGGER = 20;

function clampSeatCount(seats: number): number {
  if (!Number.isFinite(seats)) return SEATS_MIN;
  return Math.min(SEATS_MAX, Math.max(SEATS_MIN, Math.trunc(seats)));
}

function roundLayout(count: number, avatarSize: number, compact: boolean, wideLabels: boolean): TableRingLayout {
  // Minimum arc length between adjacent seat centres so circular medallions never touch,
  // with extra breathing room for 10–12 seat rounds in wide "Names" mode.
  const extraArc = compact ? 10 : wideLabels && count >= 10 ? 18 : 14;
  const minArc = avatarSize + extraArc;
  const neededRadius = count <= 1 ? 0 : (count * minArc) / (2 * Math.PI);
  const baseTableR = compact ? 52 : 68;
  const ringGap = avatarSize / 2 + (compact ? 10 : 14);
  const seatRingR = Math.max(baseTableR + ringGap, neededRadius);
  const tableR = Math.max(baseTableR, seatRingR - ringGap);
  const labelGap = avatarSize / 2 + (compact ? 12 : 16);
  const labelMarginX = compact ? 58 : labelMargin(wideLabels);
  const labelMarginY = compact ? 34 : 42;

  const width = Math.ceil((seatRingR + labelGap + labelMarginX) * 2);
  const height = Math.ceil((seatRingR + labelGap + labelMarginY) * 2);
  const cx = width / 2;
  const cy = height / 2;

  // Even seat counts straddle 12 o'clock symmetrically (matching the 8–12 seat reference:
  // balanced top pair, sides, and bottom pair); odd counts place Seat 1 at 12 o'clock.
  const angleStep = (Math.PI * 2) / count;
  const startAngle = count % 2 === 0 ? -Math.PI / 2 - angleStep / 2 : -Math.PI / 2;

  const seats: SeatPosition[] = [];
  for (let i = 0; i < count; i += 1) {
    const angle = startAngle + i * angleStep;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const x = cx + cos * seatRingR;
    const y = cy + sin * seatRingR;
    let lx = cx + cos * (seatRingR + labelGap);
    const ly = cy + sin * (seatRingR + labelGap);

    // Cartographic sector snapping: top/bottom caps sit above/below; sides radiate outward.
    // On 10–12 seat rounds in "Names" mode, top/bottom symmetric pairs flow outward from each
    // medallion so two wide first names above 12 o'clock (or below 6 o'clock) never collide.
    let labelHorizontal: LabelHorizontal = "middle";
    let labelVertical: LabelVertical = "middle";
    if (Math.abs(sin) > 0.78) {
      labelVertical = sin < 0 ? "above" : "below";
      if (wideLabels && count >= 10 && Math.abs(cos) > 0.1) {
        labelHorizontal = cos < 0 ? "end" : "start";
        lx = cos < 0 ? x + avatarSize * 0.3 : x - avatarSize * 0.3;
      } else {
        labelHorizontal = "middle";
      }
    } else if (cos >= 0) {
      labelHorizontal = "start";
      labelVertical = "middle";
    } else {
      labelHorizontal = "end";
      labelVertical = "middle";
    }

    seats.push({
      seat: i + 1,
      x: Math.round(x * 10) / 10,
      y: Math.round(y * 10) / 10,
      labelX: Math.round(lx * 10) / 10,
      labelY: Math.round(ly * 10) / 10,
      labelHorizontal,
      labelVertical,
    });
  }

  return {
    width,
    height,
    avatarSize,
    table: { shape: "round", cx, cy, rx: tableR, ry: tableR },
    seats,
  };
}

function topTableLayout(count: number, avatarSize: number, compact: boolean, wideLabels: boolean): TableRingLayout {
  const pitch = avatarSize + (compact ? 14 : 20);
  const stagger = wideLabels && count >= 2 ? NAMES_STAGGER : 0;
  const tableHalfW = Math.max(compact ? 110 : 140, ((count - 1) * pitch) / 2 + avatarSize * 0.7);
  const tableHalfH = compact ? 22 : 28;
  const seatOffset = tableHalfH + avatarSize / 2 + (compact ? 10 : 14);
  const labelGap = avatarSize / 2 + (compact ? 12 : 16);
  const sidePad = compact ? 44 : 56;
  const topPad = seatOffset + labelGap + stagger + (compact ? 26 : 32);
  const bottomPad = tableHalfH + (compact ? 32 : 40);

  const width = Math.ceil((tableHalfW + sidePad) * 2);
  const height = Math.ceil(topPad + bottomPad);
  const cx = width / 2;
  const cy = topPad;

  const seats: SeatPosition[] = [];
  for (let i = 0; i < count; i += 1) {
    const x = cx + (i - (count - 1) / 2) * pitch;
    const y = cy - seatOffset;
    const lift = i % 2 === 1 ? stagger : 0;
    seats.push({
      seat: i + 1,
      x: Math.round(x * 10) / 10,
      y: Math.round(y * 10) / 10,
      labelX: Math.round(x * 10) / 10,
      labelY: Math.round((y - labelGap - lift) * 10) / 10,
      labelHorizontal: "middle",
      labelVertical: "above",
    });
  }

  return {
    width,
    height,
    avatarSize,
    table: { shape: "top-table", cx, cy, rx: tableHalfW, ry: tableHalfH },
    seats,
  };
}

function rectangularLayout(count: number, avatarSize: number, compact: boolean, wideLabels: boolean): TableRingLayout {
  // Long banquet table: heads appear at >= 6 seats when balanced, else both long sides.
  const useEnds = count >= 6 && count % 2 === 0 && count <= 14;
  const endCount = useEnds ? 2 : 0;
  const sideTotal = count - endCount;
  const topCount = Math.ceil(sideTotal / 2);
  const bottomCount = sideTotal - topCount;
  const maxPerSide = Math.max(1, topCount, bottomCount);

  const pitch = avatarSize + (compact ? 14 : 20);
  const stagger = wideLabels && maxPerSide >= 2 ? NAMES_STAGGER : 0;
  const tableHalfW = Math.max(compact ? 96 : 124, ((maxPerSide - 1) * pitch) / 2 + avatarSize * 0.75);
  const tableHalfH = compact ? 32 : 42;
  const seatGap = avatarSize / 2 + (compact ? 10 : 14);
  const labelGap = avatarSize / 2 + (compact ? 12 : 16);
  const sideLabelSpace = useEnds ? seatGap + labelGap + (compact ? 58 : labelMargin(wideLabels)) : (compact ? 42 : 52);
  const verticalSpace = tableHalfH + seatGap + labelGap + stagger + (compact ? 28 : 34);

  const width = Math.ceil((tableHalfW + sideLabelSpace) * 2);
  const height = Math.ceil(verticalSpace * 2);
  const cx = width / 2;
  const cy = height / 2;

  const seats: SeatPosition[] = [];
  let seatNumber = 1;

  // Clockwise order: top long side left-to-right, right head, bottom long side right-to-left, left head.
  for (let i = 0; i < topCount; i += 1) {
    const x = cx + (i - (topCount - 1) / 2) * pitch;
    const y = cy - tableHalfH - seatGap;
    const lift = i % 2 === 1 ? stagger : 0;
    seats.push({
      seat: seatNumber,
      x: Math.round(x * 10) / 10,
      y: Math.round(y * 10) / 10,
      labelX: Math.round(x * 10) / 10,
      labelY: Math.round((y - labelGap - lift) * 10) / 10,
      labelHorizontal: "middle",
      labelVertical: "above",
    });
    seatNumber += 1;
  }

  if (useEnds) {
    const x = cx + tableHalfW + seatGap;
    seats.push({
      seat: seatNumber,
      x: Math.round(x * 10) / 10,
      y: cy,
      labelX: Math.round((x + labelGap) * 10) / 10,
      labelY: cy,
      labelHorizontal: "start",
      labelVertical: "middle",
    });
    seatNumber += 1;
  }

  for (let i = 0; i < bottomCount; i += 1) {
    const x = cx + ((bottomCount - 1) / 2 - i) * pitch;
    const y = cy + tableHalfH + seatGap;
    const drop = i % 2 === 1 ? stagger : 0;
    seats.push({
      seat: seatNumber,
      x: Math.round(x * 10) / 10,
      y: Math.round(y * 10) / 10,
      labelX: Math.round(x * 10) / 10,
      labelY: Math.round((y + labelGap + drop) * 10) / 10,
      labelHorizontal: "middle",
      labelVertical: "below",
    });
    seatNumber += 1;
  }

  if (useEnds) {
    const x = cx - tableHalfW - seatGap;
    seats.push({
      seat: seatNumber,
      x: Math.round(x * 10) / 10,
      y: cy,
      labelX: Math.round((x - labelGap) * 10) / 10,
      labelY: cy,
      labelHorizontal: "end",
      labelVertical: "middle",
    });
  }

  return {
    width,
    height,
    avatarSize,
    table: { shape: "rectangular", cx, cy, rx: tableHalfW, ry: tableHalfH },
    seats,
  };
}

/** The Host & VIP guide's printed ring: compact, with 34-unit seats. */
export const PRINT_RING_OPTIONS: RingLayoutOptions = { avatarSize: 34, compact: true };

/**
 * A printed ring wider than this many layout units takes the guide's whole row. In one of its two
 * columns, a long table of more than 14 seats or a one-sided table of more than 9 would print its
 * portraits a few millimetres across.
 */
export const PRINT_RING_WIDE_UNITS = 520;

/** Whether a table's printed ring takes the Host & VIP guide's whole row. */
export function printRingIsWide(shape: TableShape, seats: number): boolean {
  return computeTableRingLayout(shape, seats, PRINT_RING_OPTIONS).width > PRINT_RING_WIDE_UNITS;
}

/** Compute deterministic, non-overlapping seat coordinates for any kit table. */
export function computeTableRingLayout(
  shape: TableShape,
  seats: number,
  options: RingLayoutOptions = {},
): TableRingLayout {
  const count = clampSeatCount(seats);
  const compact = options.compact === true;
  const wideLabels = options.wideLabels === true;
  const avatarSize = options.avatarSize ?? (compact ? 34 : 44);
  switch (shape) {
    case "round":
      return roundLayout(count, avatarSize, compact, wideLabels);
    case "top-table":
      return topTableLayout(count, avatarSize, compact, wideLabels);
    case "rectangular":
      return rectangularLayout(count, avatarSize, compact, wideLabels);
  }
}
