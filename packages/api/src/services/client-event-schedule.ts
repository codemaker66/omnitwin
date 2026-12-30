import { and, asc, eq, isNotNull, isNull, ne, or } from "drizzle-orm";
import {
  ClientEventScheduleSchema,
  PlatformRoleSchema,
  type ClientEventSchedule,
} from "@omnitwin/types";
import type { Database } from "../db/client.js";
import {
  bookings,
  configurations,
  enquiries,
  eventConfigurationLinks,
  eventPhases,
  events,
  layoutVariants,
  spaces,
  users,
  venues,
} from "../db/schema.js";
import { canManageVenue } from "../utils/query.js";
import { bookingNameForTheClient } from "./enquiry-event.js";
import { maySeeEvent } from "./event-participation.js";

type Reader = Pick<Database, "select">;

/**
 * Authorization and projection share one committed database snapshot. Somebody
 * on the client's side is let in by maySeeEvent (event-participation.ts) and by
 * nothing else: no plan of theirs, creator, email, CRM label or historical
 * snapshot. Reads starting after they were taken off, or after a change of
 * role, observe it; an already-started read is scoped to its repeatable-read
 * snapshot.
 *
 * The grant on its own: the reader as stored now, the event and its venue, and
 * the layouts the reader is shown on it (their own live, linked plans; for the
 * house all of the event's), which may be none; null refuses. A layout asked
 * for by id has to be one of them. Run it inside the caller's repeatable-read
 * transaction so the grant and the data the caller reads next are one snapshot
 * (loadClientEventSchedule, and the event's planning context).
 */
export async function readEventScheduleGrant(
  tx: Reader,
  userId: string,
  eventId: string,
  configurationId?: string,
) {
  const [actor] = await tx.select({
    role: users.role,
    platformRole: users.platformRole,
    venueId: users.venueId,
  }).from(users).where(eq(users.id, userId)).limit(1);
  if (actor === undefined) return null;
  const platformRole = PlatformRoleSchema.safeParse(actor.platformRole);
  if (!platformRole.success) return null;

  const [context] = await tx.select({
    event: {
      id: events.id,
      venueId: events.venueId,
      name: events.name,
      eventType: events.eventType,
      status: events.status,
      startsAt: events.startsAt,
      endsAt: events.endsAt,
      guestCount: events.guestCount,
    },
    venue: { id: venues.id, name: venues.name, timezone: venues.timezone },
  }).from(events)
    .innerJoin(venues, eq(venues.id, events.venueId))
    .where(and(eq(events.id, eventId), isNull(events.deletedAt), isNull(venues.deletedAt)))
    .limit(1);
  if (context === undefined) return null;
  const managesVenue = canManageVenue({ ...actor, platformRole: platformRole.data }, context.venue.id);
  if (!managesVenue && !(await maySeeEvent(tx, userId, eventId))) return null;

  const links = await tx.select({
    id: configurations.id,
    name: configurations.name,
    space: { id: spaces.id, name: spaces.name },
  }).from(eventConfigurationLinks)
    .innerJoin(configurations, eq(configurations.id, eventConfigurationLinks.configurationId))
    .innerJoin(spaces, and(eq(spaces.id, configurations.spaceId), eq(spaces.venueId, context.venue.id)))
    .leftJoin(layoutVariants, eq(layoutVariants.id, eventConfigurationLinks.layoutVariantId))
    .where(and(
      eq(eventConfigurationLinks.eventId, context.event.id),
      eq(configurations.venueId, context.venue.id),
      isNull(configurations.deletedAt),
      isNull(spaces.deletedAt),
      eq(configurations.isPublicPreview, false),
      configurationId === undefined ? undefined : eq(configurations.id, configurationId),
      // Whoever is let in reads their own plans here, never another person's.
      managesVenue ? undefined : eq(configurations.userId, userId),
      or(
        eq(eventConfigurationLinks.linkType, "source_configuration"),
        eq(eventConfigurationLinks.linkType, "variant_configuration"),
        eq(eventConfigurationLinks.linkType, "approved_snapshot_source"),
      ),
      // A variant link without its live variant is no layout of the event's now.
      or(
        and(isNull(eventConfigurationLinks.layoutVariantId), or(
          eq(eventConfigurationLinks.linkType, "source_configuration"),
          eq(eventConfigurationLinks.linkType, "approved_snapshot_source"),
        )),
        and(
          isNotNull(eventConfigurationLinks.layoutVariantId),
          eq(layoutVariants.eventId, context.event.id),
          eq(layoutVariants.configurationId, configurations.id),
          or(eq(layoutVariants.status, "draft"), eq(layoutVariants.status, "candidate"), eq(layoutVariants.status, "approved")),
        ),
      ),
    ))
    .orderBy(asc(configurations.name), asc(configurations.id));
  if (configurationId !== undefined && links.length === 0) return null;
  return { actor: { ...actor, platformRole: platformRole.data }, context, managesVenue, links };
}

export type EventScheduleGrant = NonNullable<Awaited<ReturnType<typeof readEventScheduleGrant>>>;

export async function loadClientEventSchedule(
  db: Database,
  userId: string,
  eventId: string,
  configurationId?: string,
): Promise<ClientEventSchedule | null> {
  return db.transaction(async (tx) => {
    const grant = await readEventScheduleGrant(tx, userId, eventId, configurationId);
    if (grant === null) return null;
    const { context, links } = grant;

    const phases = await tx.select({
      id: eventPhases.id,
      name: eventPhases.name,
      startsAt: eventPhases.startsAt,
      durationMinutes: eventPhases.durationMinutes,
      space: { id: spaces.id, name: spaces.name },
    }).from(eventPhases)
      .leftJoin(spaces, and(
        eq(spaces.id, eventPhases.spaceId), eq(spaces.venueId, context.venue.id), isNull(spaces.deletedAt),
      ))
      .where(and(eq(eventPhases.eventId, context.event.id), or(isNull(eventPhases.spaceId), isNotNull(spaces.id))))
      .orderBy(asc(eventPhases.sortOrder), asc(eventPhases.id));

    // Goal 19 S4: the slots the client may ask the house about — the event's
    // live bookings in this venue's rooms. A departed booking (released,
    // cancelled, expired, lost), a deleted one, or a sales prospect is not a
    // slot the house holds, so none of them is offered.
    const slots = await tx.select({
      bookingId: bookings.id,
      kind: bookings.kind,
      title: bookings.title,
      space: { id: spaces.id, name: spaces.name },
      startsAt: bookings.startsAt,
      endsAt: bookings.endsAt,
      // Side by side, not as one object: an outer join's object is read as
      // absent when its first column is empty, and a caller has no address.
      askedByEmail: enquiries.email,
      askedByPhone: enquiries.guestPhone,
    }).from(bookings)
      .innerJoin(spaces, and(eq(spaces.id, bookings.spaceId), eq(spaces.venueId, context.venue.id), isNull(spaces.deletedAt)))
      .leftJoin(enquiries, and(eq(enquiries.id, bookings.enquiryId), eq(enquiries.venueId, context.venue.id)))
      .where(and(
        eq(bookings.eventId, context.event.id),
        eq(bookings.venueId, context.venue.id),
        eq(bookings.status, "active"),
        isNull(bookings.deletedAt),
        ne(bookings.kind, "prospect"),
      ))
      .orderBy(asc(bookings.startsAt), asc(bookings.id));

    return ClientEventScheduleSchema.parse({
      event: {
        ...context.event,
        startsAt: context.event.startsAt?.toISOString() ?? null,
        endsAt: context.event.endsAt?.toISOString() ?? null,
      },
      venue: context.venue,
      scheduleState: "working",
      phases: phases.map((phase) => ({ ...phase, startsAt: phase.startsAt?.toISOString() ?? null })),
      layouts: [...new Map(links.map((layout) => [layout.id, layout])).values()],
      slots: slots.map(({ askedByEmail, askedByPhone, ...slot }) => ({
        ...slot,
        title: bookingNameForTheClient(slot.title, { email: askedByEmail, guestPhone: askedByPhone }, context.event, context.venue.timezone),
        startsAt: slot.startsAt.toISOString(),
        endsAt: slot.endsAt.toISOString(),
      })),
    });
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}
