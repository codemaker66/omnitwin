// Two pieces overlap where they stand on the same floor, not where the upright boxes round them do (T-1028).
// The truth here is none of lib/placement's: each piece's corners are put on the floor by three.js, as the
// room draws them, and the floor two pieces share is cut out corner by corner and measured.
import { describe, expect, it } from "vitest";
import { Object3D, Vector3 } from "three";
import { GRAND_HALL_RENDER_DIMENSIONS } from "../../constants/scale.js";
import { getCatalogueItemBySlug, type CatalogueItem } from "../catalogue.js";
import { computeChairBrushSummary } from "../chair-brush.js";
import { createGhostWorld, judgeGhost } from "../ghost-truth.js";
import {
  createPlacedItem,
  createPlacementOverlapIndex,
  getPlacementViolations,
  hasPlacementViolation,
  placementBodiesOverlap,
  placementBody,
  PLACEMENT_TOUCH,
  widenedBody,
  type PlacedItem,
} from "../placement.js";

function itemOf(slug: string): CatalogueItem {
  const item = getCatalogueItemBySlug(slug);
  if (item === undefined) throw new Error(`no ${slug} in the catalogue`);
  return item;
}
const CHAIR = itemOf("burgess-turini-18-3");
const TRESTLE = itemOf("trestle-6ft");
const ROUND = itemOf("round-table-6ft-white");
const DEGREE = Math.PI / 180;

interface Pose { readonly item: CatalogueItem; readonly x: number; readonly z: number; readonly rotationY: number; readonly scale?: number }
type Corner = readonly [x: number, z: number];

/** A piece's four corners on the floor as three.js turns it, its sides taken in by `less`. */
function corners({ item, x, z, rotationY, scale = 1 }: Pose, less = 0): readonly Corner[] {
  const object = new Object3D();
  object.position.set(x, 0, z);
  object.rotation.y = rotationY;
  object.updateMatrixWorld();
  const [w, d] = [(item.width * scale) / 2 - less, (item.depth * scale) / 2 - less];
  return ([[-w, -d], [w, -d], [w, d], [-w, d]] as const).map(([u, v]) => {
    const point = new Vector3(u, 0, v).applyMatrix4(object.matrixWorld);
    return [point.x, point.z] as const;
  });
}

/** The floor two convex shapes share, in square metres: the first cut along each side of the second. */
function sharedFloor(first: readonly Corner[], second: readonly Corner[]): number {
  let left = [...first];
  for (const [index, [ax, az]] of second.entries()) {
    const [bx, bz] = second[(index + 1) % second.length] ?? [ax, az];
    const side = ([x, z]: Corner): number => (bx - ax) * (z - az) - (bz - az) * (x - ax);
    const kept: Corner[] = [];
    for (const [at, here] of left.entries()) {
      const next = left[(at + 1) % left.length] ?? here;
      const [from, to] = [side(here), side(next)];
      if (from >= 0) kept.push(here);
      if ((from > 0 && to < 0) || (from < 0 && to > 0)) {
        const share = from / (from - to);
        kept.push([here[0] + (next[0] - here[0]) * share, here[1] + (next[1] - here[1]) * share]);
      }
    }
    left = kept;
  }
  return Math.abs(left.reduce((sum, [x, z], index) => {
    const [nextX, nextZ] = left[(index + 1) % left.length] ?? [x, z];
    return sum + x * nextZ - nextX * z;
  }, 0)) / 2;
}

const bodyOf = ({ item, x, z, rotationY, scale }: Pose): ReturnType<typeof placementBody> => placementBody(x, z, item, rotationY, 0, scale);
const placed = ({ item, x, z, rotationY }: Pose, id: string): PlacedItem => createPlacedItem(item.id, x, z, rotationY, null, 0, id);

/** mulberry32: small, fast, the same every run. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("a tidy slanted row", () => {
  it.each([15, 30, 45, 60, 75, -30, 120, 200])("of chairs brushed at %s degrees has no chair in another's way", (degrees) => {
    const turn = degrees * DEGREE;
    // Along the chairs' own side, as a hand draws a row: 4 m of it.
    const row = computeChairBrushSummary(CHAIR, 0, 0, 4 * Math.cos(turn), -4 * Math.sin(turn), turn).points
      .map((point, index) => createPlacedItem(CHAIR.id, point.x, point.z, point.rotationY, null, 0, `chair-${String(index)}`));
    expect(row.length).toBeGreaterThan(6);
    for (const chair of row) {
      expect(getPlacementViolations(chair.x, chair.z, CHAIR, chair.rotationY, row, new Set([chair.id]), 0, GRAND_HALL_RENDER_DIMENSIONS)).toEqual([]);
    }
  });

  it("is still in the way where a chair really stands in it", () => {
    const first = placed({ item: CHAIR, x: 0, z: 0, rotationY: 30 * DEGREE }, "first");
    // Two thirds of a chair's width along the row.
    const [x, z] = [0.28 * Math.cos(30 * DEGREE), -0.28 * Math.sin(30 * DEGREE)];
    expect(getPlacementViolations(x, z, CHAIR, 30 * DEGREE, [first], new Set(), 0, GRAND_HALL_RENDER_DIMENSIONS).map((violation) => violation.itemId)).toEqual(["first"]);
  });

  it("takes a piece from the card beside a slanted one, and refuses it on top", () => {
    const world = createGhostWorld([placed({ item: TRESTLE, x: 0, z: 0, rotationY: 45 * DEGREE }, "table")], GRAND_HALL_RENDER_DIMENSIONS);
    // Off the table's long side, inside the upright box round it.
    const beside: Pose = { item: CHAIR, x: 0.55, z: 0.55, rotationY: 45 * DEGREE };
    expect(sharedFloor(corners(beside), corners({ item: TRESTLE, x: 0, z: 0, rotationY: 45 * DEGREE }))).toBe(0);
    expect(judgeGhost([placed(beside, "ghost")], world).state).toBe("fits");
    expect(judgeGhost([placed({ ...beside, x: 0.1, z: 0.1 }, "ghost")], world)).toMatchObject({ state: "refused", blockingIds: ["table"] });
  });

  it("pushes a piece a few centimetres into a slanted one clear of it, and says the true depth of one it refuses", () => {
    const table: Pose = { item: TRESTLE, x: 0, z: 0, rotationY: 45 * DEGREE };
    const world = createGhostWorld([placed(table, "table")], GRAND_HALL_RENDER_DIMENSIONS);
    // Straight off the table's long side, a chair touches it at half the table's depth and half its own.
    const touching = (TRESTLE.depth + CHAIR.depth) / 2;
    const into = (depth: number): Pose => ({ item: CHAIR, x: (touching - depth) * Math.SQRT1_2, z: (touching - depth) * Math.SQRT1_2, rotationY: 45 * DEGREE });

    const near = judgeGhost([placed(into(0.05), "ghost")], world);
    expect(near.state).toBe("pushed");
    const pushed: Pose = { ...into(0.05), x: into(0.05).x + near.dx, z: into(0.05).z + near.dz };
    expect(sharedFloor(corners(pushed, PLACEMENT_TOUCH), corners(table, PLACEMENT_TOUCH))).toBe(0);
    // No further than the way out along one of the room's walls: 5 cm across the slant is 7.1 cm along it.
    expect(near.pushedM).toBeLessThan(0.0708);

    // Once refused, a piece must stand 2 cm clear of the slanted one before it fits again.
    expect(judgeGhost([placed(into(-0.01), "ghost")], world, { previous: "refused" }).state).toBe("refused");
    expect(judgeGhost([placed(into(-0.03), "ghost")], world, { previous: "refused" }).state).toBe("fits");

    const deep = judgeGhost([placed(into(0.3), "ghost")], world);
    expect(deep.state).toBe("refused");
    expect(deep.obstacle?.depthM).toBeCloseTo(0.3, 6);
  });
});

describe("two pieces, whichever way each is turned", () => {
  it("overlap exactly where they share floor, whichever is asked first", () => {
    const random = seeded(1028);
    const wrong: string[] = [];
    let overlapping = 0;
    let onlyBoxes = 0;
    for (let index = 0; index < 20_000; index += 1) {
      const pose = (item: CatalogueItem, reach: number): Pose => ({
        item, x: (random() - 0.5) * reach, z: (random() - 0.5) * reach,
        // Whole steps of Q and E, or any turn at all.
        rotationY: random() < 0.5 ? Math.round(random() * 48 - 24) * 15 * DEGREE : random() * 4 * Math.PI - 2 * Math.PI,
        scale: random() < 0.7 ? 1 : 0.6 + random(),
      });
      const a = pose(random() < 0.5 ? CHAIR : TRESTLE, 2.4);
      const b = pose(random() < 0.5 ? CHAIR : TRESTLE, 2.4);
      const said = placementBodiesOverlap(bodyOf(a), bodyOf(b));
      if (said !== placementBodiesOverlap(bodyOf(b), bodyOf(a))) wrong.push(`${String(index)}: the order asked in decides`);
      // Within the 1 mm two pieces may touch by, nobody can say: both pieces a millimetre smaller must share floor, or the pieces as they are none.
      const surely = sharedFloor(corners(a, PLACEMENT_TOUCH), corners(b, PLACEMENT_TOUCH)) > 1e-9;
      const possibly = sharedFloor(corners(a), corners(b)) > 0;
      if (surely && !said) wrong.push(`${String(index)}: share floor, called apart`);
      if (!possibly && said) wrong.push(`${String(index)}: apart, called overlapping`);
      if (said) overlapping += 1;
      const [boxA, boxB] = [bodyOf(a), bodyOf(b)];
      if (!said && Math.abs(boxA.x - boxB.x) < boxA.halfW + boxB.halfW && Math.abs(boxA.z - boxB.z) < boxA.halfD + boxB.halfD) onlyBoxes += 1;
    }
    expect({ wrong: wrong.length, first: wrong.slice(0, 3) }).toEqual({ wrong: 0, first: [] });
    expect(overlapping).toBeGreaterThan(2000);
    // The case the upright boxes got wrong is common, not a corner.
    expect(onlyBoxes).toBeGreaterThan(1000);
  });

  it("are judged as they always were at every quarter turn", () => {
    const random = seeded(4);
    for (let index = 0; index < 5000; index += 1) {
      const quarter = (): number => Math.round(random() * 8 - 4) * (Math.PI / 2);
      const a: Pose = { item: CHAIR, x: random() * 2, z: random() * 2, rotationY: quarter() };
      const b: Pose = { item: TRESTLE, x: random() * 2, z: random() * 2, rotationY: quarter() };
      const [one, two] = [bodyOf(a), bodyOf(b)];
      expect([one.slant, two.slant]).toEqual([null, null]);
      expect(placementBodiesOverlap(one, two)).toBe(
        Math.abs(one.x - two.x) < one.halfW + two.halfW - PLACEMENT_TOUCH && Math.abs(one.z - two.z) < one.halfD + two.halfD - PLACEMENT_TOUCH,
      );
    }
  });

  it("lets a round stand beside another whichever way it is turned", () => {
    const beside = ROUND.width + 0.05;
    for (let degrees = 0; degrees < 360; degrees += 15) {
      const turned = bodyOf({ item: ROUND, x: 0, z: 0, rotationY: degrees * DEGREE });
      expect(placementBodiesOverlap(turned, bodyOf({ item: ROUND, x: beside, z: 0, rotationY: 0 })), `${String(degrees)} degrees`).toBe(false);
      expect(placementBodiesOverlap(turned, bodyOf({ item: ROUND, x: ROUND.width - 0.05, z: 0, rotationY: 0 })), `${String(degrees)} degrees`).toBe(true);
    }
  });

  it("are found by the layout-wide index as by asking each pair", () => {
    const random = seeded(77);
    const layout = Array.from({ length: 160 }, (_, index) => placed({
      item: index % 3 === 0 ? TRESTLE : CHAIR, x: random() * 12 - 6, z: random() * 8 - 4, rotationY: Math.round(random() * 24) * 15 * DEGREE,
    }, `piece-${String(index)}`));
    const index = createPlacementOverlapIndex(layout);
    let inTheWay = 0;
    for (const one of layout) {
      const item = one.catalogueItemId === TRESTLE.id ? TRESTLE : CHAIR;
      const own = new Set([one.id]);
      const direct = getPlacementViolations(one.x, one.z, item, one.rotationY, layout, own, 0, GRAND_HALL_RENDER_DIMENSIONS).length > 0;
      expect(hasPlacementViolation(one.x, one.z, item, one.rotationY, index, own, 0, GRAND_HALL_RENDER_DIMENSIONS)).toBe(direct);
      if (direct) inTheWay += 1;
    }
    expect(inTheWay).toBeGreaterThan(20);
    expect(inTheWay).toBeLessThan(160);
  });
});

describe("a body widened on every side", () => {
  it.each([0, 15, 30, 45, 90, 135])("at %s degrees is the body of a piece that much larger", (degrees) => {
    const pose: Pose = { item: TRESTLE, x: 1, z: 2, rotationY: degrees * DEGREE };
    const larger = { ...TRESTLE, width: TRESTLE.width + 0.04, depth: TRESTLE.depth + 0.04 };
    const widened = widenedBody(bodyOf(pose), 0.02);
    const expected = bodyOf({ ...pose, item: larger });
    expect(widened.halfW).toBeCloseTo(expected.halfW, 12);
    expect(widened.halfD).toBeCloseTo(expected.halfD, 12);
    expect(widened.slant?.halfW ?? null).toEqual(expected.slant === null ? null : expect.closeTo(expected.slant.halfW, 12));
    expect(widened.slant?.halfD ?? null).toEqual(expected.slant === null ? null : expect.closeTo(expected.slant.halfD, 12));
  });
});
