import type { FastifyBaseLogger } from "fastify";
import { and, asc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { basisWords, diaryBookingPath, resolveRotaTimeZone, rotaLocalDate, type EventPlanAudienceRole } from "@omnitwin/types";
import { bookings, eventPlanNotifications, proposals, spaces, venues } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { factsOf, readyBookings, withoutSums } from "./booking-readiness.js";
import { notifyVenueRoles } from "./commercial-notifications.js";
import { confirmRuleOf } from "./confirm-rule.js";
import { formatVenueDay } from "../utils/venue-day.js";

// ---------------------------------------------------------------------------
// The last thing the venue's rule asks for has arrived (T-1116): whoever may
// confirm the booking is told once that it is ready. Called beside the request
// (db/connection-wait.ts) after an acceptance, a signature or a deposit is
// kept, and never a condition of it.
//
// Told once: each booking is held while it is looked at, so of a signature and
// a deposit that land together the second finds what the first wrote. A
// booking whose deposit is taken back and comes again is not told of twice;
// the first screen shows it for as long as it is ready.
//
// The notice names the booking and nothing of anybody else's. Its link holds
// the booking's id, which is how an erasure finds it (people-erasure.ts).
// ---------------------------------------------------------------------------

/** Who may confirm a booking: the notice goes to each of these roles at the venue. */
const TOLD: readonly EventPlanAudienceRole[] = ["staff", "admin"];

const READY_TITLE = "Ready to confirm";

/** Tells the venue about each booking of this proposal that is ready now and has not been told of. */
export async function tellReadyBookings(db: Database, proposalId: string, log: Pick<FastifyBaseLogger, "error">): Promise<void> {
  try {
    await db.transaction(async (tx) => {
      const [proposal] = await tx.select({ venueId: proposals.venueId, eventId: proposals.eventId, enquiryId: proposals.enquiryId })
        .from(proposals).where(eq(proposals.id, proposalId)).limit(1);
      if (proposal === undefined || (proposal.eventId === null && proposal.enquiryId === null)) return;
      const { venueId } = proposal;
      const rule = await confirmRuleOf(tx, venueId);
      if (rule === null) return;
      // Held before their facts are read, by id, as every writer takes bookings.
      const held = await tx.select({ id: bookings.id }).from(bookings)
        .where(and(
          eq(bookings.venueId, venueId),
          isNull(bookings.deletedAt),
          eq(bookings.status, "active"),
          inArray(bookings.kind, ["hold", "prospect"]),
          or(
            proposal.eventId === null ? undefined : eq(bookings.eventId, proposal.eventId),
            proposal.enquiryId === null ? undefined : eq(bookings.enquiryId, proposal.enquiryId),
          ),
        ))
        .orderBy(asc(bookings.id))
        .for("no key update");
      const ready = await readyBookings(tx, venueId, rule, new Date(), held.map(({ id }) => id));
      if (ready.length === 0) return;
      const facts = await factsOf(tx, venueId, ready);
      const [venue] = await tx.select({ timeZone: venues.timezone }).from(venues).where(eq(venues.id, venueId)).limit(1);
      const timeZone = resolveRotaTimeZone(venue?.timeZone);
      const rooms = new Map((await tx.select({ id: spaces.id, name: spaces.name }).from(spaces)
        .where(inArray(spaces.id, ready.map(({ spaceId }) => spaceId)))).map(({ id, name }) => [id, name]));
      for (const booking of ready) {
        const found = facts.get(booking.id);
        if (found === undefined) continue;
        const [told] = await tx.select({ id: eventPlanNotifications.id }).from(eventPlanNotifications)
          .where(and(
            eq(eventPlanNotifications.venueId, venueId),
            sql`starts_with(${eventPlanNotifications.title}, ${READY_TITLE})`,
            sql`${eventPlanNotifications.actionPath} like ${`/diary?goto=%&booking=${booking.id}`}`,
          )).limit(1);
        if (told !== undefined) continue;
        await notifyVenueRoles(tx, {
          venueId,
          audienceRoles: TOLD,
          title: `${READY_TITLE}: ${booking.title}`,
          body: `What this venue asks for before it confirms a booking is on record for ${booking.title}, ${formatVenueDay(booking.startsAt, timeZone)}, ${rooms.get(booking.spaceId) ?? "its room"}: `
            + `${basisWords(rule, withoutSums(found.basis))}. It stays provisional until somebody confirms it.`,
          severity: "info",
          actionPath: diaryBookingPath(rotaLocalDate(booking.startsAt.getTime(), timeZone), booking.id),
        });
      }
    });
  } catch (err) {
    log.error({ event: "booking.ready_notice_failed", proposalId, err }, "a booking may be ready to confirm, and its notice could not be written");
  }
}
