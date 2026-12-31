import type { FastifyBaseLogger } from "fastify";
import { and, asc, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { basisWords, diaryBookingPath, resolveRotaTimeZone, rotaLocalDate, type ConfirmRule, type EventPlanAudienceRole } from "@omnitwin/types";
import { bookings, eventPlanNotifications, proposals, spaces, venues } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { factsOf, readyBookings, withoutSums } from "./booking-readiness.js";
import { notifyVenueRoles, type NoticeConn } from "./commercial-notifications.js";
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
// booking whose deposit, or whose recorded signature, is taken back and comes
// again is not told of twice; the first screen shows it for as long as it is
// ready.
//
// What was told goes when it is no longer so: the booking has ended or stands on
// another day, or nobody can say any longer what is on record for it, because
// the proposal is for another date (proposal-days.ts). Looked at wherever an
// event follows its bookings (event-binding.ts syncEventStatus), and before
// anything is told.
//
// The notice names the booking and nothing of anybody else's. Its link holds
// the booking's id, which is how an erasure finds it (people-erasure.ts).
// ---------------------------------------------------------------------------

/** Who may confirm a booking: the notice goes to each of these roles at the venue. */
const TOLD: readonly EventPlanAudienceRole[] = ["staff", "admin"];

const READY_TITLE = "Ready to confirm";

type BookingRow = typeof bookings.$inferSelect;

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
      const held = await tx.select().from(bookings)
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
      await dropUntrue(tx, venueId, held);
      await tellReady(tx, venueId, rule, held);
    });
  } catch (err) {
    log.error({ event: "booking.ready_notice_failed", proposalId, err }, "a booking may be ready to confirm, and its notice could not be written");
  }
}

/** After a change of this event's bookings, in its transaction: what was told of them and is no longer so goes, and one still ready is told of on its new day. */
export async function correctReadyNotices(tx: NoticeConn, venueId: string, eventId: string): Promise<void> {
  const rule = await confirmRuleOf(tx, venueId);
  if (rule === null) return;
  // One that is confirmed keeps its notice: it says what came before.
  const unconfirmed = await tx.select().from(bookings)
    .where(and(eq(bookings.eventId, eventId), or(ne(bookings.kind, "ink"), ne(bookings.status, "active"))));
  await tellReady(tx, venueId, rule, await dropUntrue(tx, venueId, unconfirmed));
}

/** Takes away the notices of these bookings that say what is no longer so, and answers whose they were. */
async function dropUntrue(tx: NoticeConn, venueId: string, rows: readonly BookingRow[]): Promise<readonly BookingRow[]> {
  if (rows.length === 0) return [];
  const notices = await tx.select({ id: eventPlanNotifications.id, path: eventPlanNotifications.actionPath }).from(eventPlanNotifications)
    .where(and(
      eq(eventPlanNotifications.venueId, venueId),
      sql`starts_with(${eventPlanNotifications.title}, ${READY_TITLE})`,
      inArray(sql`split_part(${eventPlanNotifications.actionPath}, '&booking=', 2)`, rows.map(({ id }) => id)),
    ));
  if (notices.length === 0) return [];
  const timeZone = await zoneOf(tx, venueId);
  const facts = await factsOf(tx, venueId, rows);
  const said = rows.map((booking) => ({ booking, of: notices.filter(({ path }) => path?.endsWith(booking.id) === true) }));
  const untrue = said.filter(({ booking, of }) => of.length > 0 && (booking.status !== "active" || facts.get(booking.id)?.unknown !== null
    || of.some(({ path }) => path !== pathTo(booking, timeZone))));
  if (untrue.length > 0) await tx.delete(eventPlanNotifications).where(inArray(eventPlanNotifications.id, untrue.flatMap(({ of }) => of.map(({ id }) => id))));
  return untrue.map(({ booking }) => booking);
}

/** Tells of each of these bookings that is ready and has not been told of. */
async function tellReady(tx: NoticeConn, venueId: string, rule: ConfirmRule, rows: readonly BookingRow[]): Promise<void> {
  const ready = await readyBookings(tx, venueId, rule, new Date(), rows.map(({ id }) => id));
  if (ready.length === 0) return;
  const facts = await factsOf(tx, venueId, ready);
  const timeZone = await zoneOf(tx, venueId);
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
      actionPath: pathTo(booking, timeZone),
    });
  }
}

async function zoneOf(tx: NoticeConn, venueId: string): Promise<string> {
  const [venue] = await tx.select({ timeZone: venues.timezone }).from(venues).where(eq(venues.id, venueId)).limit(1);
  return resolveRotaTimeZone(venue?.timeZone);
}

/** The Diary on the booking's day, with its drawer open. */
function pathTo(booking: Pick<BookingRow, "id" | "startsAt">, timeZone: string): string {
  return diaryBookingPath(rotaLocalDate(booking.startsAt.getTime(), timeZone), booking.id);
}
