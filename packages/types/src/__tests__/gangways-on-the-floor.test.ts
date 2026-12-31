import { describe, expect, it } from "vitest";
import { HallkeeperFloorPlanSchema } from "../hallkeeper-v2.js";
import { GANGWAYS_WAITING_MAX, GangwaysFloorPlanSchema, gangwaysFloorPlanOf, GangwaysPlanPieceSchema, GangwaysPlanSchema, GangwaysWaitingSchema, type GangwaysWaitingLayout } from "../gangways-on-the-floor.js";

const ID = "11111111-1111-4111-8111-111111111111";
const piece = {
  objectId: ID, assetDefinitionId: ID, name: "Round table", category: "table", x: 1, z: 2, rotationY: 0, scale: 1, widthM: 1.8, depthM: 1.8,
  collisionType: "cylinder" as const, label: "Table 5", note: "A guest here has a nut allergy",
};
const plan = { coordinateSpace: "real_m_v1" as const, outline: [{ x: 0, z: 0 }, { x: 10, z: 0 }, { x: 10, z: 8 }], objects: [piece] };
const layout: GangwaysWaitingLayout = { configurationId: ID, name: "Anderson wedding", eventId: ID, startsAt: "2027-01-09T18:00:00.000Z", roomId: ID, roomName: "Grand Hall", gangways: 2 };

describe("the plan that a gangway is decided on", () => {
  it("has each piece with its label, and never the planner's note on it", () => {
    const { note, ...rest } = piece;
    expect(GangwaysFloorPlanSchema.parse(plan)).toEqual({ ...plan, objects: [rest] });
    expect(note).not.toBe("");
  });

  it("leaves out what is typed on a chair, which is often a guest and what they need, and keeps the chair", () => {
    const { label, note, ...chair } = { ...piece, category: "chair", name: "Banqueting chair", label: "Mrs Brown, wheelchair" };
    const given = gangwaysFloorPlanOf({ ...plan, objects: [piece, { ...chair, label, note }, { ...piece, category: "stage", name: "Stage", label: "Top stage" }] });
    expect(given.objects.map((object) => object.label)).toEqual(["Table 5", undefined, "Top stage"]);
    expect(given.objects[1]).toStrictEqual(chair);
    expect(JSON.stringify(given)).not.toMatch(/Brown|wheelchair|allergy/u);
    expect({ outline: given.outline, coordinateSpace: given.coordinateSpace }).toEqual({ outline: plan.outline, coordinateSpace: plan.coordinateSpace });
  });

  it("carries of a piece what is named here: a field that a sheet's plan gains is not one of them until somebody says so", () => {
    expect(Object.keys(GangwaysPlanPieceSchema.shape).sort()).toEqual(
      ["assetDefinitionId", "category", "collisionType", "depthM", "label", "name", "objectId", "rotationY", "scale", "widthM", "x", "z"]);
    expect(Object.keys(GangwaysFloorPlanSchema.shape).sort()).toEqual(["coordinateSpace", "objects", "outline"]);
  });

  it("is still a plan that the sheet's own drawing takes", () => {
    expect(HallkeeperFloorPlanSchema.safeParse(GangwaysFloorPlanSchema.parse(plan)).success).toBe(true);
  });

  it("leaves out whatever else a version holds", () => {
    const told = GangwaysPlanSchema.parse({
      reviewStatus: "submitted", timeZone: "Europe/London", layoutName: "Wedding, long tables", event: { id: ID, name: "Anderson wedding", startsAt: null, clientName: "A client" }, roomName: "Grand Hall", instructions: { accessNotes: "By the yard" },
      version: { snapshotId: ID, version: 2, sentBy: "A planner", sentAt: "2026-12-30T15:00:00.000Z", floorPlan: plan, timing: { eventStart: "2027-01-09T18:00:00.000Z" } },
    });
    expect(JSON.stringify(told)).not.toMatch(/client|instructions|yard|timing|allergy/u);
  });
});

describe("what waits", () => {
  it("is a list with an end, of layouts that each have a gangway to decide", () => {
    expect(GangwaysWaitingSchema.safeParse({ layouts: [layout], total: 1 }).success).toBe(true);
    expect(GangwaysWaitingSchema.safeParse({ layouts: [{ ...layout, eventId: null, startsAt: null, roomName: null }], total: 1 }).success).toBe(true);
    expect(GangwaysWaitingSchema.safeParse({ layouts: [{ ...layout, gangways: 0 }], total: 1 }).success).toBe(false);
    expect(GangwaysWaitingSchema.safeParse({ layouts: Array.from({ length: GANGWAYS_WAITING_MAX + 1 }, () => layout), total: 21 }).success).toBe(false);
  });
});
