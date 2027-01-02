import { z } from "zod";
import { ConfigurationReviewStatusSchema } from "./configuration-review.js";

// ---------------------------------------------------------------------------
// What is around a plan: GET /plans/:id/around.
//
// A plan can be linked to an event in the venue's diary. That event is the
// venue's own record. The event that travels in a plan (plan-brief.ts) is what
// its people wrote there, and neither is made from the other. So this says
// when the room is booked and which other layouts the event has, and nothing
// in it is ever written into the plan.
//
// Somebody who has the plan only by its address is told of no event, and not
// that there is one.
// ---------------------------------------------------------------------------

/** Most plans are of one event or none. A layout that the venue sets again and again is of many, and the nearest of them are told. */
export const PLAN_AROUND_EVENTS = 5;
export const PLAN_AROUND_LAYOUTS = 100;
export const PLAN_AROUND_BOOKED = 200;
export const PLAN_AROUND_ACTS = 100;

const Name = z.string().min(1).max(200);

/** One time that a room is kept for the event. */
export const PlanBookedSchema = z.object({
  /** False for a time that is only held. */
  isConfirmed: z.boolean(),
  roomName: Name,
  /** The room by the name in its address, as a plan's own running order knows it (PLAN_BRIEF_ROOMS). */
  roomSlug: z.string().min(1).max(100),
  /** Whether it is the room that this plan is of. */
  isThisRoom: z.boolean(),
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
});
export type PlanBooked = z.infer<typeof PlanBookedSchema>;

/** Another plan of the same event, which whoever asks can open. */
export const PlanAroundLayoutSchema = z.object({
  id: z.uuid(),
  name: Name,
  roomName: Name,
  reviewStatus: ConfigurationReviewStatusSchema,
  /** Whether Studio lays out its room (plan-rooms.ts). One that it does not opens in the earlier planner. */
  opensHere: z.boolean(),
});
export type PlanAroundLayout = z.infer<typeof PlanAroundLayoutSchema>;

/** The layout that an act of the event goes by: the one that was last chosen for it. */
export const PlanActLayoutSchema = z.object({
  planId: z.uuid(),
  name: Name,
  isThisPlan: z.boolean(),
  /** Whether Studio lays out its room (plan-rooms.ts). */
  opensHere: z.boolean(),
  chosenAt: z.iso.datetime(),
  /** Of this plan: the version that the act goes by, where whoever asks can look at it. Null for another plan, whose own page finds it. */
  revision: z.number().int().min(1).nullable(),
  /** Whether the layout's own page can show the version that the act goes by. Else it opens as it is now. */
  isShown: z.boolean(),
  /** Of this plan: whether its room is another by now than the act goes by. */
  hasChanged: z.boolean(),
});
export type PlanActLayout = z.infer<typeof PlanActLayoutSchema>;

/** One act of the event's day that has a room: the ceremony, the dinner, the dancing. */
export const PlanActSchema = z.object({
  id: z.uuid(),
  name: Name,
  startsAt: z.iso.datetime().nullable(),
  roomName: Name,
  isThisRoom: z.boolean(),
  layout: PlanActLayoutSchema.nullable(),
});
export type PlanAct = z.infer<typeof PlanActSchema>;

export const PlanAroundEventSchema = z.object({
  id: z.uuid(),
  name: Name,
  /** True once the venue has it as cancelled, or every option on it is gone. Which of the two is the venue's own business. */
  isCalledOff: z.boolean(),
  /** The venue's clock, which its times are read by. */
  timeZone: z.string().min(1).max(100),
  /** In the order of their times. */
  booked: z.array(PlanBookedSchema).max(PLAN_AROUND_BOOKED),
  layouts: z.array(PlanAroundLayoutSchema).max(PLAN_AROUND_LAYOUTS),
  /** The acts of its day, in their order. Null for whoever is not of the venue, and from a platform that does not say so yet. */
  acts: z.array(PlanActSchema).max(PLAN_AROUND_ACTS).nullable().default(null),
  /** Whether whoever asks may choose the layout that an act goes by. */
  mayChoose: z.boolean().default(false),
});
export type PlanAroundEvent = z.infer<typeof PlanAroundEventSchema>;

/** How many of a piece the venue can use while the room is booked, by its own stock records. */
export const PlanStockSchema = z.object({
  assetDefinitionId: z.uuid(),
  name: Name,
  usable: z.number().int().nonnegative(),
});
export type PlanStock = z.infer<typeof PlanStockSchema>;

export const PlanAroundSchema = z.object({
  /** The version of this plan that all of it was held against. Null for whoever is told of no event, and from a platform that does not say so yet. */
  revision: z.number().int().min(1).nullable().default(null),
  /** The next to come first, then those with no day yet, and the past ones last. */
  events: z.array(PlanAroundEventSchema).max(PLAN_AROUND_EVENTS),
  /** How many more events have this plan and are not among those. */
  further: z.number().int().min(0).default(0),
  /** Only the pieces that the venue has counted. Null for whoever is shown no stock. */
  stock: z.array(PlanStockSchema).nullable(),
});
export type PlanAround = z.infer<typeof PlanAroundSchema>;
