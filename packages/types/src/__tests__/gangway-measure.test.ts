import { describe, expect, it } from "vitest";
import { CANONICAL_ASSETS, getCanonicalAssetById } from "../asset-catalogue.js";
import { GANGWAY_LIMITS, GRAND_HALL_FLOOR, grandHallGangways, type GangwayPiece } from "../gangway-measure.js";
import { GangwayReviewSchema } from "../gangway-review.js";

// ---------------------------------------------------------------------------
// The narrow gangways of a plan that is sent, a few of them reckoned by hand.
// That they are the ones the older planner finds, in every layout, is held by
// packages/web/src/lib/__tests__/gangway-measure.equals-planner.test.ts.
// ---------------------------------------------------------------------------

const ROUND = "aec69e97-d577-5931-ba13-8258dbdd9050"; // six feet across, in a white cloth: 1.83 m
const CHAIR = "ea8b110e-b4a6-5185-8ee3-932d77508721"; // 0.43 m wide, 0.41 m deep
const TRESTLE = CANONICAL_ASSETS.find(({ slug }) => slug === "trestle-6ft")?.id ?? "";
const PLATFORM = "dec6b24b-d72c-5e5e-a883-cc9deed2f322";
const [HALF_WIDTH, HALF_LENGTH] = [GRAND_HALL_FLOOR.widthM / 2, GRAND_HALL_FLOOR.lengthM / 2];
const HALF_A_TABLE = 0.915;

const piece = (id: string, assetDefinitionId: string, positionX: number, positionZ: number, more: Partial<GangwayPiece> = {}): GangwayPiece =>
  ({ id, assetDefinitionId, positionX, positionZ, rotationY: 0, scale: 1, metadata: null, ...more });
const inGroup = (groupId: string, displayLabel?: string): Pick<GangwayPiece, "metadata"> => ({ metadata: { groupId, ...(displayLabel === undefined ? {} : { displayLabel }) } });
const told = (rows: readonly GangwayPiece[]) => grandHallGangways(rows).items.map(({ gangway, widthM, sides, pieceIds }) => [gangway, Math.round(widthM * 1000) / 1000, sides, pieceIds]);

describe("the gangways that a layout narrows in the Grand Hall", () => {
  it("a table by the doors leaves less than the guidance, and is told with its chairs as one, by the piece that is nearest", () => {
    const at = HALF_LENGTH - HALF_A_TABLE - 1;
    const rows = [
      piece("table", ROUND, 0, at, inGroup("g1", "Table 4")),
      piece("near", CHAIR, 0, at + HALF_A_TABLE + 0.1, inGroup("g1")),
      piece("far", CHAIR, 0, at - HALF_A_TABLE - 0.3, inGroup("g1")),
    ];
    expect(told(rows)).toEqual([["the door wall", 0.695, ["the door wall", "Table 4's chairs"], ["table", "near"]]]);
    const { items: [item] } = grandHallGangways(rows);
    expect(item).toMatchObject({ id: "gangway:zMax:g1+wall:zMax", status: "open", guidance: { thresholdM: 1.1 } });
    // The stretch beside the table, as wide as the guidance, from the wall.
    if (item?.location.kind !== "polygon") throw new Error("a gangway's stretch is a piece of floor");
    expect(item.location.points.map(({ x, z }) => [Math.round(x * 1000) / 1000, Math.round(z * 1000) / 1000])).toEqual([[-0.915, 4.195], [0.915, 4.195], [0.915, 5.295], [-0.915, 5.295]]);
    expect(GangwayReviewSchema.parse(grandHallGangways(rows))).toEqual(grandHallGangways(rows));
    expect(grandHallGangways(rows)).not.toHaveProperty("hasMore");
  });

  it("what leaves the guidance or more is none, and neither is what stands by the windows or at the far end", () => {
    expect(told([piece("a", ROUND, 0, HALF_LENGTH - HALF_A_TABLE - 1.1)])).toEqual([]);
    expect(told([piece("a", ROUND, 0, -HALF_LENGTH + HALF_A_TABLE), piece("b", ROUND, HALF_WIDTH - HALF_A_TABLE, -3)])).toEqual([]);
    expect(told([])).toEqual([]);
    expect(told([piece("a", ROUND, -HALF_WIDTH + HALF_A_TABLE + 0.4, -3)])).toEqual([["the fireplace wall", 0.4, ["the fireplace wall", "the round"], ["a"]]]);
  });

  it("two tables that face each other over the middle are one, and one that stands in it alone is none", () => {
    const rows = [piece("a", ROUND, 0, -HALF_A_TABLE - 0.4, inGroup("g1", "Table 1")), piece("b", ROUND, 0, HALF_A_TABLE + 0.3, inGroup("g2", "Table 2"))];
    expect(told(rows)).toEqual([["the middle", 0.7, ["Table 1", "Table 2"], ["a", "b"]]]);
    expect(grandHallGangways(rows).items[0]?.id).toBe("gangway:spine:g1+g2");
    expect(told([piece("a", ROUND, 0, 0)])).toEqual([]);
    // Side by side and not across: nobody walks between them down the middle.
    expect(told([piece("a", ROUND, -1.2, -1), piece("b", ROUND, 1.2, -1)])).toEqual([]);
  });

  it("a stack is one piece, a cloth and a place setting are none, and what nobody knows is passed over", () => {
    const at = HALF_LENGTH - 0.5;
    expect(told([piece("base", CHAIR, 0, at), piece("upon it", CHAIR, 0, at, { metadata: { stackBaseId: "base", stackLevel: 1 } })]))
      .toEqual([["the door wall", 0.295, ["the door wall", "a chair"], ["base"]]]);
    const laid = CANONICAL_ASSETS.filter(({ slug }) => ["black-table-cloth", "white-table-cloth", "dinner-place-setting"].includes(slug));
    expect(laid).toHaveLength(3);
    expect(told(laid.map(({ id }) => piece(id, id, 0, at)))).toEqual([]);
    expect(told([piece("x", "99999999-9999-4999-8999-999999999999", 0, at)])).toEqual([]);
  });

  it("what reaches past the wall leaves nothing, and its stretch ends with the room", () => {
    const { items: [item] } = grandHallGangways([piece("stage", PLATFORM, -HALF_WIDTH, HALF_LENGTH)]);
    expect(getCanonicalAssetById(PLATFORM)?.category).toBe("stage");
    expect(item).toMatchObject({ widthM: 0, sides: [expect.any(String), "the stage"] });
    if (item?.location.kind !== "polygon") throw new Error("a gangway's stretch is a piece of floor");
    for (const { x, z } of item.location.points) {
      expect(Math.abs(x)).toBeLessThanOrEqual(HALF_WIDTH + 1e-9);
      expect(Math.abs(z)).toBeLessThanOrEqual(HALF_LENGTH + 1e-9);
    }
  });

  it("a real room is listed whole: 32 round tables of ten, and 396 chairs in rows with no aisle down the middle", () => {
    const tables = Array.from({ length: 32 }, (_, n) => {
      const [x, z, group] = [-8.6 + Math.floor(n / 4) * 2.45, -3.9 + (n % 4) * 2.6, inGroup(`g${String(n)}`, `Table ${String(n + 1)}`)];
      return [piece(`t${String(n)}`, ROUND, x, z, group), ...Array.from({ length: 10 }, (__, c) => {
        const turn = (c / 10) * 2 * Math.PI;
        return piece(`t${String(n)}c${String(c)}`, CHAIR, x + 1.2 * Math.cos(turn), z + 1.2 * Math.sin(turn), { ...group, rotationY: turn });
      })];
    }).flat();
    const rows = Array.from({ length: 396 }, (_, n) => piece(`c${String(n)}`, CHAIR, -9.6 + Math.floor(n / 18) * 0.9, -4.675 + (n % 18) * 0.55, { rotationY: Math.PI / 2 }));
    for (const real of [tables, rows]) {
      const review = grandHallGangways(real);
      expect(review.items.length).toBeGreaterThan(20);
      expect(review).not.toHaveProperty("hasMore");
    }
  });

  it("a room piled as full as a plan may be is measured no further than the limits, the narrowest first, and the list says that there is more", { timeout: 20_000 }, () => {
    // Every table of one half faces every table of the other: 250,000 pairs. Two of them stand closer than the rest.
    const piled = Array.from({ length: 499 }, (_, n) => [piece(`a${String(n)}`, ROUND, n / 1000, -0.95), piece(`b${String(n)}`, ROUND, n / 1000, 0.95)]).flat();
    const closest = [piece("one", ROUND, 5, -HALF_A_TABLE - 0.005), piece("other", ROUND, 5, HALF_A_TABLE)];
    const startedAt = performance.now();
    const { items, hasMore } = grandHallGangways([...piled, ...closest]);
    // Without the limits this took most of a minute, and everybody else waited for it.
    expect(performance.now() - startedAt).toBeLessThan(10_000);
    expect([items.length, hasMore]).toEqual([GANGWAY_LIMITS.items, true]);
    expect(items[0]?.pieceIds).toEqual(["one", "other"]);
    expect(items.map(({ widthM }) => widthM)).toEqual(items.map(({ widthM }) => widthM).sort((a, b) => a - b));
    expect(JSON.stringify(GangwayReviewSchema.parse({ items, hasMore })).length).toBeLessThan(300_000);
    // Along a wall there are no pairs, and the list has the same end.
    const byTheDoors = grandHallGangways(Array.from({ length: 1000 }, (_, n) => piece(`c${String(n)}`, CHAIR, n / 1000, 4.9)));
    expect([byTheDoors.items.length, byTheDoors.hasMore]).toEqual([GANGWAY_LIMITS.items, true]);
  });

  it("in a crowded room the blocked place is listed before three hundred that are not, and with its own width", () => {
    // Two heaps of round tables set corner to corner: the boxes round them touch, and 0.74 m of floor lies between them.
    const heaps = (groups: readonly [object, object]): GangwayPiece[] => Array.from({ length: 33 }, (_, n) => [
      piece(`a${String(n)}`, ROUND, -4 - n / 10_000, -0.9, groups[0]), piece(`b${String(n)}`, ROUND, -2.18 - n / 10_000, 0.92, groups[1]),
    ]).flat();
    const touching = (groups: readonly [object, object]): GangwayPiece[] => [piece("one", ROUND, 5, -HALF_A_TABLE, groups[0]), piece("other", ROUND, 5, HALF_A_TABLE, groups[1])];
    const apart = grandHallGangways([...heaps([{}, {}]), ...touching([{}, {}])]);
    expect([apart.items.length, apart.hasMore, apart.items[0]?.pieceIds]).toEqual([GANGWAY_LIMITS.items, true, ["one", "other"]]);
    expect(apart.items[0]?.widthM).toBeCloseTo(0, 6);
    expect(apart.items[1]?.widthM).toBeCloseTo(0.742, 2);
    // As two groups they are one place, and it is as narrow as where they touch.
    const two = [inGroup("g1"), inGroup("g2")] as const;
    const together = grandHallGangways([...heaps(two), ...touching(two)]);
    expect([together.items.length, together.hasMore]).toEqual([1, true]);
    expect(together.items[0]?.widthM).toBeCloseTo(0, 6);
  });

  it("what stands wide of each other is not measured, however much of it there is: the list is whole", () => {
    // The boxes round them are within reach of each other, and the tables are not.
    const wide = Array.from({ length: 33 }, (_, n) => [piece(`a${String(n)}`, ROUND, -4 - n / 10_000, -1.3), piece(`b${String(n)}`, ROUND, -1.3 - n / 10_000, 1.3)]).flat();
    const review = grandHallGangways([...wide, piece("one", ROUND, 5, -1.39), piece("other", ROUND, 5, 1.39)]);
    expect(review.items.map(({ widthM, pieceIds }) => [Math.round(widthM * 1000) / 1000, pieceIds])).toEqual([[0.95, ["one", "other"]]]);
    expect(review).not.toHaveProperty("hasMore");

    // Long tables turned, 1.3 m between their long sides: near by their boxes, and by the circles round them.
    const off = ((getCanonicalAssetById(TRESTLE)?.depthM ?? 0) + 1.3) / 2 * Math.SQRT1_2;
    const turned = Array.from({ length: 33 }, (_, n) => [
      piece(`c${String(n)}`, TRESTLE, off - n / 10_000, -off, { rotationY: -Math.PI / 4 }), piece(`d${String(n)}`, TRESTLE, -off - n / 10_000, off, { rotationY: -Math.PI / 4 }),
    ]).flat();
    expect(grandHallGangways(turned)).toEqual({ items: [] });
  });

  it("long tables that stand turned are as near as they are, in a crowded room as in an empty one", () => {
    // End to end on the slant, 0.3 m apart. The boxes round them overlap, and so do the circles.
    const [turn, long] = [Math.PI / 4, getCanonicalAssetById(TRESTLE)?.widthM ?? 0];
    const step = ((long + 0.3) / 2) * Math.SQRT1_2;
    const slanted = [piece("one", TRESTLE, 5 - step, -step, { rotationY: -turn }), piece("other", TRESTLE, 5 + step, step, { rotationY: -turn })];
    const heap = Array.from({ length: 33 }, (_, n) => [piece(`a${String(n)}`, ROUND, -4 - n / 10_000, -1.2), piece(`b${String(n)}`, ROUND, -4 - n / 10_000, 1.2)]).flat();
    for (const rows of [slanted, [...heap, ...slanted]]) {
      const [first] = grandHallGangways(rows).items;
      expect([first?.pieceIds, Math.round((first?.widthM ?? 0) * 1000) / 1000]).toEqual([["one", "other"], 0.3]);
    }
    expect(grandHallGangways([...heap, ...slanted]).hasMore).toBe(true);
  });

  it("the narrowest comes first", () => {
    const by = (gapM: number): number => HALF_LENGTH - HALF_A_TABLE - gapM;
    expect(grandHallGangways([piece("a", ROUND, -6, by(0.9)), piece("b", ROUND, 0, by(0.2)), piece("c", ROUND, 6, by(0.5))]).items.map(({ pieceIds }) => pieceIds[0])).toEqual(["b", "c", "a"]);
  });
});
