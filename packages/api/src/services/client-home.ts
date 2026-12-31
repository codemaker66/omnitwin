import { and, asc, desc, eq, inArray, isNotNull, isNull, notInArray, or, sql } from "drizzle-orm";
import {
  CLIENT_HOME_PLAN_LIMIT,
  ClientHomeSchema,
  EVENT_ENDED_STATUSES,
  type ClientHome,
} from "@omnitwin/types";
import type { Database } from "../db/client.js";
import {
  configurations,
  eventConfigurationLinks,
  eventParticipants,
  events,
  layoutVariants,
  spaces,
  users,
  venues,
} from "../db/schema.js";
import { letsIn } from "./event-participation.js";

// ---------------------------------------------------------------------------
// The client's own home (fix-first 12): the events a person was let in to and
// the room plans they saved. Only their own rows, by user id; no role widens
// it, so a planner invited at a venue reads exactly what a client would, and
// never the venue's other customers.
//
// An event is listed by the rule the event page itself applies (letsIn,
// services/event-participation.ts), with or without a plan of theirs on it. A
// card here therefore always opens; being taken off takes the card with it. A
// plan is counted on its event, and names it, while it is their own, live and
// no public preview, in a live room of the event's venue, and linked as the
// source, an approved snapshot's source, or a live variant of that very event.
//
// An event that ended (cancelled; lost: every option went) will not happen,
// so it is neither coming up nor a past event that took place: it leaves the
// list, and the plans it held stand alone. Re-held, it comes back.
// ---------------------------------------------------------------------------

const PLAN_LINK_TYPES = ["source_configuration", "variant_configuration", "approved_snapshot_source"] as const;
const DIRECT_LINK_TYPES = ["source_configuration", "approved_snapshot_source"] as const;
const LIVE_VARIANT_STATUSES = ["draft", "candidate", "approved"] as const;

/** Both reads share one committed snapshot, so a plan never names an event
 *  the same answer leaves out. */
export async function loadClientHome(db: Database, userId: string): Promise<ClientHome> {
  return db.transaction(async (tx) => {
    const eventRows = await tx.select({
      event: {
        id: events.id,
        name: events.name,
        eventType: events.eventType,
        startsAt: events.startsAt,
        endsAt: events.endsAt,
        guestCount: events.guestCount,
      },
      venue: { id: venues.id, name: venues.name, timezone: venues.timezone },
    }).from(eventParticipants)
      .innerJoin(events, eq(events.id, eventParticipants.eventId))
      .innerJoin(venues, eq(venues.id, events.venueId))
      .innerJoin(users, eq(users.id, eventParticipants.userId))
      .where(and(eq(eventParticipants.userId, userId), letsIn(), notInArray(events.status, [...EVENT_ENDED_STATUSES])))
      .orderBy(sql`${events.startsAt} asc nulls last`, asc(events.name), asc(events.id));

    const listed = eventRows.map((row) => row.event.id);
    const linkRows = listed.length === 0 ? [] : await tx.select({ configurationId: configurations.id, eventId: events.id }).from(eventConfigurationLinks)
      .innerJoin(configurations, eq(configurations.id, eventConfigurationLinks.configurationId))
      .innerJoin(events, eq(events.id, eventConfigurationLinks.eventId))
      .innerJoin(spaces, and(eq(spaces.id, configurations.spaceId), eq(spaces.venueId, events.venueId)))
      .leftJoin(layoutVariants, eq(layoutVariants.id, eventConfigurationLinks.layoutVariantId))
      .where(and(
        inArray(eventConfigurationLinks.eventId, listed),
        eq(configurations.userId, userId),
        eq(configurations.venueId, events.venueId),
        eq(configurations.isPublicPreview, false),
        isNull(configurations.deletedAt),
        isNull(spaces.deletedAt),
        inArray(eventConfigurationLinks.linkType, [...PLAN_LINK_TYPES]),
        or(
          and(isNull(eventConfigurationLinks.layoutVariantId), inArray(eventConfigurationLinks.linkType, [...DIRECT_LINK_TYPES])),
          and(
            isNotNull(eventConfigurationLinks.layoutVariantId),
            eq(layoutVariants.eventId, events.id),
            eq(layoutVariants.configurationId, configurations.id),
            inArray(layoutVariants.status, [...LIVE_VARIANT_STATUSES]),
          ),
        ),
      ))
      .orderBy(asc(configurations.id));

    // The plans each event holds, counted once however many link rows name
    // them, and the event each plan names: of two, the one listed first.
    const plansOf = new Map(listed.map((id) => [id, new Set<string>()]));
    for (const row of linkRows) plansOf.get(row.eventId)?.add(row.configurationId);
    const eventOfPlan = new Map<string, string>();
    for (const [eventId, plans] of plansOf) for (const plan of plans) if (!eventOfPlan.has(plan)) eventOfPlan.set(plan, eventId);

    const ownPlans = and(
      eq(configurations.userId, userId),
      eq(configurations.isPublicPreview, false),
      eq(configurations.isTemplate, false),
      isNull(configurations.deletedAt),
      isNull(spaces.deletedAt),
      isNull(venues.deletedAt),
    );
    const [count] = await tx.select({ total: sql<number>`count(*)::int` })
      .from(configurations)
      .innerJoin(spaces, and(eq(spaces.id, configurations.spaceId), eq(spaces.venueId, configurations.venueId)))
      .innerJoin(venues, eq(venues.id, configurations.venueId))
      .where(ownPlans);
    const planRows = await tx.select({
      id: configurations.id,
      name: configurations.name,
      updatedAt: configurations.updatedAt,
      space: { id: spaces.id, name: spaces.name },
      venue: { id: venues.id, name: venues.name },
    }).from(configurations)
      .innerJoin(spaces, and(eq(spaces.id, configurations.spaceId), eq(spaces.venueId, configurations.venueId)))
      .innerJoin(venues, eq(venues.id, configurations.venueId))
      .where(ownPlans)
      .orderBy(desc(configurations.updatedAt), asc(configurations.id))
      .limit(CLIENT_HOME_PLAN_LIMIT);

    return ClientHomeSchema.parse({
      events: eventRows.map((row) => ({
        ...row.event,
        startsAt: row.event.startsAt?.toISOString() ?? null,
        endsAt: row.event.endsAt?.toISOString() ?? null,
        venue: row.venue,
        layoutCount: plansOf.get(row.event.id)?.size ?? 0,
      })),
      plans: planRows.map((plan) => ({
        ...plan,
        updatedAt: plan.updatedAt.toISOString(),
        eventId: eventOfPlan.get(plan.id) ?? null,
      })),
      planTotal: count?.total ?? 0,
    });
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}
