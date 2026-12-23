import { describe, expect, it } from "vitest";
import {
  CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE,
  CanonicalJsonValueSchema,
  CanonicalLayoutSnapshotV0Schema,
  canonicalLayoutSnapshotDigest,
  sha256Hex,
  stableCanonicalJson,
  type CanonicalLayoutSnapshotV0,
  type LayoutSnapshotPlacedObject,
} from "../canonical-layout-snapshot.js";
import {
  LAYOUT_VALIDATOR_DIGEST,
  LayoutValidatorContextSchema,
  LayoutValidatorRunSchema,
  layoutValidatorContextDigest,
  runLayoutValidator,
  type LayoutValidatorContext,
  type LayoutValidatorRuleId,
  type LayoutValidatorRun,
  type LayoutValidatorWitness,
} from "../layout-validator.js";
import { storedLayoutCheck } from "./stored-runs/read.js";

// A slanted piece is measured as it stands (T-1027). The room, the sheets and
// the PDFs turn a piece as three.js does. The check's two geometry rules
// turned it the other way, so they answered for its mirror image; a rectangle
// at 0, 90, 180 or 270 degrees looks the same either way.

const CONTEXT: LayoutValidatorContext = {
  policyBundleId: CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE.policyBundle.policyBundleId,
  policyBundleDigest: CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE.policyBundle.policyBundleDigest,
  policyBundleVersion: CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE.policyBundle.policyBundleVersion,
  minPrimaryFurnitureClearanceM: 0.6,
  clearanceWarningMarginM: 0.1,
  pricing: null,
};

interface Point { readonly x: number; readonly z: number }

/** The Grand Hall's 6 ft trestle, in metres. */
const TRESTLE = { widthM: 1.83, depthM: 0.76 };
const HALL: readonly Point[] = [{ x: 0, z: 0 }, { x: 21, z: 0 }, { x: 21, z: 10.5 }, { x: 0, z: 10.5 }];
const radians = (degrees: number): number => (degrees * Math.PI) / 180;
/** As a turn is stored and as the check reads it, to five decimals. */
const stored = (rotationY: number): number => Math.round(rotationY * 1e5) / 1e5;

function table(n: number, at: Point, rotationY: number, size: { readonly widthM: number; readonly depthM: number } = TRESTLE): LayoutSnapshotPlacedObject {
  return {
    objectId: `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`,
    assetDefinition: { assetDefinitionId: "a1ef4d89-7786-5878-bee1-87b3fac28200", category: "table", ...size, heightM: 0.75, seatCount: 6, collisionType: "box" },
    position: { x: at.x, y: 0, z: at.z },
    rotation: { x: 0, y: rotationY, z: 0 },
    scale: 1,
    sortOrder: n,
    groupId: null,
    metadata: null,
  };
}

function layout(objects: readonly LayoutSnapshotPlacedObject[], room: readonly Point[] = HALL): CanonicalLayoutSnapshotV0 {
  return {
    ...CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE,
    guestCount: 0,
    eventMetadata: { ...CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE.eventMetadata, guestCount: 0 },
    venueRuntime: { ...CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE.venueRuntime, floorPlanOutline: room.map(({ x, z }) => ({ x, y: z })) },
    objects: [...objects],
  };
}

function answer(run: LayoutValidatorRun, ruleId: LayoutValidatorRuleId): LayoutValidatorWitness {
  const found = run.witnesses.find((witness) => witness.ruleId === ruleId);
  if (found === undefined) throw new Error(`no answer to ${ruleId}`);
  return found;
}

function gapSaid(objects: readonly LayoutSnapshotPlacedObject[]): { readonly status: string; readonly measuredM: number } {
  const witness = answer(runLayoutValidator(layout(objects), CONTEXT), "layout.primary_furniture_clearance");
  return { status: witness.status, measuredM: Number(witness.facts["measuredM"]) };
}

/** Two trestles turned alike, the second this far across (x) and down (z) from the first. */
function pair(degrees: number, across: number, down: number): { readonly status: string; readonly measuredM: number } {
  const turn = stored(radians(degrees));
  return gapSaid([table(1, { x: 6, z: 5 }, turn), table(2, { x: 6 + across, z: 5 + down }, turn)]);
}

// ---------------------------------------------------------------------------
// The room's own turn and distances, written out here on their own.
// ---------------------------------------------------------------------------

/**
 * A piece's corners as three.js places them: the matrix it composes from the
 * quaternion of a turn about y (Matrix4.compose), column by column.
 */
function cornersInTheRoom(object: LayoutSnapshotPlacedObject): Point[] {
  const qy = Math.sin(object.rotation.y / 2);
  const qw = Math.cos(object.rotation.y / 2);
  const xAxis = { x: 1 - 2 * qy * qy, z: -2 * qw * qy };
  const zAxis = { x: 2 * qw * qy, z: 1 - 2 * qy * qy };
  const w = (object.assetDefinition.widthM * object.scale) / 2;
  const d = (object.assetDefinition.depthM * object.scale) / 2;
  return [[-w, -d], [w, -d], [w, d], [-w, d]].map(([u = 0, v = 0]) => ({
    x: object.position.x + u * xAxis.x + v * zAxis.x,
    z: object.position.z + u * xAxis.z + v * zAxis.z,
  }));
}

function sides(shape: readonly Point[]): readonly (readonly [Point, Point])[] {
  return shape.map((from, index) => [from, shape[(index + 1) % shape.length] ?? from] as const);
}

/** The gap between two convex shapes: none when no side's line parts them, else the shortest corner to side. */
function gapInTheRoom(left: readonly Point[], right: readonly Point[]): number {
  const parted = [...sides(left), ...sides(right)].some(([from, to]) => {
    const along = (point: Point): number => (point.x - from.x) * (to.z - from.z) - (point.z - from.z) * (to.x - from.x);
    const [a, b] = [left.map(along), right.map(along)];
    return Math.max(...a) < Math.min(...b) || Math.max(...b) < Math.min(...a);
  });
  if (!parted) return 0;
  const reach = (corners: readonly Point[], other: readonly Point[]): number[] => corners.flatMap((corner) => sides(other).map(([from, to]) => {
    const length = Math.hypot(to.x - from.x, to.z - from.z);
    const part = Math.min(1, Math.max(0, ((corner.x - from.x) * (to.x - from.x) + (corner.z - from.z) * (to.z - from.z)) / (length * length)));
    return Math.hypot(corner.x - from.x - part * (to.x - from.x), corner.z - from.z - part * (to.z - from.z));
  }));
  return Math.min(...reach(left, right), ...reach(right, left));
}

/** Mulberry32: the same layouts on every run and every machine. */
function generator(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("the layout check measures a slanted piece as it stands", () => {
  it("two trestles turned 45 degrees with 0.008 m between them need more room, and do not pass as 1.08 m", () => {
    expect(pair(45, 1.3, -1.3)).toEqual({ status: "fail", measuredM: 0.008478 });
  });

  it("their mirror image, two trestles with 1.08 m between them, passes", () => {
    expect(pair(45, 1.3, 1.3)).toEqual({ status: "pass", measuredM: 1.078478 });
  });

  it("turned 30 degrees, two that touch need more room and their mirror image has 1.05 m", () => {
    expect(pair(30, 1.2, -1.4)).toEqual({ status: "fail", measuredM: 0 });
    const apart = pair(30, 1.2, 1.4);
    expect(apart.status).toBe("pass");
    expect(apart.measuredM).toBeCloseTo(1.052, 3);
  });

  it("a trestle standing across a slanted wall is outside the room, and one standing along it is inside", () => {
    // The hall with a corner cut off, from 3 m along one wall to 3 m along the next; each trestle's middle is 0.6 m in from the cut.
    const cut: readonly Point[] = [{ x: 3, z: 0 }, { x: 21, z: 0 }, { x: 21, z: 10.5 }, { x: 0, z: 10.5 }, { x: 0, z: 3 }];
    const by = { x: 1.924, z: 1.924 };
    const contained = (degrees: number): LayoutValidatorWitness =>
      answer(runLayoutValidator(layout([table(1, by, stored(radians(degrees)))], cut), CONTEXT), "layout.footprint_containment");
    expect(contained(-45)).toMatchObject({ status: "fail", facts: { outsideObjectCount: 1 }, affectedObjectIds: ["00000000-0000-4000-8000-000000000001"] });
    expect(contained(45)).toMatchObject({ status: "pass", facts: { outsideObjectCount: 0 }, affectedObjectIds: [] });
  });

  it("at 0, 90, 180 and 270 degrees the gap is the one it always said, between two boxes with their sides along the walls", () => {
    const random = generator(0x90);
    let compared = 0;
    for (const degrees of [0, 90, 180, 270, -90, 360]) {
      const [acrossM, downM] = degrees % 180 === 0 ? [TRESTLE.widthM, TRESTLE.depthM] : [TRESTLE.depthM, TRESTLE.widthM];
      for (let round = 0; round < 40; round += 1) {
        const across = Math.round((random() * 6 - 3) * 1000) / 1000;
        const down = Math.round((random() * 6 - 3) * 1000) / 1000;
        const gap = Math.hypot(Math.max(0, Math.abs(across) - acrossM), Math.max(0, Math.abs(down) - downM));
        if (Math.abs(gap - 0.6) < 1e-4 || Math.abs(gap - 0.7) < 1e-4) continue;
        const said = pair(degrees, across, down);
        // A quarter turn is stored to five decimals, which moves a trestle's end by a hundredth of a millimetre at most.
        expect(Math.abs(said.measuredM - gap), `${String(degrees)} degrees, ${String(across)} across, ${String(down)} down`).toBeLessThan(2e-5);
        expect(said.status).toBe(gap < 0.6 ? "fail" : gap < 0.7 ? "warn" : "pass");
        compared += 1;
      }
    }
    expect(compared).toBeGreaterThan(230);
  });

  it("whichever way two tables are turned, the gap said is the gap between them as three.js turns them", () => {
    const random = generator(0x1027);
    const between = (from: number, to: number): number => from + random() * (to - from);
    let slantedApart = 0;
    for (let round = 0; round < 600; round += 1) {
      const place = (n: number): LayoutSnapshotPlacedObject => table(
        n,
        { x: Math.round(between(8, 11) * 1000) / 1000, z: Math.round(between(4, 7) * 1000) / 1000 },
        stored(between(-2 * Math.PI, 2 * Math.PI)),
        { widthM: Math.round(between(0.5, 2.5) * 100) / 100, depthM: Math.round(between(0.4, 1.2) * 100) / 100 },
      );
      const [left, right] = [place(1), place(2)];
      const gap = gapInTheRoom(cornersInTheRoom(left), cornersInTheRoom(right));
      expect(Math.abs(gapSaid([left, right]).measuredM - gap), `round ${String(round)}`).toBeLessThan(1e-6);
      if (gap > 0) slantedApart += 1;
    }
    expect(slantedApart).toBeGreaterThan(200);
  });

  it("whichever way a table is turned in a room of slanted walls, it is outside when a corner of it is, as three.js turns it", () => {
    const random = generator(0x5a17);
    const room: readonly Point[] = [{ x: 4, z: 1 }, { x: 13, z: 2 }, { x: 16, z: 7 }, { x: 9, z: 11 }, { x: 2, z: 6 }];
    const said = { inside: 0, outside: 0 };
    for (let round = 0; round < 900; round += 1) {
      const piece = table(1, { x: Math.round((2 + random() * 14) * 1000) / 1000, z: Math.round((1 + random() * 10) * 1000) / 1000 }, stored((random() - 0.5) * 4 * Math.PI));
      // How far the corner nearest a wall's line stands in from it; below 0, it is through the wall.
      const inBy = Math.min(...sides(room).flatMap(([from, to]) => cornersInTheRoom(piece).map((corner) =>
        ((to.x - from.x) * (corner.z - from.z) - (to.z - from.z) * (corner.x - from.x)) / Math.hypot(to.x - from.x, to.z - from.z))));
      // The check allows a centimetre through the wall: a corner that close to it says nothing here.
      if (Math.abs(inBy) < 0.03) continue;
      const { status } = answer(runLayoutValidator(layout([piece], room), CONTEXT), "layout.footprint_containment");
      expect(status, `round ${String(round)}, in by ${String(inBy)}`).toBe(inBy > 0 ? "pass" : "fail");
      said[inBy > 0 ? "inside" : "outside"] += 1;
    }
    expect(said.inside).toBeGreaterThan(200);
    expect(said.outside).toBeGreaterThan(200);
  });
});

describe("a run stored before version 2", () => {
  const { context, snapshot, run } = storedLayoutCheck();
  const before = LayoutValidatorRunSchema.parse(run);
  const layoutThen = CanonicalLayoutSnapshotV0Schema.parse(snapshot);

  it("still reads as it was written, and still proves itself", () => {
    expect(before).toEqual(run);
    expect(before.validatorVersion).toBe("0.1.0");
    expect(before.validatorDigest).toBe("6788018575372b584b2b72f6b3da9c2ac0d901e10414192f63d35d783fb4a5a2");
    expect(new Set(before.witnesses.map((witness) => witness.ruleVersion))).toEqual(new Set(["1"]));
    for (const { witnessId, ...body } of before.witnesses) {
      expect(sha256Hex(`venviewer.layout-witness.v0\n${stableCanonicalJson(CanonicalJsonValueSchema.parse(body))}`)).toBe(witnessId);
    }
    const { proofDigest, ...body } = before;
    expect(sha256Hex(`venviewer.layout-proof.v0\n${stableCanonicalJson(CanonicalJsonValueSchema.parse(body))}`)).toBe(proofDigest);
    expect(canonicalLayoutSnapshotDigest(layoutThen)).toBe(before.snapshotDigest);
    expect(layoutValidatorContextDigest(LayoutValidatorContextSchema.parse(context))).toBe(before.contextDigest);
  });

  it("is told from today's run of the same layout by its digest, and the two geometry rules answer for the pieces as they stand", () => {
    const today = runLayoutValidator(layoutThen, LayoutValidatorContextSchema.parse(context));
    expect(today.validatorDigest).toBe(LAYOUT_VALIDATOR_DIGEST);
    expect(today.validatorDigest).not.toBe(before.validatorDigest);
    expect(today.proofDigest).not.toBe(before.proofDigest);
    const said = (of: LayoutValidatorRun): Record<string, string> =>
      Object.fromEntries(of.witnesses.map((witness) => [witness.ruleId, `${witness.ruleVersion} ${witness.status}`]));
    expect(said(before)).toEqual({
      "layout.budget": "1 not_checked", "layout.footprint_containment": "1 pass", "layout.primary_furniture_clearance": "1 pass",
      "layout.seating_provision": "1 pass", "layout.snapshot_identity": "1 pass",
    });
    expect(said(today)).toEqual({
      "layout.budget": "1 not_checked", "layout.footprint_containment": "2 fail", "layout.primary_furniture_clearance": "2 fail",
      "layout.seating_provision": "2 pass", "layout.snapshot_identity": "1 pass",
    });
    // The rules that did not change say it in the same words; the seat rule says the same of a layout without a stack.
    for (const ruleId of ["layout.budget", "layout.snapshot_identity"] as const) expect(answer(today, ruleId)).toEqual(answer(before, ruleId));
    const { witnessId: _then, ruleVersion: _one, ...seatsThen } = answer(before, "layout.seating_provision");
    expect(answer(today, "layout.seating_provision")).toMatchObject(seatsThen);
  });
});
