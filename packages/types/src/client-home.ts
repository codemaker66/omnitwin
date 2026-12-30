import { z } from "zod";
import { EventIdSchema } from "./event-phase-graph.js";
import { ConfigurationIdSchema } from "./configuration.js";
import type { ConfigurationReviewStatus } from "./configuration-review.js";
import { SpaceIdSchema } from "./space.js";
import { TimezoneSchema, VenueIdSchema } from "./venue.js";

// ---------------------------------------------------------------------------
// The client's own home (fix-first 12, 17 October 2026).
//
// A client or planner signs in to their own work: the events the venue has
// linked them to, and the room plans they have saved. Every row is theirs.
// An event appears only while they hold a live link to it, by the same rule
// the event page reads (services/client-event-schedule.ts), so each card here
// opens. Nothing internal travels: no notes, no client label, no status word
// the venue keeps for itself, no other person's plan.
// ---------------------------------------------------------------------------

const HomeVenueSchema = z.object({
  id: VenueIdSchema,
  name: z.string().trim().min(1).max(200),
}).strict();

export const ClientHomeEventSchema = z.object({
  id: EventIdSchema,
  // As stored, trimmed: "" for an event made before eventNameFor named every
  // new one; the home shows it as eventDisplayName names it. Refusing it here
  // failed the person's whole home, every other event and plan with it.
  name: z.string().trim().max(200),
  eventType: z.string().trim().max(80).nullable(),
  startsAt: z.iso.datetime().nullable(),
  endsAt: z.iso.datetime().nullable(),
  guestCount: z.number().int().nonnegative(),
  venue: HomeVenueSchema.extend({ timezone: TimezoneSchema }).strict(),
  /** How many of this person's own saved layouts are linked to the event. */
  layoutCount: z.number().int().positive(),
}).strict();
export type ClientHomeEvent = z.infer<typeof ClientHomeEventSchema>;

/** How a plan stands with the venue, as its planner is told it. A review has more states than these: whether the venue
 *  has only received a plan or is looking at it is the venue's own business. */
export const CLIENT_PLAN_STANDINGS = ["with-the-venue", "changes-asked", "approved", "declined", "taken-back", "put-away"] as const;
export const ClientPlanReviewSchema = z.object({
  stands: z.enum(CLIENT_PLAN_STANDINGS),
  /** When it came to stand so: sent, answered, taken back or put away. Null where no time was kept. */
  since: z.iso.datetime().nullable(),
}).strict();
export type ClientPlanReview = z.infer<typeof ClientPlanReviewSchema>;

/** Null for a plan that was never sent. */
export function clientPlanStanding(status: ConfigurationReviewStatus): ClientPlanReview["stands"] | null {
  switch (status) {
    case "draft": return null;
    case "submitted": case "under_review": return "with-the-venue";
    case "changes_requested": return "changes-asked";
    case "approved": return "approved";
    case "rejected": return "declined";
    case "withdrawn": return "taken-back";
    case "archived": return "put-away";
  }
}

export const ClientHomePlanSchema = z.object({
  id: ConfigurationIdSchema,
  name: z.string().trim().min(1).max(200),
  /** When the plan was last saved. */
  updatedAt: z.iso.datetime(),
  space: z.object({ id: SpaceIdSchema, name: z.string().trim().min(1).max(200) }).strict(),
  venue: HomeVenueSchema,
  /** The listed event this plan belongs to, or null while it stands alone. */
  eventId: EventIdSchema.nullable(),
  /** How it stands with the venue, or null while it was never sent. There only where it was asked for (`review=true`):
   *  this shape is strict, and a page from before the field could read none of its person's plans with it. */
  review: ClientPlanReviewSchema.nullable().optional(),
}).strict();
export type ClientHomePlan = z.infer<typeof ClientHomePlanSchema>;

/** The most plans one read returns; `planTotal` says how many there are. */
export const CLIENT_HOME_PLAN_LIMIT = 100;

export const ClientHomeSchema = z.object({
  /** Earliest first; an event without a date comes last. */
  events: z.array(ClientHomeEventSchema),
  /** Most recently saved first, at most CLIENT_HOME_PLAN_LIMIT. */
  plans: z.array(ClientHomePlanSchema).max(CLIENT_HOME_PLAN_LIMIT),
  planTotal: z.number().int().nonnegative(),
}).strict().superRefine((home, context) => {
  for (const key of ["events", "plans"] as const) {
    const ids = home[key].map((row) => row.id);
    if (new Set(ids).size !== ids.length) {
      context.addIssue({ code: "custom", path: [key], message: "Home identities must be unique" });
    }
  }
  if (home.planTotal < home.plans.length) {
    context.addIssue({ code: "custom", path: ["planTotal"], message: "The plan total cannot be fewer than the plans listed" });
  }
  const eventIds = new Set(home.events.map((event) => event.id));
  home.plans.forEach((plan, index) => {
    if (plan.eventId !== null && !eventIds.has(plan.eventId)) {
      context.addIssue({ code: "custom", path: ["plans", index, "eventId"], message: "A plan may name only a listed event" });
    }
  });
});
export type ClientHome = z.infer<typeof ClientHomeSchema>;
