import { and, desc, eq, exists, isNull, ne, or, sql } from "drizzle-orm";
import { eventTitleFor } from "@omnitwin/types";
import { configurations, eventConfigurationLinks, eventPhases, events, layoutVariants, phaseLayoutSnapshots, venues } from "../db/schema.js";
import { canWriteEvents } from "../utils/query.js";
import type { PlanCaller, Transaction } from "./plan-access.js";
import { refused, type PlanNewOutcome } from "./plan-save-admit.js";

// ---------------------------------------------------------------------------
// A new plan for an event of the venue's diary (docs/engineering/
// studio-bridge.md, 8.1): made, named after the event and linked to it in the
// one transaction of services/plan-document-make.ts. So there is never a plan
// that was made for an event and is not linked to it, and nobody has to find
// out which of the two steps an answer was lost at.
//
// An event has one first layout in a room. The event's row is held from before
// the look at its layouts until the plan is linked, so of two people who press
// at the same moment, or one who presses in two windows, the second finds the
// first one's. They are told so, and open that one.
//
// The event is held before any plan is, as everywhere the two are held
// together (routes/events.ts, people-erasure.ts). It is held as a link's
// foreign key would hold it and no more than against another beginning:
// bookings and phases of the event go on being written meanwhile.
//
// Who may: whoever may link a layout to the event by hand, who is the venue's
// own staff, managers and administrators, or the platform's. The plan is
// theirs, and owning a linked layout lets nobody of them see more of the event
// than they do already. That is why a client's plan is not linked
// (routes/events.ts, CONFIGURATION_OWNER_IS_CUSTOMER), and why no client is
// ever admitted here.
// ---------------------------------------------------------------------------

type Refusal = Extract<PlanNewOutcome, { readonly kind: "refused" }>;
export type EventForPlan = { readonly kind: "held"; readonly id: string; readonly planName: string } | Refusal;

/** One answer for an event that is not there, was removed, or is another venue's: nobody learns which. */
const EVENT_NOT_FOUND = refused(404, "EVENT_NOT_FOUND", "There is no such event at this venue. No plan was made.");
const EVENT_NOT_YOURS = refused(403, "EVENT_NOT_YOURS", "Only the venue's own team begins a plan for an event. No plan was made.");
export const EVENT_HAS_LAYOUT = refused(409, "EVENT_HAS_LAYOUT", "This event has a layout in this room already. No other was made.");

/** The event a plan is asked for, at the venue of the room, held until this transaction ends; or why this person begins none for it. */
export async function holdEventForPlan(tx: Transaction, eventId: string, venueId: string, { user }: PlanCaller): Promise<EventForPlan> {
  if (user === null) return EVENT_NOT_YOURS;
  // Before the event is looked for and held: somebody of another venue is told nothing of it, and holds nobody up.
  if (!canWriteEvents(user, venueId)) return user.venueId === venueId ? EVENT_NOT_YOURS : EVENT_NOT_FOUND;
  const [event] = await tx.select({ id: events.id, name: events.name, eventType: events.eventType, startsAt: events.startsAt, timezone: venues.timezone })
    .from(events)
    .innerJoin(venues, eq(venues.id, events.venueId))
    .where(and(eq(events.id, eventId), eq(events.venueId, venueId), isNull(events.deletedAt)))
    .limit(1)
    .for("no key update", { of: events });
  if (event === undefined) return EVENT_NOT_FOUND;
  // Never the day: an event that nobody named is called by its day, and a plan would keep that day when the event moves.
  return { kind: "held", id: event.id, planName: eventTitleFor(event, event.timezone) };
}

/**
 * Whether the event has a layout in this room, as whoever follows the event's link is offered them (the web application's
 * lib/event-linked-layouts.ts): one that is linked to it, or is one of its variants, unless the variant was archived; or
 * one that a part of its day in this room goes by, which is the last one kept for that part.
 */
export async function hasLayoutIn(tx: Transaction, eventId: string, spaceId: string): Promise<boolean> {
  const linked = tx.select({ id: eventConfigurationLinks.id })
    .from(eventConfigurationLinks)
    .leftJoin(layoutVariants, eq(layoutVariants.id, eventConfigurationLinks.layoutVariantId))
    .where(and(
      eq(eventConfigurationLinks.eventId, eventId), eq(eventConfigurationLinks.configurationId, configurations.id),
      or(isNull(layoutVariants.id), ne(layoutVariants.status, "archived")),
    ));
  const variant = tx.select({ id: layoutVariants.id })
    .from(layoutVariants)
    .where(and(eq(layoutVariants.eventId, eventId), eq(layoutVariants.configurationId, configurations.id), ne(layoutVariants.status, "archived")));
  const kept = tx.selectDistinctOn([phaseLayoutSnapshots.eventPhaseId], { planId: phaseLayoutSnapshots.configurationId, status: phaseLayoutSnapshots.status })
    .from(phaseLayoutSnapshots)
    .innerJoin(eventPhases, and(eq(eventPhases.id, phaseLayoutSnapshots.eventPhaseId), eq(eventPhases.eventId, eventId), eq(eventPhases.spaceId, spaceId)))
    .orderBy(phaseLayoutSnapshots.eventPhaseId, desc(sql`coalesce(${phaseLayoutSnapshots.frozenAt}, ${phaseLayoutSnapshots.createdAt})`), desc(phaseLayoutSnapshots.id))
    .as("kept");
  const ofADay = tx.select({ planId: kept.planId }).from(kept).where(and(eq(kept.planId, configurations.id), eq(kept.status, "frozen")));
  const [layout] = await tx.select({ id: configurations.id })
    .from(configurations)
    .where(and(eq(configurations.spaceId, spaceId), isNull(configurations.deletedAt), or(exists(linked), exists(variant), exists(ofADay))))
    .limit(1);
  return layout !== undefined;
}

export async function isLinkedTo(tx: Transaction, eventId: string, planId: string): Promise<boolean> {
  const [link] = await tx.select({ id: eventConfigurationLinks.id })
    .from(eventConfigurationLinks)
    .where(and(eq(eventConfigurationLinks.eventId, eventId), eq(eventConfigurationLinks.configurationId, planId)))
    .limit(1);
  return link !== undefined;
}

/** Links the plan that this transaction made to its event, as the event's own source layout. */
export async function linkPlanToEvent(tx: Transaction, eventId: string, planId: string): Promise<readonly unknown[]> {
  return tx.insert(eventConfigurationLinks)
    .values({ eventId, configurationId: planId, linkType: "source_configuration" })
    .returning({ id: eventConfigurationLinks.id });
}
