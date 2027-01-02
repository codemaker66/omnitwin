import { sql, type SQL } from "drizzle-orm";
import { configurations, eventConfigurationLinks, events } from "../db/schema.js";
import { outerColumn } from "../utils/outer-column.js";

// ---------------------------------------------------------------------------
// When the event that a layout is for is over, as the venue's diary has it.
//
// Two promises to people go by this moment, and by the same statement: that
// the note about guests' allergies goes after the event
// (services/dietary-retention.ts), and that the guests' names and needs do
// (services/plan-guest-day.ts). Read in two ways, one of them would one day
// keep something longer than people were told.
// ---------------------------------------------------------------------------

/**
 * The end of the latest event that the layout of the outer query's `configurations` row is for, or null: the events it is
 * linked to (each at the later of its own end and its live bookings', in case its dates lag a move), and the live
 * bookings made from the enquiries filed with it, at the later of the booking's end and its event's. greatest() and
 * max() skip the missing ones. Tables inside these subqueries are aliased, so each column binds to the table meant,
 * not the nearest with that name.
 */
export function latestEventEnd(): SQL<Date | null> {
  const liveBookingEnd = sql`(select max(live."ends_at") from "bookings" as live
    where live."event_id" = ${outerColumn(events.id)} and live."deleted_at" is null
      and live."status" = 'active' and live."kind" in ('hold', 'ink'))`;
  const linkedEventEnd = sql`(
    select max(greatest(coalesce(${events.endsAt}, ${events.startsAt}), ${liveBookingEnd}))
    from ${eventConfigurationLinks}
    join ${events} on ${events.id} = ${eventConfigurationLinks.eventId}
    where ${eventConfigurationLinks.configurationId} = ${outerColumn(configurations.id)}
      and ${events.deletedAt} is null
  )`;
  const enquiryBookingEnd = sql`(
    select max(greatest(booked."ends_at", coalesce(bound."ends_at", bound."starts_at")))
    from "enquiries" as asked
    join "bookings" as booked on booked."enquiry_id" = asked."id"
      and booked."deleted_at" is null and booked."status" = 'active' and booked."kind" in ('hold', 'ink')
    left join "events" as bound on bound."id" = booked."event_id" and bound."deleted_at" is null
    where asked."configuration_id" = ${outerColumn(configurations.id)}
  )`;
  return sql<Date | null>`greatest(${linkedEventEnd}, ${enquiryBookingEnd})`.mapWith(events.endsAt);
}
