import { and, asc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { ConfirmBasisSchema, addRotaDays, resolveRotaTimeZone } from "@omnitwin/types";
import { bookingConfirmations, bookings, proposalVersions, venues } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { isCalendarDate } from "./public-discovery.js";
import { venueOperationalDate } from "./revenue-analytics.js";

// ---------------------------------------------------------------------------
// Which of an event's bookings a proposal is for (T-1116), by their days.
//
// It is for the booking on the day that the version names, and for the event's
// others where the days follow one another without a gap: a Friday, its
// Saturday and its Sunday. Two Saturdays are two dates, and what is on record
// for one of them says nothing about the other. Provisional and confirmed
// bookings count alike: once the Saturday is confirmed, the Sunday still
// belongs to it.
//
// A day is the Diary's own, 04:00 to 04:00 on the venue's clock
// (venueOperationalDate), so an evening that ends after midnight is one day.
// Nothing of this is stored. It is read each time from the bookings as they
// stand: one moved, one let go in the middle, another version accepted.
// ---------------------------------------------------------------------------

type Reader = Pick<Database, "select">;

/** A booking's first and last day at the venue. */
export interface Days {
  readonly from: string;
  readonly to: string;
}

interface Booked {
  readonly id: string;
  readonly eventId: string | null;
  readonly enquiryId: string | null;
  readonly startsAt: Date;
  readonly endsAt: Date;
}

/** Whether a proposal is for a booking. unsaid: it names no day, and the event has bookings on more than one run of them. */
export type ForBooking = "this" | "another" | "unsaid";

export interface ProposalDays {
  /** Whether that version of the proposal is for the booking, with the day it names and the days the booking stands on. */
  readonly judge: (booking: Booked, proposal: { readonly id: string; readonly eventId: string | null }, version: number | null) =>
    { readonly verdict: ForBooking; readonly day: string | null; readonly own: Days; readonly run: Days };
  /** The day of a confirmed booking outside `run` that this deposit was on record for as it was confirmed, or null. An
   *  agreed one is the proposal's own, whichever request there was then or is now: it is one pot, however it came in. */
  readonly depositWentWith: (bookingId: string, run: Days, deposit: { readonly proposalId: string; readonly requestId: string | null; readonly agreed: boolean }) => string | null;
}

/** No day between them, or none of either's alone. */
function touch(one: Days, other: Days): boolean {
  return one.from <= addRotaDays(other.to, 1) && other.from <= addRotaDays(one.to, 1);
}

function within(day: Days, run: Days): boolean {
  return run.from <= day.from && day.to <= run.to;
}

/** The days that follow one another without a gap around `own`. */
function runAround(own: Days, booked: readonly Days[]): Days {
  const next = booked.find((days) => touch(days, own) && !within(days, own));
  if (next === undefined) return own;
  return runAround({ from: next.from < own.from ? next.from : own.from, to: next.to > own.to ? next.to : own.to }, booked);
}

/** The venue's own clock, by which its days are read. */
export async function zoneOfVenue(db: Reader, venueId: string): Promise<string> {
  const [venue] = await db.select({ timeZone: venues.timezone }).from(venues).where(eq(venues.id, venueId)).limit(1);
  return resolveRotaTimeZone(venue?.timeZone);
}

/** The days a booking stands on. One that ends as a day begins has none of that day. */
export function daysOfBooking({ startsAt, endsAt }: Pick<Booked, "startsAt" | "endsAt">, timeZone: string): Days {
  return { from: venueOperationalDate(startsAt.getTime(), timeZone), to: venueOperationalDate(endsAt.getTime() - 1, timeZone) };
}

/** The day a version of a proposal says it is for. */
export const versionDay = sql<string | null>`${proposalVersions.payload} #>> '{facts,eventDate}'`;
/** That day, and none where what it says is no day of the calendar. */
export const namedDay = (said: string | null): string | null => (said !== null && isCalendarDate(said) ? said : null);

/** Reads, once for all of these bookings, what their days and those of the proposals they could rest on are. */
export async function proposalDays(
  db: Reader,
  venueId: string,
  joined: readonly Booked[],
  proposals: readonly { readonly id: string; readonly eventId: string | null }[],
): Promise<ProposalDays> {
  const timeZone = await zoneOfVenue(db, venueId);
  const daysOf = (times: Pick<Booked, "startsAt" | "endsAt">): Days => daysOfBooking(times, timeZone);

  const eventIds = [...new Set([...joined, ...proposals].flatMap(({ eventId }) => eventId ?? []))];
  const enquiryIds = [...new Set(joined.flatMap(({ eventId, enquiryId }) => (eventId === null && enquiryId !== null ? [enquiryId] : [])))];
  const booked = eventIds.length + enquiryIds.length === 0 ? [] : await db.select({
    id: bookings.id, eventId: bookings.eventId, enquiryId: bookings.enquiryId, startsAt: bookings.startsAt, endsAt: bookings.endsAt,
  }).from(bookings)
    .where(and(
      eq(bookings.venueId, venueId),
      isNull(bookings.deletedAt),
      eq(bookings.status, "active"),
      inArray(bookings.kind, ["hold", "ink"]),
      or(
        eventIds.length === 0 ? undefined : inArray(bookings.eventId, eventIds),
        enquiryIds.length === 0 ? undefined : inArray(bookings.enquiryId, enquiryIds),
      ),
    ));

  const ids = proposals.map(({ id }) => id);
  const versions = ids.length === 0 ? [] : await db
    .select({ proposalId: proposalVersions.proposalId, version: proposalVersions.version, day: versionDay })
    .from(proposalVersions).where(inArray(proposalVersions.proposalId, ids));
  const named = new Map(versions.map(({ proposalId, version, day }) => [`${proposalId} ${String(version)}`, namedDay(day)]));

  // The bookings confirmed now that one of these proposals was on record for, each with its newest confirmation.
  const onOneOfThese = db.select({ id: bookingConfirmations.bookingId }).from(bookingConfirmations)
    .where(and(eq(bookingConfirmations.venueId, venueId), inArray(sql`${bookingConfirmations.basis} #>> '{accepted,proposalId}'`, ids)));
  const kept = ids.length === 0 ? [] : await db
    .select({ id: bookings.id, startsAt: bookings.startsAt, endsAt: bookings.endsAt, basis: bookingConfirmations.basis })
    .from(bookingConfirmations).innerJoin(bookings, eq(bookings.id, bookingConfirmations.bookingId))
    .where(and(isNull(bookings.deletedAt), eq(bookings.status, "active"), eq(bookings.kind, "ink"), inArray(bookings.id, onOneOfThese)))
    .orderBy(asc(bookingConfirmations.confirmedAt), asc(bookingConfirmations.id));
  const confirmed = [...new Map(kept.map((row) => [row.id, { ...row, basis: ConfirmBasisSchema.parse(row.basis) }])).values()];

  return {
    judge: (booking, proposal, version) => {
      // A booking with no event takes the proposal's when it is confirmed.
      const eventId = booking.eventId ?? proposal.eventId;
      const beside = booked.filter((other) => (eventId === null ? other.enquiryId === booking.enquiryId : other.eventId === eventId)).map(daysOf);
      const own = daysOf(booking);
      const run = runAround(own, beside);
      const day = named.get(`${proposal.id} ${String(version)}`) ?? null;
      const verdict = day === null
        ? beside.every((days) => within(days, run)) ? "this" : "unsaid"
        : within({ from: day, to: day }, run) ? "this" : "another";
      return { verdict, day, own, run };
    },
    depositWentWith: (bookingId, run, { proposalId, requestId, agreed }) => {
      const other = confirmed.find(({ id, basis, ...times }) => id !== bookingId && basis.deposit.state === "met"
        && basis.accepted.proposalId === proposalId && (agreed || basis.deposit.agreed === true || basis.deposit.requestId === requestId)
        && !touch(daysOf(times), run));
      return other === undefined ? null : daysOf(other).from;
    },
  };
}
