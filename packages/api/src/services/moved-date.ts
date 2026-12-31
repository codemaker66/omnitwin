import { and, asc, eq, inArray, isNull, ne, notInArray, or, sql, type SQL } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import {
  BOOKING_MOVED_AGAIN,
  CLOSED_ENQUIRY_STATES,
  OPEN_OPPORTUNITY_STAGES,
  SENT_PROPOSAL_STATUSES,
  resolveRotaTimeZone,
  rotaLocalDate,
  type BookingMovedAgain,
  type BringAlongInput,
  type BroughtAlong,
  type DayLeftBehind,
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
import { daysOfBooking, namedDay, versionDay, zoneOfVenue } from "./proposal-days.js";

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
// A day is the venue's own. A booking's day is the one it starts on; it stands
// on every day of the Diary (04:00 to 04:00) that it reaches into, so one of
// two days that is moved by one still stands on the day it is asked about.
// ---------------------------------------------------------------------------

type Reader = Pick<Database, "select">;
type Times = Pick<BookingRow, "startsAt" | "endsAt">;

/** Far above what one event has. */
const NAMED_AT_MOST = 50;

/** The kinds that hold a room for their event. */
const HELD = ["hold", "ink"] as const;
/** ...and those that are for somebody on a day at all: a show-round is on a day of its own, and a block is the venue's. */
const FOR_SOMEBODY = ["prospect", ...HELD] as const;

/** The day a booking starts on. */
function dayOf(startsAt: Date, timeZone: string): string {
  return rotaLocalDate(startsAt.getTime(), timeZone);
}

function standsOn(times: Times, day: string, timeZone: string): boolean {
  const { from, to } = daysOfBooking(times, timeZone);
  return day === dayOf(times.startsAt, timeZone) || (from <= day && day <= to);
}

/**
 * Who may bring an enquiry along. By hand only a platform administrator changes
 * the date of an enquiry once it is sent. Here whoever may move the booking may
 * bring its enquiry to the booking's own day, and to no other, as whoever gives
 * an event its number of guests writes it on the enquiry too (event-numbers.ts).
 */
function mayBringEnquiry(actor: MutationActor, venueId: string): boolean {
  return isPlatformAdmin(actor) || canWriteBookings(actor, venueId);
}

/** The start a change of a booking left: what the person saw of it, or the row as it stood before. Null when it moves no start. */
export function startLeft(patch: Pick<UpdateBookingInput, "startsAt" | "seen">, before: Date | null): Date | null {
  if (patch.startsAt === undefined) return null;
  return patch.seen?.startsAt === undefined ? before : new Date(patch.seen.startsAt);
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

function markOf(first: SentRow, itsBookings: readonly SentRow["booking"][]): ProposalOutOfDate | null {
  const from = takesFrom(first);
  const madeFor = first.keepsNoFacts ? from?.day ?? null : namedDay(first.kept);
  const timeZone = resolveRotaTimeZone(first.timeZone);
  if (madeFor === null || itsBookings.some((booking) => standsOn(booking, madeFor, timeZone))) return null;
  const heldOn = [...new Set(itsBookings.map(({ startsAt }) => dayOf(startsAt, timeZone)))];
  return { madeFor, heldOn, bookingId: heldOn.length === 1 ? itsBookings[0]?.id ?? null : null, takesFrom: from, readsIt: first.keepsNoFacts };
}

/** The proposals asked for that are out of date, each with its mark. */
async function outOfDate(db: Reader, asked: SQL | undefined): Promise<readonly { readonly proposal: SentRow; readonly mark: ProposalOutOfDate }[]> {
  const byId = new Map<string, SentRow[]>();
  for (const row of await sentWithBookings(db, asked)) byId.set(row.id, [...byId.get(row.id) ?? [], row]);
  return [...byId.values()].flatMap((rows) => {
    const [first] = rows;
    const mark = first === undefined ? null : markOf(first, rows.map(({ booking }) => booking));
    return first === undefined || mark === null ? [] : [{ proposal: first, mark }];
  });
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

/** Whether a live booking of the same event, or of the same enquiry, stands on that day: this one, or another beside it. */
async function dayStillStands(db: Reader, booking: BookingRow, day: string, timeZone: string): Promise<boolean> {
  if (standsOn(booking, day, timeZone)) return true;
  if (booking.eventId === null && booking.enquiryId === null) return false;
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
  return beside.some((times) => standsOn(times, day, timeZone));
}

/** Whether a booking is on a day for somebody: a hold, a confirmed booking or an interest, still in the Diary. */
function isOnADay(booking: Pick<BookingRow, "status" | "deletedAt" | "kind">): boolean {
  return booking.status === "active" && booking.deletedAt === null && FOR_SOMEBODY.some((kind) => kind === booking.kind);
}

/** The versions that keep no day of their own and are read by their client off one of these records. */
async function showingTheirDay(
  db: Reader, venueId: string, day: string, enquiryIds: readonly string[], dealIds: readonly string[],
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
      return row.dealDay === day && row.dealId !== null && dealIds.includes(row.dealId) ? [{ ...said, record: "deal" as const, recordId: row.dealId }] : [];
    }
    return row.enquiryDay === day && row.enquiryId !== null && enquiryIds.includes(row.enquiryId)
      ? [{ ...said, record: "enquiry" as const, recordId: row.enquiryId }] : [];
  }).slice(0, NAMED_AT_MOST);
}

/**
 * What still carries the day a booking left: null when nothing does, and
 * undefined for somebody who may not read the venue's deals and proposals, so
 * that no name of one ever reaches them.
 */
export async function readLeftBehind(
  db: Reader, actor: MutationActor, bookingId: string, left: Date | string,
): Promise<DayLeftBehind | null | undefined> {
  const [booking] = await db.select().from(bookings).where(eq(bookings.id, bookingId)).limit(1);
  if (booking === undefined || !canManageCommercial(actor, booking.venueId)) return undefined;
  if (!isOnADay(booking)) return null;
  const timeZone = await zoneOfVenue(db, booking.venueId);
  const from = typeof left === "string" ? left : dayOf(left, timeZone);
  const to = dayOf(booking.startsAt, timeZone);
  if (from === to) return null;

  // While a booking of the event stands on that day, its records may well mean that one. A proposal is judged by its mark.
  const stands = await dayStillStands(db, booking, from, timeZone);
  const asked = stands ? [] : await db.select({ id: enquiries.id, name: enquiries.name, email: enquiries.email, guestPhone: enquiries.guestPhone })
    .from(enquiries).where(and(openEnquiriesOf(booking), eq(enquiries.preferredDate, from))).orderBy(asc(enquiries.id)).limit(NAMED_AT_MOST);
  const deals = stands ? [] : await db.select({ id: opportunities.id, title: opportunities.title })
    .from(opportunities).where(and(openDealsOf(booking), eq(opportunities.preferredDate, from))).orderBy(asc(opportunities.id)).limit(NAMED_AT_MOST);
  const marked = booking.eventId === null ? [] : await outOfDate(db, and(eq(proposals.venueId, booking.venueId), eq(itsEvent, booking.eventId)));
  const named = marked.filter(({ mark }) => mark.madeFor === from).slice(0, NAMED_AT_MOST);
  if (asked.length + deals.length + named.length === 0) return null;
  return {
    from,
    to,
    enquiries: asked.map((enquiry) => ({ id: enquiry.id, name: enquiryTitleName(enquiry), mayBring: mayBringEnquiry(actor, booking.venueId) })),
    deals: deals.map((deal) => ({ ...deal, mayBring: canManageCommercial(actor, booking.venueId) })),
    proposals: named.map(({ proposal }) => ({
      id: proposal.id,
      title: proposal.title,
      clientName: clientOf(proposal.contact ?? undefined, proposal.enquiry ?? undefined).name,
      status: proposal.status,
      sentAt: proposal.sentAt?.toISOString() ?? null,
    })),
    showing: await showingTheirDay(db, booking.venueId, from, asked.map(({ id }) => id), deals.map(({ id }) => id)),
  };
}

/**
 * readLeftBehind for the answer to a write, on that write's own transaction and before it commits: once a booking is
 * moved, nobody waits for a second connection to be told so. In a savepoint, so that a reading that fails is reported
 * and says nothing, and the write stands.
 */
export async function tellLeftBehind(
  conn: BookingDbConn, actor: MutationActor, bookingId: string, left: Date | string, logger?: FastifyBaseLogger,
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
 * Brings the records named to the day their booking stands on. Only the date
 * is written, as an edit of it by hand writes only the date. One a colleague
 * gave another day keeps it. One already on the new day is done, so a press
 * asked for twice, or whose answer was lost, does it once.
 */
export async function bringAlong(
  db: Database, actor: MutationActor, bookingId: string, asked: BringAlongInput, logger?: FastifyBaseLogger,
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
      if (booking === undefined || !isOnADay(booking) || dayOf(booking.startsAt, timeZone) !== asked.to
        || await dayStillStands(tx, booking, asked.from, timeZone)) {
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
      const leftBehind = await tellLeftBehind(tx, actor, bookingId, asked.from, logger);
      return {
        ok: true,
        answer: {
          brought: { enquiryIds: ofEnquiries.done, dealIds: ofDeals.done },
          left: [...ofEnquiries.left, ...ofDeals.left],
          ...(leftBehind === undefined ? {} : { leftBehind }),
        },
      };
    });
  } catch (error) {
    if (lockConflictOf(error) !== null) return { ok: false, status: 409, ...RETRY_ANSWER };
    throw error;
  }
}

/** Where the booking of a refused press stands now, and what still carries the day it was asked about. */
export async function movedAgain(db: Reader, actor: MutationActor, bookingId: string, from: string): Promise<BookingMovedAgain> {
  const [booking] = await db.select().from(bookings).where(eq(bookings.id, bookingId)).limit(1);
  const day = booking === undefined || !isOnADay(booking) ? null : dayOf(booking.startsAt, await zoneOfVenue(db, booking.venueId));
  return { day, leftBehind: await readLeftBehind(db, actor, bookingId, from) ?? null };
}
