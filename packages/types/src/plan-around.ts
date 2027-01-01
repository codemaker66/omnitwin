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

/** A plan is linked to one event or none, but for a few. */
export const PLAN_AROUND_EVENTS = 5;
export const PLAN_AROUND_LAYOUTS = 100;
export const PLAN_AROUND_BOOKED = 200;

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
  events: z.array(PlanAroundEventSchema).max(PLAN_AROUND_EVENTS),
  /** Only the pieces that the venue has counted. Null for whoever is shown no stock. */
  stock: z.array(PlanStockSchema).nullable(),
});
export type PlanAround = z.infer<typeof PlanAroundSchema>;
