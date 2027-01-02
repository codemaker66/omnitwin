import { z } from "zod";
import { HallkeeperFloorPlanSchema, type HallkeeperFloorPlan } from "./hallkeeper-v2.js";

// ---------------------------------------------------------------------------
// The layout that came with an enquiry, for the venue's desk to draw (P-72):
// GET /enquiries/:id/plan, for the venue that answers the enquiry and for
// nobody else (docs/engineering/studio-bridge.md, section 6.1).
//
// It is the version that this one enquiry brought, as it was frozen then, and
// not the layout as it is saved now. It says what stands where and how many of
// each, and nothing that anybody wrote: no note, no name given to a table, and
// not what the event is.
// ---------------------------------------------------------------------------

type SheetPiece = HallkeeperFloorPlan["objects"][number];
/** A floor plan with what is drawn of each piece, and not what somebody wrote on it. */
export type DrawnPlan = Omit<HallkeeperFloorPlan, "objects"> & { readonly objects: readonly Omit<SheetPiece, "label" | "note">[] };

const FLOOR = HallkeeperFloorPlanSchema.shape;
const DrawnPlanSchema = z.object({
  coordinateSpace: FLOOR.coordinateSpace,
  outline: FLOOR.outline,
  objects: z.array(FLOOR.objects.element.pick({
    objectId: true, assetDefinitionId: true, name: true, category: true, x: true, z: true, rotationY: true, scale: true, widthM: true, depthM: true, collisionType: true,
  })),
});

/** What is drawn is named field by field, so that whatever a sheet's floor plan comes to hold stays out until somebody has said here that it may. */
export function drawnPlan({ coordinateSpace, outline, objects }: HallkeeperFloorPlan): DrawnPlan {
  return {
    coordinateSpace, outline,
    objects: objects.map(({ objectId, assetDefinitionId, name, category, x, z: depth, rotationY, scale, widthM, depthM, collisionType }) =>
      ({ objectId, assetDefinitionId, name, category, x, z: depth, rotationY, scale, widthM, depthM, collisionType })),
  };
}

export interface EnquiryPlan {
  readonly version: number;
  readonly sentAt: string;
  /** Null for a version that cannot be read any more: it is known that it came, and not what stood in it. */
  readonly drawing: {
    readonly room: string;
    readonly floorPlan: DrawnPlan | null;
    readonly items: readonly { readonly name: string; readonly category: string; readonly qty: number }[];
  } | null;
}

export const EnquiryPlanSchema: z.ZodType<EnquiryPlan> = z.object({
  version: z.number().int().min(1),
  sentAt: z.iso.datetime(),
  drawing: z.object({
    room: z.string(),
    floorPlan: DrawnPlanSchema.nullable(),
    items: z.array(z.object({ name: z.string(), category: z.string(), qty: z.number().int().nonnegative() })),
  }).nullable(),
});
