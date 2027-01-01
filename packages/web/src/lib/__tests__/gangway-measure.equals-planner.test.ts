import { GANGWAY_GUIDANCE, GRAND_HALL_FLOOR, GRAND_HALL_GANGWAYS, grandHallGangways, type GangwayPiece } from "@omnitwin/types/gangway-measure";
import type { GangwayReviewItem } from "@omnitwin/types";
import { describe, expect, it } from "vitest";
import { GRAND_HALL_RENDER_DIMENSIONS } from "../../constants/scale.js";
import { FILL_AISLE_RULE, GRAND_HALL_WALL_NAMES, designatedGangways, grandHallExits } from "../auto-fill.js";
import { CATALOGUE_ITEMS } from "../catalogue.js";
import { GRAND_HALL_DOOR_CLEAR_SPACES, doorKeepOuts } from "../door-clear-spaces.js";
import { layoutGangwayReview } from "../gangway-review-record.js";
import { createPlacedItem, type PlacedItem } from "../placement.js";
import { cardParamsFor, stampSetup, type CardId } from "../setup-cards.js";

// ---------------------------------------------------------------------------
// A layout sent from the new planner has its narrow gangways worked out by the
// platform (@omnitwin/types gangway-measure), one sent from this planner by
// this planner's page. The venue reads both in one place, so both must find
// the same. The platform's figures for the hall are written down there; this
// holds them to what the planner works out, and goes red when either changes
// alone.
// ---------------------------------------------------------------------------

const HALL = GRAND_HALL_RENDER_DIMENSIONS;

/** The placed pieces as the rows that a plan of either planner is stored as. */
const rowsOf = (placed: readonly PlacedItem[]): GangwayPiece[] => placed.map((piece) => ({
  id: piece.id, assetDefinitionId: piece.catalogueItemId, positionX: piece.x, positionZ: piece.z,
  rotationY: piece.rotationY, scale: piece.scale ?? 1,
  metadata: { groupId: piece.groupId, ...(piece.label === undefined ? {} : { displayLabel: piece.label }) },
}));

const byThePlanner = (placed: readonly PlacedItem[]): readonly GangwayReviewItem[] => layoutGangwayReview(placed, HALL, "grand-hall", null).items;

/** Numbers of one seed, 0 up to 1 (mulberry32), so that a layout that differs is found again. */
function numbersOf(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

/** The items by their ids, their figures to a millionth of a metre: the two add up in another order, and two gaps of one width may stand either way round. */
const sameOf = (items: readonly GangwayReviewItem[]): unknown[] => [...items].sort((one, other) => (one.id < other.id ? -1 : 1)).map((item) => {
  const near = (figure: number): number => Math.round(figure * 1e6) / 1e6 + 0;
  if (item.location.kind !== "polygon") throw new Error("a gangway's stretch is a piece of floor");
  return { ...item, widthM: near(item.widthM), location: item.location.points.map(({ x, z }) => [near(x), near(z)]) };
});

const SETUPS: readonly CardId[] = ["round", "long-table", "top-table", "dance-floor"];

/** A made-up layout: up to fourteen setups and pieces of the whole catalogue, most near a wall, turned and sized as people leave them, some named, some past the wall. */
function layoutOf(seed: number): readonly PlacedItem[] {
  const next = numbersOf(seed);
  const pick = <T,>(from: readonly T[]): T => {
    const [one] = from.slice(Math.floor(next() * from.length));
    return one as T;
  };
  let made = 0;
  const newId = (): string => { made += 1; return `piece-${String(seed)}-${String(made)}`; };
  const across = (size: number): number => (next() < 0.6 ? (next() < 0.5 ? -1 : 1) * (size / 2 - next() * 3) : (next() - 0.5) * (size + 0.6));
  const turn = (): number => pick([0, 0, Math.PI / 2, Math.PI, Math.PI / 4, next() * 7 - 3.5]);
  return Array.from({ length: 1 + Math.floor(next() * 14) }, (_, index) => {
    const at = { x: across(HALL.width), z: across(HALL.length) };
    const params = next() < 0.6 ? cardParamsFor(pick(SETUPS)) : null;
    const placed = params === null
      ? [createPlacedItem(pick(CATALOGUE_ITEMS).id, at.x, at.z, turn(), null, 0, newId())]
      : stampSetup(params, at, turn(), newId);
    const scale = next() < 0.15 ? 0.5 + next() : undefined;
    const name = pick([undefined, undefined, `Table ${String(index + 1)}`, "  Top table ", " "]);
    return placed.map((piece, place) => ({ ...piece, ...(scale === undefined ? {} : { scale }), ...(place > 0 || name === undefined ? {} : { label: name }) }));
  }).flat();
}

describe("the gangways of a sent plan", () => {
  it("are those that this planner's own fill leaves, along the walls that its staff name, in the room it draws", () => {
    expect([HALL.width, HALL.length]).toEqual([GRAND_HALL_FLOOR.widthM, GRAND_HALL_FLOOR.lengthM]);
    const designed = designatedGangways(HALL.width, HALL.length, grandHallExits(), FILL_AISLE_RULE, doorKeepOuts(GRAND_HALL_DOOR_CLEAR_SPACES));
    expect(designed?.bands.map(({ side }) => (side === null ? { along: "spine", name: "the middle" } : { along: side, name: GRAND_HALL_WALL_NAMES[side] }))).toEqual(GRAND_HALL_GANGWAYS);
    // The middle one runs the room's whole length down its centre line, as wide as the guidance.
    expect(designed?.bands.find(({ side }) => side === null)?.rect).toEqual({ cx: 0, cz: 0, width: HALL.width, depth: GANGWAY_GUIDANCE.thresholdM });
    expect(GANGWAY_GUIDANCE).toEqual({ thresholdM: FILL_AISLE_RULE.gangwayM, source: FILL_AISLE_RULE.source });
  });

  it("are found the same as this planner finds them, in every made-up layout: which, how wide, where, between what and by which pieces", () => {
    const seen = { items: 0, layouts: 0, gangways: new Set<string>(), named: new Set<string>() };
    for (let seed = 1; seed <= 600; seed += 1) {
      const placed = layoutOf(seed);
      const mine = byThePlanner(placed);
      const { items: platforms, ...more } = grandHallGangways(rowsOf(placed));
      expect(sameOf(platforms), `layout ${String(seed)}`).toEqual(sameOf(mine));
      // The whole list, and not the part of it that the platform's limits leave.
      expect(more).toEqual({});
      expect(platforms.map((item) => item.widthM)).toEqual(platforms.map((item) => item.widthM).sort((one, other) => one - other));
      seen.layouts += mine.length === 0 ? 0 : 1;
      seen.items += mine.length;
      for (const item of mine) { seen.gangways.add(item.gangway); seen.named.add((item.sides[1] ?? "").replace(/\d+/u, "N")); }
    }
    // The made-up layouts are of the kind this is about: many are narrow somewhere, along every wall, by every sort of piece.
    expect(seen.layouts).toBeGreaterThan(300);
    expect([...seen.gangways].sort()).toEqual(GRAND_HALL_GANGWAYS.map(({ name }) => name).sort());
    for (const name of ["Table N's chairs", "Top table's chairs", "the round's chairs", "the trestle's chairs", "a chair", "the stage", "the dance floor", "Table N"]) expect(seen.named, name).toContain(name);
  });
});
