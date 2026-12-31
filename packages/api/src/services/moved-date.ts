import { and, asc, between, eq, inArray, isNull, ne, notInArray, or, sql, type SQL } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import {
  BOOKING_MOVED_AGAIN,
  CLOSED_ENQUIRY_STATES,
  OPEN_OPPORTUNITY_STAGES,
  SENT_PROPOSAL_STATUSES,
  coversDay,
  heldDays,
  isLeftOn,
  placeInBooking,
  resolveRotaTimeZone,
  sameDays,
  type BookingMovedAgain,
  type BringAlongInput,
  type BroughtAlong,
  type DayLeftBehind,
  type HeldDays,
  type ProposalOutOfDate,
  type UpdateBookingInput,
} from "@omnitwin/types";
import { bookings, contacts, enquiries, opportunities, proposalVersions, proposals, venues } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { connectionWaitRefusalIn } from "../db/connection-wait.js";
import { isPlatformAdmin } from "../middleware/auth.js";
import { captureBackgroundError } from "../observability/sentry.js";
import { canManageCommercial } from "../utils/query.js";
import { RETRY_ANSWER, lockConflictOf } from "../utils/sql-state.js";
import {
  canWriteBookings, loadAccessibleBooking, type BookingDbConn, type BookingMutationDeny, type BookingRow, type MutationActor,
} from "./booking-mutations.js";
import { enquiryTitleName } from "./enquiry-event.js";
import { clientOf, linkStillOpens } from "./proposal-client.js";
import { namedDay, versionDay, zoneOfVenue } from "./proposal-days.js";

// ---------------------------------------------------------------------------
// What still carries the day a moved booking has left (T-948)
//
// A move changes the booking and its event. The enquiry, the deal and a
// proposal already sent hold a date of their own, and nobody was told that
// they go on saying the old one.
//
// readLeftBehind names them for the answer to a move, on the move's own
// transaction and in a savepoint of it (tellLeftBehind): when it fails, the
// move stands and nothing is said. bringAlong is the press that follows. It
// writes only the dates it was asked to, and only where they still are what
// the person saw.
//
// proposalsOutOfDate is the mark on a proposal, worked out as it is read: its
// sent version is for a day on which its event has no booking. Nothing of it
// is stored, so it goes by itself when a version for the new day is sent or
// the booking is put back.
//
// A day is the venue's own. A booking stands on every day from the one it
// starts on to the Diary's day (04:00 to 04:00) it ends in, and a record keeps
// its place in it (packages/types/src/moved-date.ts): a wedding on the second
// of two days is on the second of them still when both are moved.
// ---------------------------------------------------------------------------

type Reader = Pick<Database, "select">;
export type Times = Pick<BookingRow, "startsAt" | "endsAt">;

/** Far above what one event has. */
const NAMED_AT_MOST = 50;

/** The kinds that hold a room for their event. */
const HELD = ["hold", "ink"] as const;
/** ...and those that are for somebody on a day at all: a show-round is on a day of its own, and a block is the venue's. */
const FOR_SOMEBODY = ["prospect", ...HELD] as const;

/**
 * Who may bring an enquiry along. By hand only a platform administrator changes
 * the date of an enquiry once it is sent. Here whoever may move the booking may
 * bring its enquiry to a day the booking stands on, and to no other, as whoever gives
 * an event its number of guests writes it on the enquiry too (event-numbers.ts).
 */
function mayBringEnquiry(actor: MutationActor, venueId: string): boolean {
  return isPlatformAdmin(actor) || canWriteBookings(actor, venueId);
}

/**
 * The times a change of a booking left: what the person saw of the one it sets, else the row as it stood before. Null when
 * it sets neither, or when nobody can say: a change asked for again has no row from before (`now`, as it stands, answers for
 * the time that was not to be changed).
 */
export function timesLeft(patch: Pick<UpdateBookingInput, "startsAt" | "endsAt" | "seen">, before: Times | null, now: Times | null = before): Times | null {
  if (patch.startsAt === undefined && patch.endsAt === undefined) return null;
  const was = (field: "startsAt" | "endsAt"): Date | undefined => {
    if (patch[field] === undefined) return now?.[field];
    const seen = patch.seen?.[field];
    return seen === undefined ? before?.[field] : new Date(seen);
  };
  const startsAt = was("startsAt"), endsAt = was("endsAt");
  return startsAt === undefined || endsAt === undefined ? null : { startsAt, endsAt };
}

// ---------------------------------------------------------------------------
// The mark on a proposal
// ---------------------------------------------------------------------------

/** The version its client reads, as sentVersionOf (routes/proposals.ts) has it. */
const sentVersion = sql`COALESCE(${proposals.sentVersion}, CASE WHEN ${proposals.status} = 'sent' THEN ${proposals.currentVersion} END)`;
/** A version from before each kept its facts: its client reads them off the deal and the enquiry as they stand. */
const keepsNoFacts = sql<boolean>`(jsonb_typeof(${proposalVersions.payload} -> 'facts') IS DISTINCT FROM 'object')`;

/** A proposal that has not taken its event yet is for its deal's, else its enquiry's (proposal-taken.ts). */
const itsEvent = sql`COALESCE(${proposals.eventId}, ${opportunities.eventId}, ${enquiries.eventId})`;
const itsDeal = and(eq(opportunities.id, proposals.opportunityId), eq(opportunities.venueId, proposals.venueId), isNull(opportunities.deletedAt));
const itsEnquiry = and(
  sql`${enquiries.id} = COALESCE(${proposals.enquiryId}, ${opportunities.sourceEnquiryId})`,
  eq(enquiries.venueId, proposals.venueId),
);

/** The sent and accepted proposals asked for, each with every booking that holds a room for its event: one statement for them all. */
async function sentWithBookings(db: Reader, asked: SQL | undefined) {
  return db.select({
    id: proposals.id,
    title: proposals.title,
    status: proposals.status,
    sentAt: proposals.sentAt,
    contact: { id: contacts.id, name: contacts.name, email: contacts.email, phone: contacts.phone },
    enquiry: { id: enquiries.id, name: enquiries.name, email: enquiries.email, phone: enquiries.guestPhone },
    kept: versionDay,
    keepsNoFacts,
    deal: { id: opportunities.id, day: opportunities.preferredDate },
    enquiryDay: enquiries.preferredDate,
    timeZone: venues.timezone,
    booking: { id: bookings.id, startsAt: bookings.startsAt, endsAt: bookings.endsAt },
  }).from(proposals)
    .innerJoin(proposalVersions, and(eq(proposalVersions.proposalId, proposals.id), eq(proposalVersions.version, sentVersion)))
    .innerJoin(venues, eq(venues.id, proposals.venueId))
    .leftJoin(opportunities, itsDeal)
    .leftJoin(contacts, and(eq(contacts.id, opportunities.primaryContactId), eq(contacts.venueId, proposals.venueId), isNull(contacts.deletedAt)))
    .leftJoin(enquiries, itsEnquiry)
    .innerJoin(bookings, and(
      eq(bookings.eventId, itsEvent),
      eq(bookings.venueId, proposals.venueId),
      isNull(bookings.deletedAt),
      eq(bookings.status, "active"),
      inArray(bookings.kind, [...HELD]),
    ))
    .where(and(isNull(proposals.deletedAt), inArray(proposals.status, [...SENT_PROPOSAL_STATUSES]), asked))
    .orderBy(asc(proposals.sentAt), asc(proposals.id), asc(bookings.startsAt), asc(bookings.id));
}

type SentRow = Awaited<ReturnType<typeof sentWithBookings>>[number];

/** The deal's day where it has one, else the enquiry's: what a version written now is for (proposal-taken.ts). */
function takesFrom({ deal, enquiry, enquiryDay }: SentRow): ProposalOutOfDate["takesFrom"] {
  const ofDeal = namedDay(deal?.day ?? null), ofEnquiry = namedDay(enquiryDay);
  if (deal !== null && ofDeal !== null) return { record: "deal", id: deal.id, day: ofDeal };
  return enquiry === null || ofEnquiry === null ? null : { record: "enquiry", id: enquiry.id, day: ofEnquiry };
}

/** What a sent version is for, beside the days the hall is held for its event. Null for one that names no day. */
function standingOf(first: SentRow, itsBookings: readonly SentRow["booking"][]): ProposalOutOfDate | null {
  const from = takesFrom(first);
  const madeFor = first.keepsNoFacts ? from?.day ?? null : namedDay(first.kept);
  if (madeFor === null) return null;
  const timeZone = resolveRotaTimeZone(first.timeZone);
  const heldOn = itsBookings.map((booking) => heldDays(booking, timeZone))
    .filter((days, index, all) => all.findIndex((other) => sameDays(other, days)) === index);
  return { madeFor, heldOn, bookingId: heldOn.length === 1 ? itsBookings[0]?.id ?? null : null, takesFrom: from, readsIt: first.keepsNoFacts };
}

interface Sent {
  readonly proposal: SentRow;
  readonly standing: ProposalOutOfDate;
  /** Its day is none on which the hall is held for its event. */
  readonly outOfDate: boolean;
}

/** The sent and accepted proposals asked for that name a day, each beside the days its event is held. */
async function sentOnes(db: Reader, asked: SQL | undefined): Promise<readonly Sent[]> {
  const byId = new Map<string, SentRow[]>();
  for (const row of await sentWithBookings(db, asked)) byId.set(row.id, [...byId.get(row.id) ?? [], row]);
  return [...byId.values()].flatMap((rows) => {
    const [first] = rows;
    const standing = first === undefined ? null : standingOf(first, rows.map(({ booking }) => booking));
    return first === undefined || standing === null ? []
      : [{ proposal: first, standing, outOfDate: !standing.heldOn.some((days) => coversDay(days, standing.madeFor)) }];
  });
}

/** Those of them that are out of date, each with its mark. */
async function outOfDate(db: Reader, asked: SQL | undefined): Promise<readonly { readonly proposal: SentRow; readonly mark: ProposalOutOfDate }[]> {
  return (await sentOnes(db, asked)).flatMap((sent) => sent.outOfDate ? [{ proposal: sent.proposal, mark: sent.standing }] : []);
}

/** The mark of each of these proposals that is out of date. One statement however many they are, and none when none was sent. */
export async function proposalsOutOfDate(
  db: Reader,
  rows: readonly { readonly id: string; readonly status: string }[],
): Promise<ReadonlyMap<string, ProposalOutOfDate>> {
  const sent = rows.filter(({ status }) => SENT_PROPOSAL_STATUSES.some((one) => one === status)).map(({ id }) => id);
  if (sent.length === 0) return new Map();
  return new Map((await outOfDate(db, inArray(proposals.id, sent))).map(({ proposal, mark }) => [proposal.id, mark]));
}

/** Those of an enquiry's proposals that are out of date: its own, its deal's and its event's. */
export async function outOfDateOfEnquiry(db: Reader, enquiry: { readonly id: string; readonly venueId: string; readonly eventId: string | null }):
Promise<readonly { readonly id: string; readonly title: string; readonly outOfDate: ProposalOutOfDate }[]> {
  const marked = await outOfDate(db, and(
    eq(proposals.venueId, enquiry.venueId),
    or(eq(proposals.enquiryId, enquiry.id), eq(opportunities.sourceEnquiryId, enquiry.id), enquiry.eventId === null ? sql`false` : eq(itsEvent, enquiry.eventId)),
  ));
  return marked.map(({ proposal, mark }) => ({ id: proposal.id, title: proposal.title, outOfDate: mark }));
}

// ---------------------------------------------------------------------------
// What a move left behind
// ---------------------------------------------------------------------------

type Joined = Pick<BookingRow, "venueId" | "eventId" | "enquiryId">;

/** The open enquiries of a booking's event, and the one it was made from. */
const openEnquiriesOf = ({ venueId, eventId, enquiryId }: Joined): SQL | undefined => and(
  eq(enquiries.venueId, venueId),
  notInArray(enquiries.state, ["draft", ...CLOSED_ENQUIRY_STATES]),
  or(eventId === null ? sql`false` : eq(enquiries.eventId, eventId), enquiryId === null ? sql`false` : eq(enquiries.id, enquiryId)),
);

/** The open or won deals of a booking's event, and those opened from its enquiry. */
const openDealsOf = ({ venueId, eventId, enquiryId }: Joined): SQL | undefined => and(
  eq(opportunities.venueId, venueId),
  isNull(opportunities.deletedAt),
  inArray(opportunities.stage, [...OPEN_OPPORTUNITY_STAGES]),
  or(
    eventId === null ? sql`false` : eq(opportunities.eventId, eventId),
    enquiryId === null ? sql`false` : eq(opportunities.sourceEnquiryId, enquiryId),
  ),
);

/** The days of every other live booking of the same event, or of the same enquiry. */
async function daysBeside(db: Reader, booking: BookingRow, timeZone: string): Promise<readonly HeldDays[]> {
  if (booking.eventId === null && booking.enquiryId === null) return [];
  const beside = await db.select({ startsAt: bookings.startsAt, endsAt: bookings.endsAt }).from(bookings).where(and(
    eq(bookings.venueId, booking.venueId),
    ne(bookings.id, booking.id),
    isNull(bookings.deletedAt),
    eq(bookings.status, "active"),
    inArray(bookings.kind, [...FOR_SOMEBODY]),
    or(
      booking.eventId === null ? sql`false` : eq(bookings.eventId, booking.eventId),
      booking.enquiryId === null ? sql`false` : eq(bookings.enquiryId, booking.enquiryId),
    ),
  ));
  return beside.map((times) => heldDays(times, timeZone));
}

/** Whether a booking is on a day for somebody: a hold, a confirmed booking or an interest, still in the Diary. */
function isOnADay(booking: Pick<BookingRow, "status" | "deletedAt" | "kind">): boolean {
  return booking.status === "active" && booking.deletedAt === null && FOR_SOMEBODY.some((kind) => kind === booking.kind);
}

/** The versions that keep no day of their own and are read by their client off one of these records. */
async function showingTheirDay(
  db: Reader, venueId: string, enquiryIds: readonly string[], dealIds: readonly string[],
): Promise<DayLeftBehind["showing"]> {
  if (enquiryIds.length + dealIds.length === 0) return [];
  const rows = await db.select({
    proposalId: proposals.id, title: proposals.title, sentAt: proposals.sentAt,
    dealId: opportunities.id, dealDay: opportunities.preferredDate, enquiryId: enquiries.id, enquiryDay: enquiries.preferredDate,
  }).from(proposals)
    .innerJoin(proposalVersions, and(eq(proposalVersions.proposalId, proposals.id), eq(proposalVersions.version, sentVersion), keepsNoFacts))
    .leftJoin(opportunities, itsDeal)
    .leftJoin(enquiries, itsEnquiry)
    .where(and(eq(proposals.venueId, venueId), isNull(proposals.deletedAt), linkStillOpens))
    .orderBy(asc(proposals.sentAt), asc(proposals.id));
  return rows.flatMap((row): DayLeftBehind["showing"] => {
    const said = { proposalId: row.proposalId, title: row.title, sentAt: row.sentAt?.toISOString() ?? null };
    // The deal's day where it has one, else the enquiry's (proposal-taken.ts).
    if (row.dealDay !== null) {
      return row.dealId !== null && dealIds.includes(row.dealId) ? [{ ...said, record: "deal" as const, recordId: row.dealId }] : [];
    }
    return row.enquiryId !== null && enquiryIds.includes(row.enquiryId)
      ? [{ ...said, record: "enquiry" as const, recordId: row.enquiryId }] : [];
  }).slice(0, NAMED_AT_MOST);
}

/**
 * What still carries a day that a booking left when it stood at those times:
 * null when nothing does, and undefined for somebody who may not read the
 * venue's deals and proposals, so that no name of one ever reaches them.
 */
export async function readLeftBehind(
  db: Reader, actor: MutationActor, bookingId: string, left: Times,
): Promise<DayLeftBehind | null | undefined> {
  const [booking] = await db.select().from(bookings).where(eq(bookings.id, bookingId)).limit(1);
  if (booking === undefined || !canManageCommercial(actor, booking.venueId)) return undefined;
  if (!isOnADay(booking)) return null;
  const timeZone = await zoneOfVenue(db, booking.venueId);
  const before = heldDays(left, timeZone), held = heldDays(booking, timeZone);
  if (sameDays(before, held)) return null;

  // While another booking of the event stands on a day, its records may well mean that one.
  const beside = await daysBeside(db, booking, timeZone);
  const isLeft = (day: string): boolean => coversDay(before, day) && isLeftOn(day, placeInBooking(day, before), held) && !beside.some((days) => coversDay(days, day));
  /** Those that say a day the booking left, each with the place that day had in it. */
  const leftOf = <Row extends { readonly day: string | null }>(rows: readonly Row[]) => rows
    .flatMap((row) => row.day !== null && isLeft(row.day) ? [{ ...row, day: row.day, place: placeInBooking(row.day, before) }] : []).slice(0, NAMED_AT_MOST);
  const asked = leftOf(await db
    .select({ id: enquiries.id, name: enquiries.name, email: enquiries.email, guestPhone: enquiries.guestPhone, day: enquiries.preferredDate })
    .from(enquiries).where(and(openEnquiriesOf(booking), between(enquiries.preferredDate, before.from, before.to))).orderBy(asc(enquiries.id)));
  const deals = leftOf(await db.select({ id: opportunities.id, title: opportunities.title, day: opportunities.preferredDate })
    .from(opportunities).where(and(openDealsOf(booking), between(opportunities.preferredDate, before.from, before.to))).orderBy(asc(opportunities.id)));
  // Every sent one that is out of date, whichever day it says, and one whose place in the booking is another day now.
  const named = booking.eventId === null ? []
    : (await sentOnes(db, and(eq(proposals.venueId, booking.venueId), eq(itsEvent, booking.eventId))))
      .filter((sent) => sent.outOfDate || isLeft(sent.standing.madeFor)).slice(0, NAMED_AT_MOST);
  if (asked.length + deals.length + named.length === 0) return null;
  return {
    held,
    enquiries: asked.map((enquiry) => ({ id: enquiry.id, name: enquiryTitleName(enquiry), day: enquiry.day, place: enquiry.place, mayBring: mayBringEnquiry(actor, booking.venueId) })),
    deals: deals.map((deal) => ({ ...deal, mayBring: canManageCommercial(actor, booking.venueId) })),
    proposals: named.map(({ proposal, standing }) => ({
      id: proposal.id,
      title: proposal.title,
      clientName: clientOf(proposal.contact ?? undefined, proposal.enquiry ?? undefined).name,
      status: proposal.status,
      sentAt: proposal.sentAt?.toISOString() ?? null,
      madeFor: standing.madeFor,
      heldOn: standing.heldOn,
    })),
    showing: await showingTheirDay(db, booking.venueId, asked.map(({ id }) => id), deals.map(({ id }) => id)),
  };
}

/**
 * readLeftBehind for the answer to a write, on that write's own transaction and before it commits: once a booking is
 * moved, nobody waits for a second connection to be told so. In a savepoint, so that a reading that fails is reported
 * and says nothing, and the write stands.
 */
export async function tellLeftBehind(
  conn: BookingDbConn, actor: MutationActor, bookingId: string, left: Times, logger?: FastifyBaseLogger,
): Promise<DayLeftBehind | null | undefined> {
  try {
    return await conn.transaction((inner) => readLeftBehind(inner, actor, bookingId, left));
  } catch (error) {
    if (connectionWaitRefusalIn(error) !== null) return undefined;
    captureBackgroundError(error, { "diary.event": "diary.left_behind_unread" });
    logger?.error({ event: "diary.left_behind_unread", bookingId, err: error }, "what a moved booking left behind could not be read");
    return undefined;
  }
}

// ---------------------------------------------------------------------------
// The press that brings them along
// ---------------------------------------------------------------------------

export type BringAlongResult = { readonly ok: true; readonly answer: BroughtAlong } | BookingMutationDeny;

const FORBIDDEN: BookingMutationDeny = { ok: false, status: 403, code: "FORBIDDEN", error: "Forbidden" };

/**
 * Brings the records named to one of the days their booking stands on. Only the date
 * is written, as an edit of it by hand writes only the date. One a colleague
 * gave another day keeps it. One already on the new day is done, so a press
 * asked for twice, or whose answer was lost, does it once.
 */
export async function bringAlong(
  db: Database, actor: MutationActor, bookingId: string, asked: BringAlongInput,
): Promise<BringAlongResult> {
  const readable = await loadAccessibleBooking(db, actor, bookingId);
  if ("ok" in readable) return readable;
  const mayEnquiry = mayBringEnquiry(actor, readable.venueId);
  const mayDeal = canManageCommercial(actor, readable.venueId);
  if (!mayEnquiry && !mayDeal) return FORBIDDEN;

  try {
    return await db.transaction(async (tx): Promise<BringAlongResult> => {
      // Held until this commits, so the booking is not moved away while its records are brought to it.
      const [booking] = await tx.select().from(bookings).where(eq(bookings.id, bookingId)).limit(1).for("share");
      const timeZone = await zoneOfVenue(tx, readable.venueId);
      if (booking === undefined || !isOnADay(booking) || !sameDays(heldDays(booking, timeZone), asked.held)
        || (await daysBeside(tx, booking, timeZone)).some((days) => coversDay(days, asked.from))) {
        return { ok: false, status: 409, code: BOOKING_MOVED_AGAIN, error: "The booking has been moved again since. Nothing was changed." };
      }

      // The house order: the enquiries, then the deals (docs/engineering/the-spine.md).
      const heldEnquiries = !mayEnquiry || asked.enquiryIds.length === 0 ? [] : await tx.select({ id: enquiries.id, day: enquiries.preferredDate })
        .from(enquiries).where(and(openEnquiriesOf(booking), inArray(enquiries.id, asked.enquiryIds))).orderBy(asc(enquiries.id)).for("no key update");
      const heldDeals = !mayDeal || asked.dealIds.length === 0 ? [] : await tx.select({ id: opportunities.id, day: opportunities.preferredDate })
        .from(opportunities).where(and(openDealsOf(booking), inArray(opportunities.id, asked.dealIds))).orderBy(asc(opportunities.id)).for("no key update");

      const now = new Date();
      const toWrite = (held: readonly { readonly id: string; readonly day: string | null }[]): string[] =>
        held.filter(({ day }) => day === asked.from).map(({ id }) => id);
      const enquiriesToWrite = toWrite(heldEnquiries), dealsToWrite = toWrite(heldDeals);
      if (enquiriesToWrite.length > 0) {
        await tx.update(enquiries).set({ preferredDate: asked.to, updatedAt: now }).where(inArray(enquiries.id, enquiriesToWrite));
      }
      if (dealsToWrite.length > 0) {
        await tx.update(opportunities).set({ preferredDate: asked.to, updatedAt: now }).where(inArray(opportunities.id, dealsToWrite));
      }

      const judged = (record: "enquiry" | "deal", ids: readonly string[], may: boolean, held: readonly { readonly id: string; readonly day: string | null }[]) => {
        const on = new Map(held.map(({ id, day }) => [id, day]));
        const done = ids.filter((id) => on.get(id) === asked.from || on.get(id) === asked.to);
        const left: BroughtAlong["left"] = ids.filter((id) => !done.includes(id)).map((id) => {
          const day = on.get(id);
          return { record, id, why: !may ? "not_allowed" : day === undefined ? "not_open" : "changed", date: day ?? null };
        });
        return { done, left };
      };
      const ofEnquiries = judged("enquiry", [...new Set(asked.enquiryIds)], mayEnquiry, heldEnquiries);
      const ofDeals = judged("deal", [...new Set(asked.dealIds)], mayDeal, heldDeals);
      return { ok: true, answer: { brought: { enquiryIds: ofEnquiries.done, dealIds: ofDeals.done }, left: [...ofEnquiries.left, ...ofDeals.left] } };
    });
  } catch (error) {
    if (lockConflictOf(error) !== null) return { ok: false, status: 409, ...RETRY_ANSWER };
    throw error;
  }
}

/** Where the booking of a refused press stands now. */
export async function movedAgain(db: Reader, bookingId: string): Promise<BookingMovedAgain> {
  const [booking] = await db.select().from(bookings).where(eq(bookings.id, bookingId)).limit(1);
  return { held: booking === undefined || !isOnADay(booking) ? null : heldDays(booking, await zoneOfVenue(db, booking.venueId)) };
}
