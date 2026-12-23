import { describe, expect, it } from "vitest";
import {
  CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE,
  type CanonicalJsonValue,
  type CanonicalLayoutSnapshotV0,
  type LayoutSnapshotPlacedObject,
} from "../canonical-layout-snapshot.js";
// Read through the module objects, so that on the code before this change a
// case that reaches for something new fails alone instead of the whole file.
import * as snapshots from "../canonical-layout-snapshot.js";
import * as validator from "../layout-validator.js";
import type {
  LayoutValidatorContext,
  LayoutValidatorRun,
  LayoutValidatorWitness,
} from "../layout-validator.js";

// The seat check at a phase freeze, once a plan can hold a stack of chairs.
// A stacked chair is stock, not a seat (docs/engineering/studio-bridge.md,
// 8.1). The rule moved to version 2; the validator's own version did not.
// layout-validator-turns.test.ts reads a run stored before, as fixed text.

/** The check's digest while every rule was at version 1. */
const DIGEST_AT_VERSION_1 = "6788018575372b584b2b72f6b3da9c2ac0d901e10414192f63d35d783fb4a5a2";
/** Today's: a change to any rule's version or derivation moves it, and that is a decision. */
const DIGEST_TODAY = "37f40718af08834aa5b0dfa7ef5e8148e6dfbe696d43be3fb1386fd7f4e26023";

const BASE_CONTEXT: LayoutValidatorContext = {
  policyBundleId: CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE.policyBundle.policyBundleId,
  policyBundleDigest: CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE.policyBundle.policyBundleDigest,
  policyBundleVersion: CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE.policyBundle.policyBundleVersion,
  minPrimaryFurnitureClearanceM: 1,
  clearanceWarningMarginM: 0.2,
  pricing: null,
};

const [FIXTURE_TABLE, FIXTURE_CHAIR] = CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE.objects;
if (FIXTURE_TABLE === undefined || FIXTURE_CHAIR === undefined) throw new Error("the fixture's table and chair are missing");
const CHAIR = FIXTURE_CHAIR.assetDefinition;
const TABLE = FIXTURE_TABLE.assetDefinition;
if (CHAIR.category !== "chair" || CHAIR.seatCount !== 1 || TABLE.category !== "table" || TABLE.seatCount !== 10) {
  throw new Error("the fixture no longer holds a one-seat chair and a ten-seat table");
}

function pieceId(n: number): string {
  return `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
}

function piece(
  n: number,
  asset: LayoutSnapshotPlacedObject["assetDefinition"],
  metadata: Record<string, CanonicalJsonValue> | null = null,
  x = 4 + (n % 10),
  z = 2 + Math.floor(n / 10) % 6,
): LayoutSnapshotPlacedObject {
  return {
    objectId: pieceId(n),
    assetDefinition: asset,
    position: { x, y: 0, z },
    rotation: { x: 0, y: 0, z: 0 },
    scale: 1,
    sortOrder: n,
    groupId: null,
    metadata,
  };
}

/** A stack as rows from S2 on: the base, then each member at the base's spot naming it, levels from 1. */
function stack(firstId: number, size: number, asset = CHAIR): LayoutSnapshotPlacedObject[] {
  const base = piece(firstId, asset, null, 2, 8);
  const members = Array.from({ length: size - 1 }, (_, index) =>
    piece(firstId + 1 + index, asset, { stackBaseId: base.objectId, stackLevel: index + 1 }, 2, 8));
  return [base, ...members];
}

function layout(objects: readonly LayoutSnapshotPlacedObject[], guestCount: number): CanonicalLayoutSnapshotV0 {
  return {
    ...CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE,
    guestCount,
    eventMetadata: { ...CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE.eventMetadata, guestCount },
    objects: [...objects],
  };
}

function seating(run: LayoutValidatorRun): LayoutValidatorWitness {
  const found = run.witnesses.find((entry) => entry.ruleId === "layout.seating_provision");
  if (found === undefined) throw new Error("no seating witness");
  return found;
}

function seatCheck(objects: readonly LayoutSnapshotPlacedObject[], guestCount: number): LayoutValidatorWitness {
  return seating(validator.runLayoutValidator(layout(objects, guestCount), BASE_CONTEXT));
}

/**
 * The seat check as it was before stacks, written out from the code of that
 * day: every chair is a seat; with no chair, every table's seats are.
 */
function seatFactsBeforeStacks(snapshot: CanonicalLayoutSnapshotV0) {
  const chairs = snapshot.objects.filter((object) => object.assetDefinition.category === "chair");
  const basis = chairs.length > 0 ? chairs : snapshot.objects.filter((object) => object.assetDefinition.category === "table");
  const seatsProvided = basis.reduce((sum, object) => sum + (object.assetDefinition.seatCount ?? 0), 0);
  const deficit = Math.max(0, snapshot.guestCount - seatsProvided);
  return {
    status: deficit === 0 ? "pass" : "fail",
    messageKey: deficit === 0 ? "layout_seating_provision_met" : "layout_seating_provision_shortfall",
    messageArgs: { guestCount: snapshot.guestCount, seatsProvided, deficit },
    facts: {
      guestCount: snapshot.guestCount, seatsProvided, deficit,
      basis: chairs.length > 0 ? "chair_objects" : "table_seat_counts", basisObjectCount: basis.length,
    },
  };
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

describe("the seat check leaves stacked chairs out", () => {
  it("the seat check and the two geometry rules are at version 2 under the validator's own version 0.1.0, with the digest pinned", () => {
    expect(validator.LAYOUT_VALIDATOR_VERSION).toBe("0.1.0");
    expect(validator.LAYOUT_VALIDATOR_DIGEST).toBe(DIGEST_TODAY);
    expect(validator.LAYOUT_VALIDATOR_DIGEST).not.toBe(DIGEST_AT_VERSION_1);
    const run = validator.runLayoutValidator(CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE, BASE_CONTEXT);
    expect(run.validatorVersion).toBe("0.1.0");
    expect(run.validatorDigest).toBe(DIGEST_TODAY);
    expect(run.witnesses.map((witness) => [witness.ruleId, witness.ruleVersion])).toEqual([
      ["layout.budget", "1"],
      ["layout.footprint_containment", "2"],
      ["layout.primary_furniture_clearance", "2"],
      ["layout.seating_provision", "2"],
      ["layout.snapshot_identity", "1"],
    ]);
    // The clearance rule answers in two ways, and says its version in both: this layout has one primary piece, and the next has two.
    expect(run.witnesses.find((witness) => witness.ruleId === "layout.primary_furniture_clearance")?.status).toBe("inapplicable");
    const two = validator.runLayoutValidator(layout([piece(1, TABLE, null, 4, 4), piece(2, TABLE, null, 9, 4)], 0), BASE_CONTEXT);
    expect(two.witnesses.find((witness) => witness.ruleId === "layout.primary_furniture_clearance")).toMatchObject({ status: "pass", ruleVersion: "2" });
  });

  it("ten stacked chairs seat nobody: they are ten pieces of stock", () => {
    const ten = stack(1, 10);
    const witness = seatCheck(ten, 10);
    expect(witness.messageArgs).toEqual({ guestCount: 10, seatsProvided: 0, deficit: 10 });
    expect(witness.facts).toEqual({
      guestCount: 10, seatsProvided: 0, deficit: 10,
      basis: "table_seat_counts", basisObjectCount: 0, stackedObjectCount: 10,
    });
    expect(witness.status).toBe("fail");
    expect(witness.messageKey).toBe("layout_seating_provision_shortfall");
    expect(witness.ruleVersion).toBe("2");
    expect([...snapshots.layoutStackedObjectIds(ten)].sort()).toEqual(ten.map((object) => object.objectId).sort());
  });

  it("a chair with others stacked on it is stock, and the same chair alone is a seat", () => {
    const [base, member] = stack(20, 2);
    if (base === undefined || member === undefined) throw new Error("no stack");
    expect(seatCheck([base, member], 1).facts).toMatchObject({ seatsProvided: 0, basisObjectCount: 0, stackedObjectCount: 2 });
    expect([...snapshots.layoutStackedObjectIds([base, member])].sort()).toEqual([base.objectId, member.objectId].sort());

    // Its member taken away, the base is a chair standing in the room again.
    const alone = seatCheck([base], 1);
    expect(alone.status).toBe("pass");
    expect(alone.facts).toEqual({ guestCount: 1, seatsProvided: 1, deficit: 0, basis: "chair_objects", basisObjectCount: 1 });
    expect(snapshots.layoutStackedObjectIds([base]).size).toBe(0);
  });

  it("beside a stack a loose chair is still a seat, and a stack key that names no other piece makes no stack", () => {
    const loose = [
      piece(40, CHAIR),
      piece(41, CHAIR, { stackLevel: 3 }),
      piece(42, CHAIR, { stackBaseId: pieceId(999) }),
      piece(43, CHAIR, { stackBaseId: pieceId(43) }),
      piece(44, CHAIR, { stackBaseId: 30 }),
      piece(45, CHAIR, { stackBaseId: null, side: "north" }),
    ];
    const four = stack(30, 4);
    const witness = seatCheck([...four, ...loose], 6);
    expect(witness.status).toBe("pass");
    expect(witness.facts).toEqual({
      guestCount: 6, seatsProvided: 6, deficit: 0,
      basis: "chair_objects", basisObjectCount: 6, stackedObjectCount: 4,
    });
    expect([...snapshots.layoutStackedObjectIds([...four, ...loose])].sort()).toEqual(four.map((object) => object.objectId).sort());
  });

  it("a stage two platforms high stands in use beside the chairs, and the seats are the chairs'", () => {
    // Platforms are stacked as chairs are, to raise a stage: the stage is no stock, and no seat either.
    const PLATFORM = { ...TABLE, category: "stage" as const, widthM: 2, depthM: 1, heightM: 0.4, seatCount: null, collisionType: "box" as const };
    const stage = [...stack(80, 2, PLATFORM), ...stack(85, 2, PLATFORM)];
    const chairs = [piece(90, CHAIR), piece(91, CHAIR), piece(92, CHAIR)];
    const beside = seatCheck([...stage, ...chairs], 3);
    expect(beside.status).toBe("pass");
    expect(beside.messageArgs).toEqual({ guestCount: 3, seatsProvided: 3, deficit: 0 });
    // What the check says of the seats is what it says of the same chairs with no stage at all.
    const { stackedObjectCount, ...seats } = beside.facts;
    expect(seats).toEqual(seatCheck(chairs, 3).facts);
    expect(stackedObjectCount).toBe(4);
    // Every platform of the stage is still checked as a piece that stands in the room.
    const whole = validator.runLayoutValidator(layout([...stage, ...chairs], 3), BASE_CONTEXT);
    expect(whole.witnesses.find((witness) => witness.ruleId === "layout.footprint_containment")?.facts).toMatchObject({ checkedObjectCount: 7 });
    expect(whole.witnesses.find((witness) => witness.ruleId === "layout.primary_furniture_clearance")?.facts).toMatchObject({ primaryObjectCount: 4 });
  });

  it("a room of tables whose only chairs are stacked is seated by its tables, and stacked tables seat nobody", () => {
    const tables = [piece(50, TABLE, null, 6, 3), piece(51, TABLE, null, 12, 3)];
    const witness = seatCheck([...tables, ...stack(60, 6), ...stack(70, 3, TABLE)], 20);
    expect(witness.status).toBe("pass");
    expect(witness.facts).toEqual({
      guestCount: 20, seatsProvided: 20, deficit: 0,
      basis: "table_seat_counts", basisObjectCount: 2, stackedObjectCount: 9,
    });
  });

  it("for every generated layout without a stack the seat check says what it said before, at version 2", () => {
    const random = generator(0x5ea75);
    const pick = <T,>(items: readonly T[]): T => {
      const item = items[Math.floor(random() * items.length)];
      if (item === undefined) throw new Error("nothing to pick");
      return item;
    };
    const seatCounts = [null, 1, 2, 4, 8, 10, 12] as const;
    let compared = 0;
    for (let round = 0; round < 400; round += 1) {
      const count = Math.floor(random() * 14);
      const objects = Array.from({ length: count }, (_, index) => {
        const n = round * 100 + index;
        const category = pick(["chair", "chair", "chair", "table", "table", "stage", "other"] as const);
        const seatCount = category === "chair" ? pick([null, 1, 1, 1, 2] as const) : pick(seatCounts);
        // Keys an older plan's piece may carry: none of them is a stack, for none names another piece.
        const metadata = pick<Record<string, CanonicalJsonValue> | null>([
          null, {}, { side: "north" }, { stackLevel: 2 }, { stackBaseId: pieceId(round * 100 + 99) },
          { stackBaseId: pieceId(n) }, { stackBaseId: 7 }, { stackBaseId: null }, { groupId: "g" },
        ]);
        return piece(n, { ...(category === "chair" ? CHAIR : TABLE), category, seatCount }, metadata);
      });
      const snapshot = layout(objects, Math.floor(random() * 30));
      const witness = seating(validator.runLayoutValidator(snapshot, BASE_CONTEXT));
      expect({ status: witness.status, messageKey: witness.messageKey, messageArgs: witness.messageArgs, facts: witness.facts })
        .toEqual(seatFactsBeforeStacks(snapshot));
      expect(witness.derivation).toBe("layout.seating.chair_first_sum");
      expect(witness.ruleVersion).toBe("2");
      expect(snapshots.layoutStackedObjectIds(objects).size).toBe(0);
      compared += 1;
    }
    expect(compared).toBe(400);
  });
});
