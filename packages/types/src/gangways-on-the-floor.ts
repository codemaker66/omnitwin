import { z } from "zod";
import { ConfigurationReviewStatusSchema } from "./configuration-review.js";
import { HallkeeperFloorPlanSchema, type HallkeeperFloorPlan } from "./hallkeeper-v2.js";

// ---------------------------------------------------------------------------
// A tight gangway, decided on the floor
//
// Whoever reviews a venue's layouts decides on their tight gangways, and so
// does a hallkeeper of that venue: they set the room, and a layout often comes
// in once the office has gone home. A hallkeeper decides these and nothing
// else of a review.
//
// This is what they are given for it: what waits, for a line on the Day Board,
// and one layout's plan, to see where each place is. Both name what they carry
// field by field. A note, a guest, a client's message or a number to ring has
// no field here, so none of them reaches a page through these two.
// ---------------------------------------------------------------------------

/** The most layouts that the line on the Day Board is given. The rest are counted. */
export const GANGWAYS_WAITING_MAX = 20;

/** One layout with a gangway that nobody has decided. */
export const GangwaysWaitingLayoutSchema = z.object({
  configurationId: z.uuid(),
  /** The event's name; the layout's own where it has no event. Neither with an email address in it. */
  name: z.string(),
  eventId: z.uuid().nullable(),
  /** When the event has the room. Null where no booking is recorded. */
  startsAt: z.iso.datetime().nullable(),
  roomId: z.uuid(),
  roomName: z.string().nullable(),
  /** How many of its gangways nobody has decided. */
  gangways: z.number().int().min(1),
});
export type GangwaysWaitingLayout = z.infer<typeof GangwaysWaitingLayoutSchema>;

/** What waits at one venue, the soonest event first and those without a day last. No plan and no note is in it. */
export const GangwaysWaitingSchema = z.object({
  layouts: z.array(GangwaysWaitingLayoutSchema).max(GANGWAYS_WAITING_MAX),
  /** How many layouts wait, the ones past the list too. */
  total: z.number().int().nonnegative(),
});
export type GangwaysWaiting = z.infer<typeof GangwaysWaitingSchema>;

/** A piece as far as it says what stands where. The planner's note on it is not among these. */
export const GangwaysPlanPieceSchema = HallkeeperFloorPlanSchema.shape.objects.element.pick({
  objectId: true,
  assetDefinitionId: true,
  name: true,
  category: true,
  x: true,
  z: true,
  rotationY: true,
  scale: true,
  widthM: true,
  depthM: true,
  collisionType: true,
  label: true,
});

/** The plan of a version with nothing but the room and its pieces. */
export const GangwaysFloorPlanSchema = z.object({
  coordinateSpace: HallkeeperFloorPlanSchema.shape.coordinateSpace,
  outline: HallkeeperFloorPlanSchema.shape.outline,
  objects: z.array(GangwaysPlanPieceSchema),
});
export type GangwaysFloorPlan = z.infer<typeof GangwaysFloorPlanSchema>;

/**
 * A version's plan as it is given here. What is typed on a chair stays behind:
 * the lines name a table and never a chair, and on a chair it is often a guest
 * and what they need.
 */
export function gangwaysFloorPlanOf(plan: HallkeeperFloorPlan): GangwaysFloorPlan {
  const given = GangwaysFloorPlanSchema.parse(plan);
  return { ...given, objects: given.objects.map(({ label, ...piece }) => (label === undefined || piece.category === "chair" ? piece : { ...piece, label })) };
}

/** One layout, for whoever decides on its tight gangways. The gangways themselves are ReviewGangways. */
export const GangwaysPlanSchema = z.object({
  reviewStatus: ConfigurationReviewStatusSchema,
  /** The venue's clock, by which its day and its hours are said. */
  timeZone: z.string(),
  layoutName: z.string(),
  event: z.object({
    id: z.uuid(),
    name: z.string(),
    /** When the event has the room. Null where no booking is recorded. */
    startsAt: z.iso.datetime().nullable(),
  }).nullable(),
  roomName: z.string().nullable(),
  /** The version whose gangways this person is given: null where they are given none. */
  version: z.object({
    snapshotId: z.uuid(),
    version: z.number().int().min(1),
    /** Who sent it last, and when. Null where that is not recorded. */
    sentBy: z.string().nullable(),
    sentAt: z.iso.datetime().nullable(),
    /** Null where the version came without a plan that can be drawn. */
    floorPlan: GangwaysFloorPlanSchema.nullable(),
  }).nullable(),
});
export type GangwaysPlan = z.infer<typeof GangwaysPlanSchema>;
