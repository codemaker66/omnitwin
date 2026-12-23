import { describe, expect, it } from "vitest";
import { Object3D, Vector3 } from "three";
import { EventArchitectRequestSchema, runEventArchitect, turnedCorners, type EventArchitectRequest } from "@omnitwin/types";
import { computeChairPositions } from "../table-group.js";
import { getCatalogueItemBySlug } from "../catalogue.js";
import { toRealWorld } from "../../constants/scale.js";

// The rule for where a turned piece's corners stand (packages/types'
// turned-footprint.ts, T-1027), held to three.js itself: the layout check, the
// Event Architect and the setup sheet measure by it what the planner's room
// draws with three.js. And the chairs the Event Architect sets, held to the
// ring of chairs the planner sets round a table.

/** Where a point of a piece, `u` across it and `v` down it, stands once three.js has turned it. */
function inTheRoom(piece: { readonly x: number; readonly z: number; readonly rotationY: number }, u: number, v: number): { readonly x: number; readonly z: number } {
  const object = new Object3D();
  object.position.set(piece.x, 0, piece.z);
  object.rotation.y = piece.rotationY;
  object.updateMatrixWorld();
  const point = new Vector3(u, 0, v).applyMatrix4(object.matrixWorld);
  return { x: point.x, z: point.z };
}

/** How squarely a chair's front, its own -Z, points at the middle of its table: 1 is straight at it. */
function facing(chair: { readonly x: number; readonly z: number; readonly rotationY: number }, table: { readonly x: number; readonly z: number }): number {
  const front = inTheRoom(chair, 0, -1);
  const away = Math.hypot(table.x - chair.x, table.z - chair.z);
  return ((front.x - chair.x) * (table.x - chair.x) + (front.z - chair.z) * (table.z - chair.z)) / away;
}

const REQUEST: EventArchitectRequest = EventArchitectRequestSchema.parse({
  configurationId: "11111111-1111-4111-8111-111111111111",
  createdBy: "44444444-4444-4444-8444-444444444444",
  configurationUpdatedAt: "2026-07-10T09:00:00.000Z",
  snapshotCreatedAt: "2026-07-10T09:05:00.000Z",
  brief: {
    eventName: "Founders Dinner", eventType: "dinner", guestCount: 10, layoutStyle: "dinner-rounds", budgetLimitMinor: null, preferredDate: null,
    startTime: null, endTime: null, serviceModel: "plated", accessibilityRequirements: [], planningPrompt: null,
  },
  room: {
    venueId: "22222222-2222-4222-8222-222222222222", venueSlug: "trades-hall", spaceId: "33333333-3333-4333-8333-333333333333", spaceSlug: "grand-hall",
    spaceName: "Grand Hall", floorPlanOutline: [{ x: 0, y: 0 }, { x: 21, y: 0 }, { x: 21, y: 10.5 }, { x: 0, y: 10.5 }], floorPlanOutlineDigest: null,
    spaceDimensions: { width: 21, length: 10.5, height: 7 }, roomGeometrySource: "space_floor_plan_outline", runtimeVenueManifestDigest: null, runtimePackageId: null,
  },
  policyBundle: {
    policyBundleId: "trades-hall-planning-draft-v0", policyBundleDigest: null, policyBundleVersion: "0.0.0", effectiveFrom: null, effectiveTo: null,
    jurisdiction: "Scotland planning evidence draft", venueRuleSet: "trades-hall-draft", humanReviewRequiredFor: [],
  },
  tolerancePolicy: {
    positionPrecisionM: 0.001, rotationPrecisionRad: 0.00001, scalePrecision: 0.001, floorContainmentToleranceM: 0.01, clearanceToleranceM: 0.01, currencyPrecisionMinorUnit: 1,
  },
  validatorPolicy: { minPrimaryFurnitureClearanceM: 0.6, clearanceWarningMarginM: 0.1 },
  pricingCatalogue: null,
});

describe("the shared corners of a turned piece", () => {
  it("are where three.js puts them, at every degree of two whole turns each way", () => {
    for (let degrees = -720; degrees <= 720; degrees += 1) {
      const piece = { x: 6, z: 5, rotationY: (degrees * Math.PI) / 180, widthM: 1.83, depthM: 0.76, scale: 1.2 };
      const [w, d] = [(1.83 * 1.2) / 2, (0.76 * 1.2) / 2];
      const room = [[-w, -d], [w, -d], [w, d], [-w, d]].map(([u = 0, v = 0]) => inTheRoom(piece, u, v));
      for (const [index, corner] of turnedCorners(piece).entries()) {
        expect(corner.x, `${String(degrees)} degrees`).toBeCloseTo(room[index]?.x ?? Number.NaN, 9);
        expect(corner.z, `${String(degrees)} degrees`).toBeCloseTo(room[index]?.z ?? Number.NaN, 9);
      }
    }
  });
});

describe("the Event Architect's chairs and the planner's own", () => {
  const round = getCatalogueItemBySlug("round-table-6ft");
  if (round === undefined) throw new Error("no round table in the catalogue");

  it.each([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])("both face the table when it seats %i", (count) => {
    const ring = computeChairPositions(0, 0, round, 0, count).map((chair) => ({ x: toRealWorld(chair.x), z: toRealWorld(chair.z), rotationY: chair.rotationY }));
    expect(ring).toHaveLength(count);
    for (const chair of ring) expect(facing(chair, { x: 0, z: 0 })).toBeCloseTo(1, 9);

    for (const candidate of runEventArchitect({ ...REQUEST, brief: { ...REQUEST.brief, guestCount: count } }).candidates) {
      const [table, ...chairs] = candidate.snapshot.objects.map((object) => ({ x: object.position.x, z: object.position.z, rotationY: object.rotation.y }));
      if (table === undefined) throw new Error("no table");
      expect(chairs).toHaveLength(count);
      for (const chair of chairs) expect(facing(chair, table)).toBeCloseTo(1, 9);
    }
  });
});
