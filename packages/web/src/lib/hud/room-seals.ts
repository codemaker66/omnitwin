import type { SpaceDimensions } from "@omnitwin/types";
import { getCatalogueItem } from "../catalogue.js";
import type { CirculationReport } from "../circulation.js";
import { placedItemsCirculation } from "../circulation-scene.js";
import { countLabel } from "../count-label.js";
import type { DoorClearSpace } from "../door-clear-spaces.js";
import { effectiveTableLinenStyle, isDiningTableItem } from "../furniture-semantics.js";
import { layoutGangwayReview } from "../gangway-review-record.js";
import { doorBlockedLine, doorBlockers, type DoorBlocker } from "../keep-doors-clear.js";
import type { PlacedItem } from "../placement.js";
import { planeFacts, type PlaneFacts } from "../slate-facts.js";
import { isSceneFurniturePlacement } from "../table-dressing.js";
import type { PlannerEventKind } from "../../stores/planner-event-store.js";
import { floorCounts, type FloorCounts } from "./hand-cards.js";

// ---------------------------------------------------------------------------
// The room as it stands: the facts the shelf's one status line reads
// (13 Nov 2026; docs/superpowers/specs/2026-11-13-planner-hud-design.md).
//
// The line says how many are seated, and then only what needs saying: whether
// the doors are clear and the narrowest aisle. Something to look at is marked
// as such, with the sentence that explains it. Every figure is one the
// planner measured or counted, or the venue's published guide, worded as
// such; none is a safety verdict (docs/engineering/planner-honest-numbers.md).
// The pieces on the floor are told by the counts on their own cards.
// ---------------------------------------------------------------------------

export interface RoomFacts {
  readonly plane: PlaneFacts;
  readonly counts: FloorCounts;
  /** Null for a room with no recorded doors: nothing is said about doors there. */
  readonly doors: { readonly blockers: readonly DoorBlocker[]; readonly line: string } | null;
  readonly aisles: Pick<CirculationReport, "tightestGapM" | "tightestPair" | "band"> & {
    /**
     * A tight narrowest gap that is no more than the planner's own spacing: at
     * least what Lay out keeps between pieces, in a room whose gangways the
     * planner's own review finds nothing wrong with (laidAsThePlannerLays).
     */
    readonly asLaid: boolean;
  };
  /** There are dining tables and every one wears a cloth (its own, or one laid on it). */
  readonly dressed: boolean;
  readonly kind: PlannerEventKind | null;
}

/**
 * The clear passage the planner's own Lay out keeps behind every chair, to the
 * next table's chairs or a piece already on the floor, metres (lib/auto-fill,
 * BANQUET_CHAIR_CLEARANCE_M). A
 * copy, held to its original by a test (lib/hud/__tests__/hud-logic.test.ts):
 * the screen is behind a flag, and reading the original from here would put
 * its export into a file every planner downloads.
 */
export const LAID_CLEARANCE_M = 0.6;
/**
 * Arithmetic only: two outlines set exactly that far apart can measure a few
 * parts in ten to the sixteenth under it. Lay out's own rooms measure over its
 * spacing (0.63 m and more, in every room and chair tried), so nothing wider
 * than this is owed to it, and a gap set by hand under the spacing is asked
 * about like any other.
 */
const LAID_CLEARANCE_EPSILON_M = 1e-9;

/**
 * The last layout the planner's review was asked about, and what it said. The
 * review measures every piece against every gangway, and its answer is the
 * layout's and the room's alone. The room's other facts are worked out again
 * when a guest count is typed or the kind of day is chosen, and the same
 * layout is not asked about twice. A layout is a new list of pieces each time
 * it changes, so the list itself is the key; and the screen takes a moved
 * piece only once it has come to rest (planner-hud/hud-facts.tsx), so no
 * frame of a drag asks.
 */
let lastReview: {
  readonly items: readonly PlacedItem[];
  readonly room: SpaceDimensions;
  readonly recordedRoom: string | null;
  readonly passes: boolean;
} | null = null;

/** Whether the planner's own review finds no gangway of this layout under its guidance. */
function gangwaysPass(items: readonly PlacedItem[], room: SpaceDimensions, recordedRoom: string | null): boolean {
  if (lastReview !== null && lastReview.items === items && lastReview.room === room && lastReview.recordedRoom === recordedRoom) return lastReview.passes;
  const passes = layoutGangwayReview(items, room, recordedRoom, null).items.length === 0;
  lastReview = { items, room, recordedRoom, passes };
  return passes;
}

/**
 * Whether a tight narrowest gap is the planner's own spacing and nothing
 * worse. Lay out keeps LAID_CLEARANCE_M between a table's chairs and whatever
 * stands next to them (the next table's chairs, or a piece already on the
 * floor), and 1.1 m on the room's designated gangways, to its doors and along
 * its walls (lib/auto-fill, FILL_AISLE_RULE). The circulation scale calls any
 * gap under 0.9 m tight, so by the scale alone every room the planner had just
 * laid was sent back to be opened up. (By the scale's own measure the
 * planner's rounds of ten stand 0.65 m apart: the spacing is a floor, not a
 * figure to match.)
 *
 * Both must hold. The gap is at least that spacing; and the planner's own
 * review of the layout, the one that goes to the venue with it
 * (lib/gangway-review-record), finds no gangway under its guidance. With a
 * pinch on any gangway nothing is excused, and every tight gap is said as it
 * always was: a way to a door is never made quiet by this. Where the room's
 * size is not known the review cannot be asked, and nothing is excused.
 */
function laidAsThePlannerLays(
  circulation: Pick<CirculationReport, "tightestGapM" | "band">,
  items: readonly PlacedItem[],
  room: SpaceDimensions | null,
  recordedRoom: string | null,
): boolean {
  if (circulation.band !== "tight" || circulation.tightestGapM === null || room === null) return false;
  if (circulation.tightestGapM < LAID_CLEARANCE_M - LAID_CLEARANCE_EPSILON_M) return false;
  return gangwaysPass(items, room, recordedRoom);
}

/** How long the page may stay busy before the design is worked out anyway. */
const WARM_WITHIN_MS = 2000;
/** The wait where the browser has no idle callback to ask (Safari before 17). */
const WARM_WITHOUT_IDLE_MS = 200;
const NOTHING_PLACED: readonly PlacedItem[] = [];

/**
 * Asks for the room's gangway design to be worked out when the page is next
 * idle, and returns what calls that off. The planner keeps the design by the
 * room (lib/auto-fill designatedGangways), and Lay out and the review both
 * read it, so working it out here takes it off the frame in which a planner
 * first lays the room out. It reviews an empty floor, where the design is
 * all there is to work out. It answers for no layout: the review of a real
 * one is still asked when that layout comes. `recordedRoom` is the door
 * store's (the recorded room whose survey the open room is), as for the review.
 */
export function warmGangwayDesignWhenIdle(room: SpaceDimensions, recordedRoom: string | null): () => void {
  const warm = (): void => {
    layoutGangwayReview(NOTHING_PLACED, room, recordedRoom, null);
  };
  if (typeof requestIdleCallback === "function" && typeof cancelIdleCallback === "function") {
    const asked = requestIdleCallback(warm, { timeout: WARM_WITHIN_MS });
    return () => {
      cancelIdleCallback(asked);
    };
  }
  const timer = setTimeout(warm, WARM_WITHOUT_IDLE_MS);
  return () => {
    clearTimeout(timer);
  };
}

/**
 * Whether the narrowest gap is one to open up: every gap the circulation
 * scale calls blocked, and every one it calls tight unless it is no more than
 * the planner's own spacing (RoomFacts.aisles.asLaid). The planner does not
 * send someone back to undo what it has just done for them, nor hold a piece
 * set by hand to more than it asks of itself.
 */
export function gapToOpenUp(aisles: RoomFacts["aisles"]): boolean {
  if (aisles.band === "blocked") return true;
  return aisles.band === "tight" && !aisles.asLaid;
}

function everyTableDressed(items: readonly PlacedItem[]): boolean {
  let tables = 0;
  for (const item of items) {
    if (!isSceneFurniturePlacement(item)) continue;
    const catalogue = getCatalogueItem(item.catalogueItemId);
    if (catalogue === undefined || !isDiningTableItem(catalogue)) continue;
    tables += 1;
    if (effectiveTableLinenStyle(catalogue, item) === null) return false;
  }
  return tables > 0;
}

/** Everything the status line, the steps and the next move read, from the room as it stands. */
export function roomFacts(input: {
  readonly items: readonly PlacedItem[];
  readonly guests: number | null;
  /** The space's slug, for the venue's published limit. */
  readonly roomSlug: string | null;
  readonly doorSpaces: readonly DoorClearSpace[] | null;
  /** The recorded room whose survey the open room is, as the door store keeps it (its exits and walls for the gangway review); null for any other. */
  readonly recordedRoom: string | null;
  readonly kind: PlannerEventKind | null;
  /** The room's size as the planner's room store holds it (render space); null where it is not known. */
  readonly room: SpaceDimensions | null;
}): RoomFacts {
  const blockers = input.doorSpaces === null || input.doorSpaces.length === 0 ? null : doorBlockers(input.items, input.doorSpaces);
  const circulation = placedItemsCirculation(input.items);
  return {
    plane: planeFacts({ items: input.items, guests: input.guests, roomSlug: input.roomSlug }),
    counts: floorCounts(input.items),
    doors: blockers === null || input.doorSpaces === null ? null : { blockers, line: doorBlockedLine(blockers, input.doorSpaces) },
    aisles: {
      tightestGapM: circulation.tightestGapM,
      tightestPair: circulation.tightestPair,
      band: circulation.band,
      asLaid: laidAsThePlannerLays(circulation, input.items, input.room, input.recordedRoom),
    },
    dressed: everyTableDressed(input.items),
    kind: input.kind,
  };
}

function metres(value: number): string {
  return `${(Math.floor(value * 10) / 10).toFixed(1)} m`;
}

/** The status line's first words: the seats against the guests. */
export interface SeatLine {
  /** "80 of 120 seated", or "10 seats placed" while no guest count is known. */
  readonly text: string;
  /** More seats are placed than the venue publishes for this room. */
  readonly attention: boolean;
  /** The sentence behind an attention, or null. */
  readonly detail: string | null;
}

export function seatLine(plane: PlaneFacts): SeatLine {
  if (plane.guests === null || plane.guests === 0) {
    return { text: `${countLabel(plane.seats, "seat")} placed`, attention: false, detail: null };
  }
  const text = `${String(plane.seats)} of ${String(plane.guests)} seated`;
  if (plane.standing === "over" && plane.limit !== null) {
    return {
      text,
      attention: true,
      detail: `The venue publishes ${String(plane.limit)} for a ${plane.format} in this room, and ${String(plane.seats)} seats are placed. Ask the events team about a larger number.`,
    };
  }
  return { text, attention: false, detail: null };
}

export type RoomStatusId = "doors" | "aisles";

/** One fact after the seats on the status line. */
export interface RoomStatus {
  readonly id: RoomStatusId;
  /** The words on the line: "Doors clear", "1 door blocked", "Narrowest aisle 1.4 m". */
  readonly text: string;
  /** Something to look at: said in the accent, and a press chooses the pieces concerned. */
  readonly attention: boolean;
  /** One plain sentence saying what it is reading. */
  readonly detail: string;
}

function doorsStatus(doors: NonNullable<RoomFacts["doors"]>): RoomStatus {
  if (doors.blockers.length === 0) {
    return { id: "doors", text: "Doors clear", attention: false, detail: "Nothing stands in front of a door." };
  }
  const blocked = new Set(doors.blockers.flatMap((blocker) => blocker.doors)).size;
  return { id: "doors", text: `${countLabel(Math.max(1, blocked), "door")} blocked`, attention: true, detail: doors.line };
}

function aislesStatus(aisles: RoomFacts["aisles"]): RoomStatus | null {
  if (aisles.tightestGapM === null) return null;
  const gap = metres(aisles.tightestGapM);
  if (gapToOpenUp(aisles)) {
    const pair = aisles.tightestPair;
    const where = pair === null ? "" : `, between ${pair.aLabel} and ${pair.bLabel}`;
    return { id: "aisles", text: `Narrowest aisle ${gap}`, attention: true, detail: `The narrowest gap is ${gap}${where}.` };
  }
  return { id: "aisles", text: `Narrowest aisle ${gap}`, attention: false, detail: `The narrowest gap between pieces is ${gap}.` };
}

/**
 * What the status line says after the seats, in its fixed order: the doors,
 * where the room's are recorded, and the narrowest aisle once two pieces stand.
 */
export function roomStatus(facts: RoomFacts): readonly RoomStatus[] {
  const said: RoomStatus[] = [];
  if (facts.doors !== null) said.push(doorsStatus(facts.doors));
  const aisles = aislesStatus(facts.aisles);
  if (aisles !== null) said.push(aisles);
  return said;
}
