import { and, desc, eq, inArray, isNull, notInArray, sql, type SQL } from "drizzle-orm";
import { HOLDABLE_ENQUIRY_STATES, isPipelineEventStatus, isRoomSetupPhase } from "@omnitwin/types";
import { bookingMove, venueTimeZone, type BookingTimes } from "./supplier-arrivals.js";
import {
  EVENT_BOUND_BOOKING_KINDS,
  EVENT_CONFIRMED_STATUSES,
  EVENT_PIPELINE_STATUSES,
  EventStatusSchema,
  SENT_PROPOSAL_STATUSES,
  bookingKindNeedsEvent,
  defaultEventPhaseInputs,
  deriveEventStatus,
  diarySpeaksForEvent,
  EnquiryStatusSchema,
  enquiryMayBecomeEvent,
  eventNameFor,
  statusOfEmptiedEvent,
  summariseEventBookings,
  type EventStatus,
} from "@omnitwin/types";
import { z } from "zod";
import type { Database } from "../db/client.js";
import { bookings, enquiries, eventPhases, events, proposals, venues } from "../db/schema.js";
import { titleWithoutCallersNumber } from "./enquiry-contact.js";
import type { MadeForKind } from "./events-made-for.js";
import { correctReadyNotices } from "./ready-notice.js";

// ---------------------------------------------------------------------------
// The bind (event-spine Phase A, migration 0090; the enquiry's link, the
// spine's links migration).
//
// Every writer of a hold or an ink calls bindBookingToEvent inside the SAME
// transaction as its booking write, then syncEventStatus once the booking is
// written. The writers today: createBookingCore, updateBookingCore and
// transitionBookingCore (services/booking-mutations.ts, which the REST routes
// and the /ws/diary commands share), the enquiry conversion
// (routes/bookings.ts POST /from-enquiry) and the client's proposed window
// (services/window-proposals.ts). Rows written straight into the table (the
// seed's demo week, database fixtures, and the switching-day importer when
// it lands) go through insertBoundBookings below, which binds the same way.
// The bookings_bound_to_event CHECK refuses a hold or ink that skipped both.
//
// Joining is never a guess. A booking joins:
//   - the event its writer names (checked to be at the booking's venue), or
//   - its enquiry's own event (enquiries.event_id, when it names a live event
//     of the enquiry's venue), or
//   - the event its enquiry's other bookings already have;
// otherwise a new event is made from the booking: its title (without one,
// its occasion and day: eventNameFor in @omnitwin/types, a day that follows
// the event's start in syncEventStatus), type and times, a draft until
// syncEventStatus derives its status from the bookings. The enquiry row is
// locked first, so two holds pencilled at once from one enquiry join one
// event rather than making two.
//
// The enquiry's link is kept in step. A booking bound through its enquiry
// writes the enquiry's event_id to the event it joined when they differ
// (setEnquiryEvent), unless the enquiry is a draft or asks to book nothing
// (enquiryMayBecomeEvent in @omnitwin/types): such an enquiry never has an
// event, and its bookings bind as they always did. Nor is the link written
// when anything else of the enquiry's own (its bookings, deals, proposals or
// floor plan) reaches a different live event: the join of old records lists
// such an enquiry for a person, and the bind does not choose for them; the
// booking still joins its event as before. (An enquiry whose link already
// names a deleted event is not listed, since the join reads only enquiries
// with no link: its link stays, and the spine's count shows it as a link to a
// closed event.) A booking a person moves
// to another event takes the link with it when it was the enquiry's last
// live booking in the old event (followBookingToEvent; a released or
// cancelled one left there does not count). The link is moved, never
// emptied (a database trigger holds that).
//
// Lock order: a booking path locks its bookings first, then the enquiry, then
// the event (syncEventStatus), and takes the enquiry and the event FOR NO
// KEY UPDATE, never FOR UPDATE: a row written with a key to either (a
// booking, a viewing) takes FOR KEY SHARE on it through the foreign key, and
// FOR UPDATE waits on that share, then deadlocks when its holder wants the
// same row. The enquiry is locked before any row referencing it is inserted
// in the same transaction. updateEventCore takes the event's enquiries and its
// deal first when it carries a number to them, then the event, all FOR NO KEY
// UPDATE, and only reads bookings, so the two never wait on each other in a
// cycle. A booking moved
// to another event locks both events before it writes the booking, so it
// takes its enquiry before them (lockEnquiryOfMovedBooking), ahead of the
// read of the enquiry's link that follows the write (followBookingToEvent).
// ---------------------------------------------------------------------------

/** The database or a transaction on it (nesting makes a savepoint). */
export type BindConn = Database | Parameters<Parameters<Database["transaction"]>[0]>[0];

/** What a new event takes from the booking (or enquiry) that brings it into being. */
export interface EventSeed {
  readonly venueId: string;
  readonly title: string;
  readonly eventType: string | null;
  /** Null for an event made for an enquiry before any booking gives it dates. */
  readonly startsAt: Date | null;
  readonly endsAt: Date | null;
  readonly createdBy: string | null;
  /** The client's name where the booking came from an enquiry. */
  readonly clientName?: string | null;
  /** Set only by the seed, as on its bookings (migration 0073). */
  readonly fixtureSource?: string | null;
  /** The record a live writer makes the event for and names it from (makeEnquiryEvent, eventOfItsOwn), kept on
   *  the event (made_for_kind, made_for_id) so every rule that follows a copied name finds it (eventsMadeFor). The
   *  bind gives it for a booking of an enquiry; an event made for a booking with none is made for no record. */
  readonly madeFor?: { readonly kind: MadeForKind; readonly id: string };
}

export type BindTarget =
  /** Join the event the writer names. */
  | { readonly join: "event"; readonly eventId: string }
  /** Join the enquiry's own event, else the one its bookings already have,
   *  else make one; and keep the enquiry's link in step. */
  | { readonly join: "enquiry"; readonly enquiryId: string }
  /** Make a new event. */
  | { readonly join: "new" };

export type BindOutcome =
  | { readonly ok: true; readonly eventId: string; readonly created: boolean }
  | { readonly ok: false; readonly code: "EVENT_VENUE_MISMATCH" | "ENQUIRY_VENUE_MISMATCH" };

export interface EventStatusChange {
  readonly eventId: string;
  readonly from: EventStatus;
  readonly to: EventStatus;
}

/** The default phases a new event of this occasion starts with, as POST /events
 *  gives them: no room and no time yet, and every evidence field honestly "not
 *  checked". An occasion changed later changes none of them. */
export function defaultEventPhaseRows(eventId: string, occasion: string | null): (typeof eventPhases.$inferInsert)[] {
  return defaultEventPhaseInputs(occasion).map((phase, index) => ({
    eventId,
    templateKey: phase.templateKey,
    name: phase.name,
    sortOrder: index,
    startsAt: null,
    durationMinutes: phase.durationMinutes,
    guestCount: null,
    opsTasksCount: phase.opsTasksCount,
    reviewGatesCount: phase.reviewGatesCount,
    densityStatus: "not_checked",
    densityLabel: "Density not checked",
    staffConflictsStatus: "not_checked",
    staffConflictsLabel: "Staff conflicts not checked",
    notes: phase.notes,
  }));
}

/** events.event_type holds this many characters; an enquiry's may hold 100. */
const EVENT_TYPE_LENGTH = 80;

/** An occasion as an event and a booking hold it: trimmed (as JavaScript trims), none when blank, then cut by
 *  characters to the column, as the join's left() cuts it. */
export function occasionAsHeld(occasion: string | null | undefined): string | null {
  const trimmed = occasion?.trim() ?? "";
  return trimmed === "" ? null : Array.from(trimmed).slice(0, EVENT_TYPE_LENGTH).join("");
}

/** The name and occasion createEventFor stores for an event made from a seed: the occasion as it is held, and the
 *  name eventNameFor makes from the seed's title, that occasion and the venue's day of its start. */
export function eventNameOfSeed(
  seed: Pick<EventSeed, "title" | "eventType" | "startsAt">,
  timeZone: string,
): { readonly name: string; readonly eventType: string | null } {
  const eventType = occasionAsHeld(seed.eventType);
  return { name: eventNameFor({ title: seed.title, eventType, startsAt: seed.startsAt, timeZone }), eventType };
}

/** A new event for a booking or an enquiry. Headcounts stay unknown (0 and
 *  null) until someone enters them; nothing is copied that nobody stated. It
 *  is named by the seed's title, or, when it has none it can use, by its
 *  occasion and the venue's own day of its start, or by the occasion alone
 *  when it has no start (eventNameFor): an event named "" failed every read
 *  of its name, the client's schedule and home, the Diary range and the
 *  room's timeline among them. The occasion is trimmed (as JavaScript trims),
 *  none when blank, then cut to the column's width, as the join of old
 *  records stores it, so a hold's, a writer's and the join's events store
 *  the same; the name is made from it as stored, so syncEventStatus still
 *  knows the name for a made one. */
export async function createEventFor(conn: BindConn, seed: EventSeed): Promise<string> {
  const [venue] = await conn.select({ timeZone: venues.timezone }).from(venues).where(eq(venues.id, seed.venueId)).limit(1);
  if (venue === undefined) throw new Error("A new event's venue is missing");
  const named = eventNameOfSeed(seed, venue.timeZone);
  const [created] = await conn.insert(events).values({
    venueId: seed.venueId,
    createdBy: seed.createdBy,
    name: named.name,
    eventType: named.eventType,
    status: "draft",
    startsAt: seed.startsAt,
    endsAt: seed.endsAt,
    guestCount: 0,
    clientName: seed.clientName ?? null,
    fixtureSource: seed.fixtureSource ?? null,
    // What a live writer made it for, in the same INSERT; none for the event of a booking with no enquiry.
    madeForKind: seed.madeFor?.kind ?? null,
    madeForId: seed.madeFor?.id ?? null,
  }).returning({ id: events.id });
  if (created === undefined) throw new Error("Event insert returned no row");
  await conn.insert(eventPhases).values(defaultEventPhaseRows(created.id, named.eventType));
  return created.id;
}

/** bookings.title holds this many characters, and never none (booking.ts); a longer title is cut there. */
export const BOOKING_TITLE_LENGTH = 200;

/**
 * A booking's title, or "" when it is only its enquiry's email cut short. The
 * hold made for an enquiry that gave no name is titled by the enquiry's email,
 * alone or before its occasion ("jane@example.com — Wedding": the public route
 * files such an enquiry under its email; enquiryTitleName in
 * routes/bookings.ts). That is right for the hold, which staff work from. An
 * event is never named by it: eventNameFor counts a title holding an email
 * address as no title, at creation and on every screen. The one title it
 * cannot see is an address long enough to fill the title's 200 characters,
 * cut there before its domain: only the bind, which reads the enquiry, knows
 * it is an address.
 */
export function titleWithoutEnquiryEmail(title: string, email: string | null): string {
  const said = title.trim().toLowerCase();
  const address = email?.trim().toLowerCase() ?? "";
  return address !== "" && said.length >= BOOKING_TITLE_LENGTH && address.startsWith(said) ? "" : title;
}

/**
 * The event a booking of the enquiry joins: the enquiry's own link when that
 * names a live event of its venue; otherwise the event its bookings have (a
 * live booking's first, then the newest), even when they sit in more than
 * one; otherwise null. That last choice is for the booking only: the bind
 * writes it as the enquiry's link only when nothing else of the enquiry's
 * reaches another live event (enquiryReachesAnotherEvent). Call it with the
 * enquiry row locked (FOR NO KEY UPDATE), so what it reads cannot change
 * before the caller acts.
 */
export async function enquiryEventOf(
  conn: BindConn,
  enquiry: { readonly id: string; readonly venueId: string; readonly eventId: string | null },
): Promise<string | null> {
  if (enquiry.eventId !== null) {
    const [own] = await conn.select({ id: events.id })
      .from(events)
      .where(and(eq(events.id, enquiry.eventId), eq(events.venueId, enquiry.venueId), isNull(events.deletedAt)))
      .limit(1);
    if (own !== undefined) return own.id;
  }
  const [joined] = await conn.select({ eventId: events.id })
    .from(bookings)
    .innerJoin(events, and(
      eq(events.id, bookings.eventId),
      eq(events.venueId, enquiry.venueId),
      isNull(events.deletedAt),
    ))
    .where(and(
      eq(bookings.enquiryId, enquiry.id),
      eq(bookings.venueId, enquiry.venueId),
      isNull(bookings.deletedAt),
    ))
    .orderBy(desc(sql`${bookings.status} = 'active'`), desc(bookings.createdAt), desc(bookings.id))
    .limit(1);
  return joined?.eventId ?? null;
}

/** Point the enquiry at an event of its venue (the key (event_id, venue_id)
 *  refuses another venue's). Moving it is this same write; the link is never
 *  emptied. Call with the enquiry row locked. */
export async function setEnquiryEvent(conn: BindConn, enquiryId: string, eventId: string): Promise<void> {
  await conn.update(enquiries).set({ eventId }).where(eq(enquiries.id, enquiryId));
}

/**
 * The enquiry's lock for a booking a person is moving to another event, taken
 * before the move locks the two events (the lock order: bookings, the
 * enquiry, the event). The move reads the enquiry's link only once the
 * booking is written (followBookingToEvent), with both events already held:
 * first taken there, the enquiry would be waited for by a move holding the
 * events, while its holder waited for one of them. Every writer that takes
 * an enquiry and then an event is such a holder: a hold made from the
 * enquiry or bound through it (the status sync takes the event), an edit of
 * its name (it follows onto the events the join made), an erasure. Locks
 * exactly when followBookingToEvent will, for a booking with an enquiry
 * moving from one event to another, and FOR NO KEY UPDATE as it does;
 * otherwise nothing. Call with the booking locked and no event locked yet.
 */
export async function lockEnquiryOfMovedBooking(
  conn: BindConn,
  move: { readonly enquiryId: string | null; readonly fromEventId: string | null; readonly toEventId: string | null },
): Promise<void> {
  const { enquiryId, fromEventId, toEventId } = move;
  if (enquiryId === null || fromEventId === null || toEventId === null || fromEventId === toEventId) return;
  await conn.select({ id: enquiries.id }).from(enquiries).where(eq(enquiries.id, enquiryId)).for("no key update");
}

/**
 * A booking a person moved to another event takes its enquiry's link with
 * it: when the enquiry's link named the event the booking left, and no other
 * live (active, undeleted) booking of the enquiry is left there, the link
 * moves to the booking's new event. Otherwise nothing. A released or
 * cancelled booking can never be moved again and keeps its event, so it never
 * holds the link: the bind prefers live bookings the same way. Call after the
 * booking is written to its new event, in the same transaction, with the
 * booking locked. The enquiry is read under its lock (FOR NO KEY UPDATE),
 * which comes after the booking and before any event in the lock order: a
 * caller that locks events before it writes the booking (the Diary's move
 * takes both) takes the enquiry first, with lockEnquiryOfMovedBooking, and
 * the lock asked for here is then one its transaction already holds.
 */
export async function followBookingToEvent(
  conn: BindConn,
  move: { readonly enquiryId: string | null; readonly fromEventId: string | null; readonly toEventId: string },
): Promise<void> {
  const { enquiryId, fromEventId, toEventId } = move;
  if (enquiryId === null || fromEventId === null || fromEventId === toEventId) return;
  const [enquiry] = await conn.select({ eventId: enquiries.eventId })
    .from(enquiries)
    .where(eq(enquiries.id, enquiryId))
    .limit(1)
    .for("no key update");
  if (enquiry?.eventId !== fromEventId) return;
  const [left] = await conn.select({ id: bookings.id })
    .from(bookings)
    .where(and(
      eq(bookings.enquiryId, enquiryId),
      eq(bookings.eventId, fromEventId),
      eq(bookings.status, "active"),
      isNull(bookings.deletedAt),
    ))
    .limit(1);
  if (left === undefined) await setEnquiryEvent(conn, enquiryId, toEventId);
}

/**
 * The event a hold or ink belongs to: the one named, its enquiry's own, the
 * one its enquiry's bookings already have, or a new one. Bound through an
 * enquiry that may have an event, the enquiry's link is written to it, unless
 * anything else of the enquiry's own (its bookings, deals, proposals or floor
 * plan, or what a proposal of it with no event reaches) reaches a different
 * live event of its venue: then the link is left as
 * it is. An empty one is for the join's list; one that names a deleted event
 * stays, and the spine's count shows it. Call inside the booking write's
 * transaction, before the booking is inserted.
 */
export async function bindBookingToEvent(conn: BindConn, seed: EventSeed, target: BindTarget): Promise<BindOutcome> {
  if (target.join === "event") {
    const [row] = await conn.select({ id: events.id, venueId: events.venueId })
      .from(events)
      .where(and(eq(events.id, target.eventId), isNull(events.deletedAt)))
      .limit(1);
    if (row === undefined || row.venueId !== seed.venueId) return { ok: false, code: "EVENT_VENUE_MISMATCH" };
    return { ok: true, eventId: row.id, created: false };
  }

  if (target.join === "new") return { ok: true, eventId: await createEventFor(conn, seed), created: true };

  // FOR NO KEY UPDATE still serialises two binds of one enquiry, and does not
  // wait on another writer's key share of it (a viewing's insert).
  const [enquiry] = await conn.select({
    id: enquiries.id,
    venueId: enquiries.venueId,
    email: enquiries.email,
    guestPhone: enquiries.guestPhone,
    eventId: enquiries.eventId,
    state: enquiries.state,
    eventType: enquiries.eventType,
    configurationId: enquiries.configurationId,
  })
    .from(enquiries)
    .where(eq(enquiries.id, target.enquiryId))
    .limit(1)
    .for("no key update");
  if (enquiry === undefined || enquiry.venueId !== seed.venueId) return { ok: false, code: "ENQUIRY_VENUE_MISMATCH" };
  const joined = await enquiryEventOf(conn, enquiry);
  // A new event is named from the booking's title, unless that is only the
  // enquiry's email cut short (eventNameFor sees any other address), and
  // without the number a caller who gave no name is filed under. It is
  // made for the enquiry, whose name that title and its client can hold, and
  // says so: a booking moved out of it since takes the enquiry's link along.
  const eventId = joined ?? await createEventFor(conn, {
    ...seed,
    title: titleWithoutCallersNumber(titleWithoutEnquiryEmail(seed.title, enquiry.email), enquiry.guestPhone),
    madeFor: { kind: "enquiry", id: enquiry.id },
  });
  const state = EnquiryStatusSchema.safeParse(enquiry.state);
  if (eventId !== enquiry.eventId && state.success
    && enquiryMayBecomeEvent({ state: state.data, eventType: enquiry.eventType })
    && !(await enquiryReachesAnotherEvent(conn, enquiry, eventId))) {
    await setEnquiryEvent(conn, enquiry.id, eventId);
  }
  return { ok: true, eventId, created: joined === null };
}

/** What of an enquiry's own reaches a live event of its venue (readEnquiryReach). */
export interface EnquiryReach {
  /** The live events its undeleted bookings sit in (A), together with those its
   *  undeleted deals and proposals are joined to (C): the join's M. */
  readonly held: readonly string[];
  /** The live events its floor plan is linked to (B). */
  readonly plan: readonly string[];
  /** The live events its undeleted proposals with no event reach (the join's
   *  proposals_reach, read for the enquiry's proposals). */
  readonly proposals: readonly string[];
  /** The live events the deals of its undeleted proposals with no event are
   *  in, where the deal is not the enquiry's own (another enquiry's, or none's):
   *  the join's other_deals, which decide only when nothing of its own reaches
   *  an event. */
  readonly crossDeals: readonly string[];
}

const EnquiryReachRow = z.object({
  held: z.array(z.string()), plan: z.array(z.string()), proposals: z.array(z.string()), cross_deals: z.array(z.string()),
});

/**
 * What of the enquiry's own reaches a live event of its venue, read as the
 * join of old records reads it (step 1 of spine_join_old_records, the spine's
 * links migration): (A) the events its undeleted bookings sit in; (C) those its
 * undeleted deals (source_enquiry_id) and undeleted proposals (enquiry_id) are
 * joined to; (B) those its floor plan is linked to (event_configuration_links);
 * and what its undeleted proposals with no event reach, as the join's
 * proposals_reach reads them for an enquiry: a proposal's deal's live event
 * when the deal is the enquiry's own (a proposal under another enquiry's deal,
 * or under a deal with no enquiry, is read apart by the join, and that deal's
 * event is none of the enquiry's own paths); the live event its deposit request
 * in force names; or its own floor plan's live events, when that plan is linked
 * to exactly one, or to several for a proposal that must have an event (sent;
 * with an agreement; with a deposit request in force; or a draft for a deal or
 * an enquiry). A proposal that names only a deal is that deal's, not the
 * enquiry's. The deposit request's event needs no venue test: the request's
 * keys pin its proposal and its event to the request's own venue. The join
 * holds that reading as text inside its own body, not as a function the
 * writers could call, so this is the same SQL. Each set distinct and in id
 * order, as the join holds them. One statement of plain reads, under the
 * enquiry's lock the caller already holds; no lock is
 * taken here.
 */
export async function readEnquiryReach(
  conn: BindConn,
  enquiry: { readonly id: string; readonly venueId: string; readonly configurationId: string | null },
): Promise<EnquiryReach> {
  const result = await conn.execute(sql`
    SELECT
      ARRAY(SELECT DISTINCT e.id::text
        FROM (SELECT b.event_id FROM bookings b WHERE b.enquiry_id = ${enquiry.id} AND b.deleted_at IS NULL
              UNION ALL
              SELECT o.event_id FROM opportunities o WHERE o.source_enquiry_id = ${enquiry.id} AND o.deleted_at IS NULL
              UNION ALL
              SELECT p.event_id FROM proposals p WHERE p.enquiry_id = ${enquiry.id} AND p.deleted_at IS NULL) k
        JOIN events e ON e.id = k.event_id
        WHERE e.venue_id = ${enquiry.venueId} AND e.deleted_at IS NULL
        ORDER BY 1) AS held,
      ARRAY(SELECT DISTINCT e.id::text
        FROM event_configuration_links k JOIN events e ON e.id = k.event_id
        WHERE k.configuration_id = ${enquiry.configurationId}
          AND e.venue_id = ${enquiry.venueId} AND e.deleted_at IS NULL
        ORDER BY 1) AS plan,
      ARRAY(SELECT DISTINCT r.event_id::text
        FROM proposals s
        CROSS JOIN LATERAL (
          SELECT e.id AS event_id FROM opportunities o JOIN events e ON e.id = o.event_id
            WHERE o.id = s.opportunity_id AND e.venue_id = s.venue_id AND e.deleted_at IS NULL
              AND o.source_enquiry_id = ${enquiry.id}
          UNION ALL
          SELECT e.id FROM proposal_deposit_requests d JOIN events e ON e.id = d.event_id
            WHERE d.proposal_id = s.id AND d.cancelled_at IS NULL AND e.deleted_at IS NULL
          UNION ALL
          SELECT pl.id
          FROM (SELECT y.id, count(*) OVER () AS reached
            FROM (SELECT DISTINCT e.id FROM event_configuration_links k JOIN events e ON e.id = k.event_id
              WHERE k.configuration_id = s.configuration_id AND e.venue_id = s.venue_id AND e.deleted_at IS NULL) y) pl
          WHERE pl.reached = 1
            OR s.status IN (${sqlList(SENT_PROPOSAL_STATUSES)})
            OR EXISTS (SELECT 1 FROM proposal_contract_versions a WHERE a.proposal_id = s.id)
            OR EXISTS (SELECT 1 FROM proposal_deposit_requests d WHERE d.proposal_id = s.id AND d.cancelled_at IS NULL)
            OR (s.status = 'draft' AND (s.opportunity_id IS NOT NULL OR s.enquiry_id IS NOT NULL))
        ) r
        WHERE s.venue_id = ${enquiry.venueId} AND s.deleted_at IS NULL AND s.event_id IS NULL
          AND s.enquiry_id = ${enquiry.id}
        ORDER BY 1) AS proposals,
      ARRAY(SELECT DISTINCT e.id::text
        FROM proposals s
        JOIN opportunities o ON o.id = s.opportunity_id AND o.venue_id = s.venue_id
        JOIN events e ON e.id = o.event_id AND e.venue_id = s.venue_id AND e.deleted_at IS NULL
        WHERE s.venue_id = ${enquiry.venueId} AND s.enquiry_id = ${enquiry.id} AND s.deleted_at IS NULL AND s.event_id IS NULL
          AND o.source_enquiry_id IS DISTINCT FROM ${enquiry.id}
        ORDER BY 1) AS cross_deals
  `);
  const reach = EnquiryReachRow.safeParse(result.rows[0]);
  if (!reach.success) throw new Error("The enquiry's reach returned no answer");
  const { cross_deals: crossDeals, ...own } = reach.data;
  return { ...own, crossDeals };
}

/**
 * Whether anything of the enquiry's own (readEnquiryReach: its held dates,
 * deals and proposals, its floor plan, and what its proposals with no event
 * reach) reaches a live event of its venue other than `eventId`. When one
 * does, the join would list the enquiry rather than choose, so the bind does
 * not choose for it either; nor does a deal's edit that names the enquiry
 * (services/event-links.ts).
 */
export async function enquiryReachesAnotherEvent(
  conn: BindConn,
  enquiry: { readonly id: string; readonly venueId: string; readonly configurationId: string | null },
  eventId: string,
): Promise<boolean> {
  const reach = await readEnquiryReach(conn, enquiry);
  return [...reach.held, ...reach.plan, ...reach.proposals].some((id) => id !== eventId);
}

interface SpanBooking {
  readonly kind: string;
  readonly status: string;
  readonly deletedAt: Date | null;
  readonly startsAt: Date;
  readonly endsAt: Date;
}

/**
 * When an event happens, as its Diary bookings say (release audit
 * events-diary-1): from the first live confirmed booking's start to the last
 * one's end, or, before anything is confirmed, across its live options. Null
 * when nothing is live, and the event keeps the dates it last had. The event's
 * dates are what clients see, what supplier passes and the client schedule
 * read, and what allergy-note retention counts from, so they must move when
 * the booking moves.
 */
export function eventSpanFromBookings(rows: readonly SpanBooking[]): { readonly startsAt: Date; readonly endsAt: Date } | null {
  const live = rows.filter((row) => row.deletedAt === null && row.status === "active");
  const inks = live.filter((row) => row.kind === "ink");
  const spanning = inks.length > 0 ? inks : live.filter((row) => row.kind === "hold");
  if (spanning.length === 0) return null;
  return {
    startsAt: new Date(Math.min(...spanning.map((row) => row.startsAt.getTime()))),
    endsAt: new Date(Math.max(...spanning.map((row) => row.endsAt.getTime()))),
  };
}

/** A booking's day: the phases of its event in its room from a day before it
 *  starts until it ends are the booking's (phaseMovesWithBooking), and the
 *  sheet reads its doors and setup start in the same span (resolveTiming in
 *  hallkeeper-sheet-v2-data.ts). */
const BOOKING_DAY_LEAD_MS = 24 * 60 * 60_000;

export interface BookingMove {
  readonly bookingId: string;
  readonly eventId: string;
  readonly from: { readonly spaceId: string; readonly startsAt: Date; readonly endsAt: Date };
  readonly to: { readonly spaceId: string; readonly startsAt: Date; readonly endsAt: Date };
}

/**
 * Whether this phase is the booking's, so that movePhasesWithBooking takes it
 * where the booking goes, read without a write: a phase of the booking's event
 * in the booking's room, starting from a day before the booking until it
 * ends, and not inside another live booking of the same event in that room.
 * Kept in step with the SQL below; decisions-postgres.test.ts compares the two
 * on a moved booking. Where it goes is carriedPhaseAfter.
 */
export function phaseMovesWithBooking(
  phase: { readonly eventId: string; readonly spaceId: string | null; readonly startsAt: Date | null },
  move: {
    readonly bookingId: string;
    readonly eventId: string;
    readonly from: { readonly spaceId: string; readonly startsAt: Date; readonly endsAt: Date };
  },
  liveBookings: readonly {
    readonly id: string;
    readonly eventId: string | null;
    readonly spaceId: string;
    readonly startsAt: Date;
    readonly endsAt: Date;
  }[],
): boolean {
  if (phase.eventId !== move.eventId || phase.spaceId !== move.from.spaceId || phase.startsAt === null) return false;
  const at = phase.startsAt.getTime();
  if (at < move.from.startsAt.getTime() - BOOKING_DAY_LEAD_MS || at >= move.from.endsAt.getTime()) return false;
  return !liveBookings.some((other) => other.id !== move.bookingId && other.eventId === move.eventId
    && other.spaceId === move.from.spaceId && at >= other.startsAt.getTime() && at < other.endsAt.getTime());
}

/** A phase the booking carries, as movePhasesWithBooking reads and writes it. */
export interface CarriedPhase {
  readonly templateKey?: string | null;
  readonly name: string;
  readonly startsAt: Date;
  readonly durationMinutes: number;
}

/**
 * Where a phase the booking carries (phaseMovesWithBooking) stands once the
 * booking's times change from `from` to `to`, read on the venue's clock.
 *
 * A booking's start is the start of its hire, set-up included (the owner, 5
 * December 2026), so its start edge says nothing about when guests come in.
 * Phases follow a booking moved whole, by the rule its suppliers' arrivals
 * follow in the same change (bookingMove, services/supplier-arrivals.ts):
 * the part of the change both edges share, so a change of length moves none
 * of them, and a move and a change of length made together move them by the
 * move alone. A booking through the night the clocks change, moved whole on
 * the clock, moves them by its start's move: a phase before the change keeps
 * its time on the clock, and one after it keeps its place beside the start,
 * an hour off on the clock. A room change takes them to the new room wherever
 * they stand (movePhasesWithBooking).
 *
 * The event's arrival is one of them, so a change of length leaves the doors
 * the sheet reads (hireDoors in @omnitwin/types) where they are, except in two
 * cases, where the arrival ends up outside the booking and the sheet reads the
 * booking's start as guests in: a later start that passes the doors (later
 * than the arrival saved), and an earlier end at or before them.
 *
 * One phase is the hire's own: the room's Setup (isRoomSetupPhase) that began
 * exactly at the booking's start, whatever its length. When the start moves
 * by more than the move to a new start at or before its end, it takes the new
 * start and keeps its end, so the set-up still opens with the hire; a new
 * start at its end leaves it no length, and the start going back opens it
 * again. A new start past its end leaves it where the move puts it, before
 * the hire: the office has moved the hire past it, and the phase keeps the
 * planner's hours. Its end is
 * never the sheet's doors. A change is undone exactly by its reverse, unless
 * it set a Setup on the hire's new start from elsewhere: that Setup is then
 * the hire's own by every mark it has, and opens with the hire. The Diary
 * writes whole minutes, so the length is whole minutes.
 */
export function carriedPhaseAfter(
  phase: CarriedPhase,
  from: BookingTimes,
  to: BookingTimes,
  timeZone: string,
): { readonly startsAt: Date; readonly durationMinutes: number } {
  const move = bookingMove(from, to, timeZone);
  const startMs = phase.startsAt.getTime() + move;
  const endMs = startMs + phase.durationMinutes * 60_000;
  const newStartMs = to.startsAt.getTime();
  const hireSetup = isRoomSetupPhase(phase) && phase.startsAt.getTime() === from.startsAt.getTime();
  if (hireSetup && newStartMs !== startMs && newStartMs <= endMs) {
    return { startsAt: new Date(newStartMs), durationMinutes: Math.round((endMs - newStartMs) / 60_000) };
  }
  return { startsAt: new Date(startMs), durationMinutes: phase.durationMinutes };
}

/**
 * The event's timed phases follow a booking that moves (release audit
 * events-diary-3): every phase that is the booking's (phaseMovesWithBooking)
 * takes the place carriedPhaseAfter gives it and goes to the booking's new
 * room, so the Day Board, the sheet and the conflict engine read where and
 * when the work now is. A phase inside another live booking of the same event
 * in that room belongs to that booking and stays.
 *
 * Locks the event first (lock order: the booking, then the event), the lock
 * the phase editor takes too, so a phase edit and a move never write over
 * each other; then the booking's phases, in id order, before any is written.
 * Call inside the booking write's transaction, after it. Returns how many
 * phases it wrote.
 */
export async function movePhasesWithBooking(conn: BindConn, move: BookingMove): Promise<number> {
  const sameTimes = move.to.startsAt.getTime() === move.from.startsAt.getTime()
    && move.to.endsAt.getTime() === move.from.endsAt.getTime();
  if (sameTimes && move.to.spaceId === move.from.spaceId) return 0;
  await conn.select({ id: events.id }).from(events).where(eq(events.id, move.eventId)).limit(1).for("no key update");
  const dayBefore = new Date(move.from.startsAt.getTime() - BOOKING_DAY_LEAD_MS);
  // Qualified by hand: inside the subquery a bare starts_at would be the
  // booking's, not the phase's (PostgreSQL takes the innermost name).
  const phaseStart = sql`"event_phases"."starts_at"`;
  const carried = await conn.select({
    id: eventPhases.id,
    templateKey: eventPhases.templateKey,
    name: eventPhases.name,
    startsAt: eventPhases.startsAt,
    durationMinutes: eventPhases.durationMinutes,
  })
    .from(eventPhases)
    .where(and(
      eq(eventPhases.eventId, move.eventId),
      eq(eventPhases.spaceId, move.from.spaceId),
      sql`${phaseStart} is not null`,
      sql`${phaseStart} >= ${dayBefore}`,
      sql`${phaseStart} < ${move.from.endsAt}`,
      sql`not exists (
        select 1 from "bookings" as other
        where other."event_id" = ${move.eventId}
          and other."space_id" = ${move.from.spaceId}
          and other."id" <> ${move.bookingId}
          and other."status" = 'active'
          and other."deleted_at" is null
          and ${phaseStart} >= other."starts_at"
          and ${phaseStart} < other."ends_at"
      )`,
    ))
    .orderBy(eventPhases.id)
    .for("update");
  if (carried.length === 0) return 0;
  const timeZone = await venueTimeZone(conn, move.bookingId);
  let written = 0;
  for (const phase of carried) {
    if (phase.startsAt === null) continue;
    const next = carriedPhaseAfter({ ...phase, startsAt: phase.startsAt }, move.from, move.to, timeZone);
    if (next.startsAt.getTime() === phase.startsAt.getTime() && next.durationMinutes === phase.durationMinutes
      && move.to.spaceId === move.from.spaceId) continue;
    await conn.update(eventPhases)
      .set({ startsAt: next.startsAt, durationMinutes: next.durationMinutes, spaceId: move.to.spaceId, updatedAt: new Date() })
      .where(eq(eventPhases.id, phase.id));
    written += 1;
  }
  return written;
}

/**
 * Re-derive one event's status from its bookings (deriveEventStatus in
 * @omnitwin/types) and store it when it changed. Locks the event row, then
 * reads its bookings in a later statement, so a concurrent writer's committed
 * booking is always seen: two holds of one event released at once leave it
 * lost, never draft. Returns the change, or null when the event is missing.
 * The event's dates follow its live bookings in the same step
 * (eventSpanFromBookings), so every booking writer moves them with it.
 *
 * The lock is FOR NO KEY UPDATE, not FOR UPDATE. Every booking written or
 * moved onto an event takes FOR KEY SHARE on it through the foreign key, and
 * FOR UPDATE conflicts with that: two writers adding bookings to one event at
 * once would each hold a key share and wait for the other's, a deadlock.
 * FOR NO KEY UPDATE still serialises the syncs with each other and with
 * updateEventCore, which takes the event the same way; that is all the status needs.
 *
 * A name createEventFor made carries the day the event started on then
 * ("Wedding, 14 March 2027"), so it moves with the start, under the same
 * lock: when the stored name is exactly what eventNameFor makes for the old
 * start, it is made again for the new one. A name a person gave is left as
 * it is, unless it is word for word the name made for the old start, which
 * cannot be told from one; so is a name made before the event had a start.
 *
 * `gaveAway` says that a booking of this event has just been given to another.
 * When it was the last, the event has ended (statusOfEmptiedEvent): it may not
 * stay confirmed, with its plan in the room, and nothing booked. One that was
 * not confirmed and is still asked for has not ended: it is as it was before it
 * had a booking (a booking joined to an enquiry's event, and put back).
 */
export async function syncEventStatus(conn: BindConn, eventId: string, gaveAway = false): Promise<EventStatusChange | null> {
  const [event] = await conn.select({
    id: events.id,
    venueId: events.venueId,
    status: events.status,
    name: events.name,
    eventType: events.eventType,
    startsAt: events.startsAt,
    endsAt: events.endsAt,
  })
    .from(events)
    .where(eq(events.id, eventId))
    .limit(1)
    .for("no key update");
  if (event === undefined) return null;
  const from = EventStatusSchema.parse(event.status);
  const rows = await conn.select({
    kind: bookings.kind,
    status: bookings.status,
    deletedAt: bookings.deletedAt,
    startsAt: bookings.startsAt,
    endsAt: bookings.endsAt,
  })
    .from(bookings)
    .where(eq(bookings.eventId, eventId));
  const summary = summariseEventBookings(rows);
  const emptied = gaveAway && !diarySpeaksForEvent(summary) && !(isPipelineEventStatus(from) && await stillAskedFor(conn, eventId));
  const to = emptied ? statusOfEmptiedEvent(from) : deriveEventStatus(from, summary);
  const span = eventSpanFromBookings(rows);
  const spanMoved = span !== null && (event.startsAt?.getTime() !== span.startsAt.getTime()
    || event.endsAt?.getTime() !== span.endsAt.getTime());
  if (to !== from || spanMoved) {
    const name = spanMoved ? await nameForMovedStart(conn, event, span.startsAt) : null;
    await conn.update(events).set({
      status: to,
      ...(spanMoved ? { startsAt: span.startsAt, endsAt: span.endsAt } : {}),
      ...(name === null ? {} : { name }),
      updatedAt: new Date(),
    }).where(eq(events.id, eventId));
  }
  // Which of its bookings a proposal is for goes by their days (T-1116).
  await correctReadyNotices(conn, event.venueId, eventId);
  return { eventId, from, to };
}

/** Whether an enquiry that is open, or a proposal that is not over, is joined to this event. */
async function stillAskedFor(conn: BindConn, eventId: string): Promise<boolean> {
  const [enquiry] = await conn.select({ id: enquiries.id }).from(enquiries)
    .where(and(eq(enquiries.eventId, eventId), inArray(enquiries.state, [...HOLDABLE_ENQUIRY_STATES]))).limit(1);
  if (enquiry !== undefined) return true;
  const [proposal] = await conn.select({ id: proposals.id }).from(proposals)
    .where(and(eq(proposals.eventId, eventId), isNull(proposals.deletedAt), notInArray(proposals.status, ["declined", "withdrawn", "expired"]))).limit(1);
  return proposal !== undefined;
}

/** The name an event takes when its start moves: eventNameFor's for the new
 *  start when the stored name is eventNameFor's for the old one, else null
 *  (the name stays). The venue's zone is read as createEventFor reads it. */
async function nameForMovedStart(
  conn: BindConn,
  event: { readonly venueId: string; readonly name: string; readonly eventType: string | null; readonly startsAt: Date | null },
  startsAt: Date,
): Promise<string | null> {
  if (event.startsAt === null) return null;
  const [venue] = await conn.select({ timeZone: venues.timezone }).from(venues).where(eq(venues.id, event.venueId)).limit(1);
  if (venue === undefined) return null;
  const made = (at: Date): string => eventNameFor({ title: "", eventType: event.eventType, startsAt: at, timeZone: venue.timeZone });
  if (event.name !== made(event.startsAt)) return null;
  const renamed = made(startsAt);
  return renamed === event.name ? null : renamed;
}

/** syncEventStatus for each distinct event, in id order (a stable lock order).
 *  `gaveAway` is the event of these that a booking has just left for another. */
export async function syncEventStatuses(
  conn: BindConn,
  eventIds: Iterable<string | null>,
  gaveAway: string | null = null,
): Promise<EventStatusChange[]> {
  const ids = [...new Set([...eventIds].filter((id): id is string => id !== null))].sort();
  const changes: EventStatusChange[] = [];
  for (const id of ids) {
    const change = await syncEventStatus(conn, id, id === gaveAway);
    if (change !== null) changes.push(change);
  }
  return changes;
}

type BookingInsert = typeof bookings.$inferInsert;
type BookingSelect = typeof bookings.$inferSelect;

/** A direct writer named an event or an enquiry of another venue. Thrown, so
 *  the whole batch rolls back and nothing is half written. */
export class BookingBindError extends Error {
  constructor(title: string, code: "EVENT_VENUE_MISMATCH" | "ENQUIRY_VENUE_MISMATCH") {
    super(`${code}: "${title}" names an event or enquiry of another venue`);
    this.name = "BookingBindError";
  }
}

/**
 * Bookings written straight into the table rather than through the API's
 * cores: the seed's demo week, the switching-day importer when it lands, and
 * database test fixtures. Each hold or ink without an event joins its
 * enquiry's event or gets its own, exactly as the cores bind; a named event
 * is checked to be the booking's venue's. Everything happens in one
 * transaction with the insert, then every event touched takes the status its
 * bookings give it. A new event carries its booking's fixture marker, so the
 * seed's events stay identifiable as the seed's.
 */
export async function insertBoundBookings(
  conn: BindConn,
  rows: readonly BookingInsert[],
): Promise<BookingSelect[]> {
  if (rows.length === 0) return [];
  return conn.transaction(async (tx) => {
    const bound: BookingInsert[] = [];
    // One enquiry's rows in this batch share one event, as the migration
    // groups them: the rows are not in the table yet when the next is bound.
    const enquiryEvents = new Map<string, string>();
    for (const row of rows) {
      const named = row.eventId ?? null;
      if (named === null && !bookingKindNeedsEvent(row.kind)) {
        bound.push(row);
        continue;
      }
      const enquiryId = row.enquiryId ?? null;
      const batchEvent = enquiryId === null ? undefined : enquiryEvents.get(enquiryId);
      const target: BindTarget = named !== null
        ? { join: "event", eventId: named }
        : batchEvent !== undefined
          ? { join: "event", eventId: batchEvent }
          : enquiryId !== null
            ? { join: "enquiry", enquiryId }
            : { join: "new" };
      const outcome = await bindBookingToEvent(tx, {
        venueId: row.venueId,
        title: row.title,
        eventType: row.eventType ?? null,
        startsAt: row.startsAt,
        endsAt: row.endsAt,
        createdBy: row.createdBy ?? null,
        fixtureSource: row.fixtureSource ?? null,
      }, target);
      if (!outcome.ok) throw new BookingBindError(row.title, outcome.code);
      if (named === null && enquiryId !== null) enquiryEvents.set(enquiryId, outcome.eventId);
      bound.push({ ...row, eventId: outcome.eventId });
    }
    const inserted = await tx.insert(bookings).values(bound).returning();
    await syncEventStatuses(tx, inserted.map((row) => row.eventId));
    return inserted;
  });
}

// ---------------------------------------------------------------------------
// The read-only invariant (CI's platform database; once against production).
//
//   unboundBookings      holds and inks with no event. The
//                        bookings_bound_to_event CHECK makes this zero; the
//                        count proves the CHECK is in place and holding.
//   contradictingEvents  live events whose stored status disagrees with
//                        their Diary bookings: a live confirmed booking
//                        under an event that is not confirmed or later,
//                        live options (and no confirmed booking) under an
//                        event outside the pipeline, or nothing live and the
//                        event not closed as cancelled (a confirmed booking
//                        ended) or lost (only options ended). The same table
//                        as deriveEventStatus, stated as a check rather than
//                        as a rule, so the two can disagree and be caught.
//
// Both must read zero. Pass a venue to scope the count to one venue.
// ---------------------------------------------------------------------------

/** What the invariant needs of a connection: one read. */
export interface InvariantReader {
  execute(query: SQL): Promise<{ readonly rows: readonly Record<string, unknown>[] }>;
}

export interface BindInvariant {
  readonly unboundBookings: number;
  readonly contradictingEvents: number;
}

export function countFrom(invariant: "bind" | "spine", value: unknown, label: string): number {
  const count = typeof value === "string" ? Number(value) : value;
  if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 0) {
    throw new Error(`The ${invariant} invariant returned no ${label} count`);
  }
  return count;
}

/** A list of string values as SQL parameters, for IN (...). */
export function sqlList(values: readonly string[]): SQL {
  return sql.join(values.map((value) => sql`${value}`), sql`, `);
}

export async function readBindInvariant(conn: InvariantReader, venueId: string | null = null): Promise<BindInvariant> {
  const bookingVenue = venueId === null ? sql`true` : sql`b.venue_id = ${venueId}`;
  const eventVenue = venueId === null ? sql`true` : sql`e.venue_id = ${venueId}`;
  // The status sets come from @omnitwin/types, the same constants
  // deriveEventStatus reads, so the check and the rule cannot drift apart.
  const result = await conn.execute(sql`
    SELECT
      (SELECT count(*) FROM bookings b
        WHERE b.kind IN (${sqlList(EVENT_BOUND_BOOKING_KINDS)}) AND b.event_id IS NULL AND ${bookingVenue})::text AS unbound_bookings,
      (SELECT count(*) FROM (
        SELECT e.status,
          bool_or(b.kind = 'ink' AND b.status = 'active') AS live_ink,
          bool_or(b.kind IN ('hold', 'prospect') AND b.status = 'active') AS live_option,
          bool_or(b.kind = 'ink' AND b.status <> 'active') AS ended_ink,
          bool_or(b.kind = 'hold' AND b.status <> 'active') AS ended_hold
        FROM events e
        JOIN bookings b ON b.event_id = e.id AND b.deleted_at IS NULL
        WHERE e.deleted_at IS NULL AND ${eventVenue}
        GROUP BY e.id, e.status
      ) f WHERE
        (f.live_ink AND f.status NOT IN (${sqlList(EVENT_CONFIRMED_STATUSES)}))
        OR (NOT f.live_ink AND f.live_option AND f.status NOT IN (${sqlList(EVENT_PIPELINE_STATUSES)}))
        OR (NOT f.live_ink AND NOT f.live_option AND f.ended_ink AND f.status <> 'cancelled')
        OR (NOT f.live_ink AND NOT f.live_option AND NOT f.ended_ink AND f.ended_hold AND f.status <> 'lost')
      )::text AS contradicting_events
  `);
  const row = result.rows[0];
  return {
    unboundBookings: countFrom("bind", row?.["unbound_bookings"], "unbound booking"),
    contradictingEvents: countFrom("bind", row?.["contradicting_events"], "contradicting event"),
  };
}
