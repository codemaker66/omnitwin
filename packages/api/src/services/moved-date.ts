import { and, asc, eq, inArray, isNull, ne, notInArray, or, sql, type SQL } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import {
  BOOKING_MOVED_AGAIN,
  CLOSED_ENQUIRY_STATES,
  OPEN_OPPORTUNITY_STAGES,
  SENT_PROPOSAL_STATUSES,
  coversDay,
  heldDays,
  inOrder,
  isOnOneOf,
  isOutOfDate,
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
// sent version is for a day on which its event has no booking, or for another
// day than the record that the next version takes its day from. Nothing of it is
// stored, so it goes by itself when a version for the right day is sent, or
// when the booking and that record are put back.
//
// A day is the venue's own. A booking stands on every day from the one it
// starts on to the Diary's day (04:00 to 04:00) it ends in. An event may be on
// several days, by one booking or by several, and nothing stored says which of
// them the wedding is on. So a day is never worked out here: the answer gives
// every day of the event, and the person says which it is.
// ---------------------------------------------------------------------------

type Reader = Pick<Database, "select">;
export type Times = Pick<BookingRow, "startsAt" | "endsAt">;

/** Far above what one event has. */
const NAMED_AT_MOST = 50;

/** The kinds that hold a room for their event. */
const HELD = ["hold", "ink"] as const;
/** ...and those that are for somebody on a day at all: a show-round is on a day of its own, and a block is the venue's. */
const FOR_SOMEBODY = ["prospect", ...HELD] as const;
/** A booking on a day for somebody, still in the Diary. */
const onADay = and(isNull(bookings.deletedAt), eq(bookings.status, "active"), inArray(bookings.kind, [...FOR_SOMEBODY]));

/**
 * Who may bring an enquiry along. By hand only a platform administrator changes
 * the date of an enquiry once it is sent. Here whoever may move the booking may
 * bring its enquiry to a day its event is on, and to no other, as whoever gives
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

/** The sent and accepted proposals asked for, each with every live booking of its event: one statement for them all. */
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
    booking: { id: bookings.id, kind: bookings.kind, startsAt: bookings.startsAt, endsAt: bookings.endsAt },
  }).from(proposals)
    .innerJoin(proposalVersions, and(eq(proposalVersions.proposalId, proposals.id), eq(proposalVersions.version, sentVersion)))
    .innerJoin(venues, eq(venues.id, proposals.venueId))
    .leftJoin(opportunities, itsDeal)
    .leftJoin(contacts, and(eq(contacts.id, opportunities.primaryContactId), eq(contacts.venueId, proposals.venueId), isNull(contacts.deletedAt)))
    .leftJoin(enquiries, itsEnquiry)
    .leftJoin(bookings, and(eq(bookings.eventId, itsEvent), eq(bookings.venueId, proposals.venueId), onADay))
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

/** What a sent version is for, beside the days a hall is held for its event. Null for one that names no day. */
function standingOf(first: SentRow, itsBookings: readonly NonNullable<SentRow["booking"]>[]): ProposalOutOfDate | null {
  const from = takesFrom(first);
  const madeFor = first.keepsNoFacts ? from?.day ?? null : namedDay(first.kept);
  if (madeFor === null) return null;
  const timeZone = resolveRotaTimeZone(first.timeZone);
  const holding = itsBookings.filter(({ kind }) => HELD.some((one) => one === kind));
  const daysOf = (some: typeof itsBookings): HeldDays[] => inOrder(some.map((booking) => heldDays(booking, timeZone)));
  const heldOn = daysOf(holding);
  const [firstDays] = heldOn;
  // Where an interest stands on a day of its own, a press that names only these days would be refused.
  const isAllOfIt = daysOf(itsBookings).length === heldOn.length;
  const onFirstDays = firstDays === undefined || !isAllOfIt ? undefined : holding.find((booking) => sameDays(heldDays(booking, timeZone), firstDays));
  return { madeFor, heldOn, bookingId: onFirstDays?.id ?? null, takesFrom: from, readsIt: first.keepsNoFacts };
}

interface Sent {
  readonly proposal: SentRow;
  readonly standing: ProposalOutOfDate;
}

/** The sent and accepted proposals asked for that name a day, each beside the days its event is held. */
async function sentOnes(db: Reader, asked: SQL | undefined): Promise<readonly Sent[]> {
  const byId = new Map<string, SentRow[]>();
  for (const row of await sentWithBookings(db, asked)) byId.set(row.id, [...byId.get(row.id) ?? [], row]);
  return [...byId.values()].flatMap((rows) => {
    const [first] = rows;
    const standing = first === undefined ? null : standingOf(first, rows.flatMap(({ booking }) => booking === null ? [] : [booking]));
    return first === undefined || standing === null ? [] : [{ proposal: first, standing }];
  });
}

/** Those of them that are out of date, each with its mark. */
async function outOfDate(db: Reader, asked: SQL | undefined): Promise<readonly { readonly proposal: SentRow; readonly mark: ProposalOutOfDate }[]> {
  return (await sentOnes(db, asked)).flatMap(({ proposal, standing }) => isOutOfDate(standing) ? [{ proposal, mark: standing }] : []);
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

type Joined = Pick<BookingRow, "id" | "venueId" | "eventId" | "enquiryId">;

/** The live bookings of a booking's event, itself among them; where it has no event, those of its enquiry. */
const liveOnesOf = ({ id, venueId, eventId, enquiryId }: Joined): SQL | undefined => and(
  eq(bookings.venueId, venueId), onADay,
  eventId !== null ? eq(bookings.eventId, eventId) : enquiryId !== null ? eq(bookings.enquiryId, enquiryId) : eq(bookings.id, id),
);

/** The sent proposals of its event; where it has no event, those of its enquiry and of a deal opened from that. */
const sentOnesOf = ({ venueId, eventId, enquiryId }: Joined): SQL | undefined => and(
  eq(proposals.venueId, venueId),
  eventId !== null ? eq(itsEvent, eventId) : enquiryId !== null ? eq(enquiries.id, enquiryId) : sql`false`,
);

/** The open enquiries of a booking's event, and the one it was made from, unless that one is of another event. */
const openEnquiriesOf = ({ venueId, eventId, enquiryId }: Joined): SQL | undefined => {
  const madeFrom = enquiryId === null ? sql`false` : eq(enquiries.id, enquiryId);
  return and(
    eq(enquiries.venueId, venueId),
    notInArray(enquiries.state, ["draft", ...CLOSED_ENQUIRY_STATES]),
    eventId === null ? madeFrom : or(eq(enquiries.eventId, eventId), and(madeFrom, isNull(enquiries.eventId))),
  );
};

/** The open or won deals of a booking's event, and those opened from its enquiry, unless they are of another event. */
const openDealsOf = ({ venueId, eventId, enquiryId }: Joined): SQL | undefined => {
  const openedFrom = enquiryId === null ? sql`false` : eq(opportunities.sourceEnquiryId, enquiryId);
  return and(
    eq(opportunities.venueId, venueId),
    isNull(opportunities.deletedAt),
    inArray(opportunities.stage, [...OPEN_OPPORTUNITY_STAGES]),
    eventId === null ? openedFrom : or(eq(opportunities.eventId, eventId), and(openedFrom, isNull(opportunities.eventId))),
  );
};

interface Standing {
  /** The days of the booking itself. */
  readonly held: HeldDays;
  /** The days of every live booking of its event, in order. */
  readonly eventDays: HeldDays[];
}

/** Where a booking and the others of its event stand, of the rows read. Null where it is on no day for anybody itself. */
function whereItStands(bookingId: string, live: readonly (Times & { readonly id: string })[], timeZone: string): Standing | null {
  const itself = live.find(({ id }) => id === bookingId);
  return itself === undefined ? null : { held: heldDays(itself, timeZone), eventDays: inOrder(live.map((times) => heldDays(times, timeZone))) };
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
  const timeZone = await zoneOfVenue(db, booking.venueId);
  const before = heldDays(left, timeZone);
  const now = whereItStands(bookingId, await db.select().from(bookings).where(liveOnesOf(booking)), timeZone);
  if (now === null || sameDays(before, now.held)) return null;
  const { held, eventDays } = now;

  /** The booking stood on that day and went from it: as a whole, whatever it stands on now, or by letting that day go. */
  const went = (day: string): boolean => coversDay(before, day)
    && (!coversDay(held, day) || (before.from < held.from && before.to < held.to) || (held.from < before.from && held.to < before.to));
  // A day that the event is not on is wrong. One that the booking went from may be, though the event is on it still.
  const isNamed = (day: string): boolean => !isOnOneOf(eventDays, day) || went(day);
  const leftOf = <Row extends { readonly day: string | null }>(rows: readonly Row[]) => rows
    .flatMap((row) => row.day !== null && isNamed(row.day) ? [{ ...row, day: row.day }] : []).slice(0, NAMED_AT_MOST);
  const asked = leftOf(await db
    .select({ id: enquiries.id, name: enquiries.name, email: enquiries.email, guestPhone: enquiries.guestPhone, day: enquiries.preferredDate })
    .from(enquiries).where(openEnquiriesOf(booking)).orderBy(asc(enquiries.id)));
  const deals = leftOf(await db.select({ id: opportunities.id, title: opportunities.title, day: opportunities.preferredDate })
    .from(opportunities).where(openDealsOf(booking)).orderBy(asc(opportunities.id)));
  const named = (await sentOnes(db, sentOnesOf(booking))).filter((sent) => isNamed(sent.standing.madeFor)).slice(0, NAMED_AT_MOST);
  if (asked.length + deals.length + named.length === 0) return null;
  return {
    held,
    eventDays,
    enquiries: asked.map((enquiry) => ({ id: enquiry.id, name: enquiryTitleName(enquiry), day: enquiry.day, mayBring: mayBringEnquiry(actor, booking.venueId) })),
    deals: deals.map((deal) => ({ ...deal, mayBring: canManageCommercial(actor, booking.venueId) })),
    proposals: named.map(({ proposal, standing }) => ({
      id: proposal.id,
      title: proposal.title,
      clientName: clientOf(proposal.contact ?? undefined, proposal.enquiry ?? undefined).name,
      status: proposal.status,
      sentAt: proposal.sentAt?.toISOString() ?? null,
      madeFor: standing.madeFor,
      heldOn: standing.heldOn,
      takesFrom: standing.takesFrom,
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
 * Brings the records named to the day the person chose, one of those that their event is on. Only the date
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
      // Every booking of the event, held until this commits: none is moved away while the records are brought to its day.
      // The holds come first, as a move takes a room's holds before the booking itself: so neither waits for the other.
      const live = await tx.select().from(bookings).where(liveOnesOf(readable)).orderBy(ne(bookings.kind, "hold"), asc(bookings.id)).for("share");
      const booking = live.find(({ id }) => id === bookingId);
      const now = whereItStands(bookingId, live, await zoneOfVenue(tx, readable.venueId));
      const seen = inOrder(asked.eventDays);
      if (booking === undefined || now?.eventDays.length !== seen.length || !now.eventDays.every((days, index) => sameDays(days, seen[index] ?? days))) {
        return { ok: false, status: 409, code: BOOKING_MOVED_AGAIN, error: "The event has been moved again since. Nothing was changed." };
      }

      // The house order: the enquiries, then the deals (docs/engineering/the-spine.md).
      const heldEnquiries = !mayEnquiry || asked.enquiryIds.length === 0 ? [] : await tx.select({ id: enquiries.id, day: enquiries.preferredDate })
        .from(enquiries).where(and(openEnquiriesOf(booking), inArray(enquiries.id, asked.enquiryIds))).orderBy(asc(enquiries.id)).for("no key update");
      const heldDeals = !mayDeal || asked.dealIds.length === 0 ? [] : await tx.select({ id: opportunities.id, day: opportunities.preferredDate })
        .from(opportunities).where(and(openDealsOf(booking), inArray(opportunities.id, asked.dealIds))).orderBy(asc(opportunities.id)).for("no key update");

      const updatedAt = new Date();
      const toWrite = (held: readonly { readonly id: string; readonly day: string | null }[]): string[] =>
        held.filter(({ day }) => day === asked.from).map(({ id }) => id);
      const enquiriesToWrite = toWrite(heldEnquiries), dealsToWrite = toWrite(heldDeals);
      if (enquiriesToWrite.length > 0) {
        await tx.update(enquiries).set({ preferredDate: asked.to, updatedAt }).where(inArray(enquiries.id, enquiriesToWrite));
      }
      if (dealsToWrite.length > 0) {
        await tx.update(opportunities).set({ preferredDate: asked.to, updatedAt }).where(inArray(opportunities.id, dealsToWrite));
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

/** Where the booking of a refused press and the others of its event stand now. */
export async function movedAgain(db: Reader, bookingId: string): Promise<BookingMovedAgain> {
  const [booking] = await db.select().from(bookings).where(eq(bookings.id, bookingId)).limit(1);
  const standing = booking === undefined ? null
    : whereItStands(bookingId, await db.select().from(bookings).where(liveOnesOf(booking)), await zoneOfVenue(db, booking.venueId));
  return standing ?? { held: null, eventDays: [] };
}
