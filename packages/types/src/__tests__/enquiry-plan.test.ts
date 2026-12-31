import { describe, expect, it } from "vitest";
import { drawnPlan, EnquiryPlanSchema } from "../enquiry-plan.js";

// ---------------------------------------------------------------------------
// The layout that came with an enquiry, as the venue's desk is given it: what is drawn, and nothing that was written.
// ---------------------------------------------------------------------------

const PIECE = {
  objectId: "f1c70000-0022-4000-9000-000000000001", assetDefinitionId: "a1ef4d89-7786-5878-bee1-87b3fac28200", name: "6ft Round Table", category: "table",
  x: -2.5, z: 1, rotationY: 0, scale: 1, widthM: 1.83, depthM: 1.83, collisionType: "cylinder" as const,
};
const OUTLINE = [{ x: -10, z: -5 }, { x: 10, z: -5 }, { x: 10, z: 5 }, { x: -10, z: 5 }];
const DRAWING = { room: "Grand Hall", floorPlan: { coordinateSpace: "real_m_v1", outline: OUTLINE, objects: [PIECE] }, items: [{ name: "6ft Round Table", category: "table", qty: 1 }] };
const SENT = { version: 2, sentAt: "2026-12-28T10:06:00.000Z" };

describe("the layout that came with an enquiry", () => {
  it("holds the version, when it went and what stood where", () => {
    expect(EnquiryPlanSchema.parse({ ...SENT, drawing: DRAWING })).toEqual({ ...SENT, drawing: DRAWING });
  });

  it("a version of before the drawings were kept has its list alone, and one that can't be read any more is known to have come", () => {
    expect(EnquiryPlanSchema.parse({ ...SENT, drawing: { ...DRAWING, floorPlan: null } }).drawing?.items).toEqual(DRAWING.items);
    expect(EnquiryPlanSchema.parse({ ...SENT, drawing: null })).toEqual({ ...SENT, drawing: null });
  });

  it("names what is drawn of a piece: a note, a name given to a table and whatever a sheet may come to hold are left out", () => {
    const wrote = { ...PIECE, label: "The Kilbrides", note: "Wheelchair space", later: "words" };
    const read = EnquiryPlanSchema.parse({ ...SENT, drawing: { ...DRAWING, floorPlan: { ...DRAWING.floorPlan, objects: [wrote] }, items: [{ ...DRAWING.items[0], label: "The Kilbrides" }] } });
    expect(read).toEqual({ ...SENT, drawing: DRAWING });
    expect(drawnPlan({ coordinateSpace: "real_m_v1", outline: OUTLINE, objects: [wrote] })).toEqual({ coordinateSpace: "real_m_v1", outline: OUTLINE, objects: [PIECE] });
  });

  it("an older page drops what a later platform adds, and nothing is taken for a layout that is none", () => {
    expect(EnquiryPlanSchema.parse({ ...SENT, drawing: null, later: true })).toEqual({ ...SENT, drawing: null });
    for (const wrong of [{ ...SENT }, { ...SENT, version: 0, drawing: null }, { ...SENT, sentAt: "today", drawing: null }, { ...SENT, drawing: { ...DRAWING, items: [{ name: "Chair", category: "chair", qty: -1 }] } },
      { ...SENT, drawing: { ...DRAWING, floorPlan: { ...DRAWING.floorPlan, outline: OUTLINE.slice(0, 2) } } }]) {
      expect(EnquiryPlanSchema.safeParse(wrong).success).toBe(false);
    }
  });
});
