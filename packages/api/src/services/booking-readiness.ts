import { and, asc, desc, eq, exists, gt, inArray, isNull, lt, ne, or, sql } from "drizzle-orm";
import {
  ConfirmBasisSchema,
  FORMER_COLLEAGUE,
  ROOM_BLOCKING_BOOKING_KINDS,
  missingFacts,
  type BookingConfirmation,
  type BookingReadiness,
  type ConfirmBasis,
  type ConfirmRule,
} from "@omnitwin/types";
import {
  bookingConfirmations,
  bookings,
  enquiries,
  proposalContractVersions,
  proposals,
  spaces,
  users,
} from "../db/schema.js";
import type { Database } from "../db/client.js";
import { userDisplayName } from "../utils/user-display-name.js";
import { confirmRuleOf } from "./confirm-rule.js";
import { signaturesOn, standingOn } from "./contract-signatures.js";
import { storedDocument } from "./contracts.js";
import { acceptedAmong } from "./deposits.js";
import { standingDeposits, type StandingDeposit } from "./desk-deposits.js";
import { readsAsAName } from "./greetable-name.js";
import { ownerIsTold } from "./hold-promotion.js";
import { proposalDays, type Days } from "./proposal-days.js";
import { acceptancesOf } from "./schedule-standing.js";

// ---------------------------------------------------------------------------
// What a booking has on record of what its venue asks for before it confirms
// one (T-1116): its proposal accepted, its agreement signed, its deposit
// received, each with the record that says so.
//
// One reader for every place that asks: the booking's drawer, the first
// screen, the Diary's list, the notice that a booking is ready, and the
// confirmation itself, which reads it again under its locks
// (confirm-by-rule.ts). So nothing is called ready that would be refused.
//
// The join is the booking's event, then its enquiry (docs/engineering/
// the-spine.md): a proposal of the same event, or one of the same enquiry that
// has no event yet; for a booking with no event (interest only), any proposal
// of its enquiry, whose event it takes when it is confirmed. Only an accepted
// one counts, also once the venue has filed it with Archive (acceptedAmong in
// deposits.ts, the house's one rule); one filed counts only while none stands
// at accepted. A booking that leads to no proposal, or to two that are
// accepted, is not known: nobody can say what is on record for it, which is
// not the same as something missing.
//
// An acceptance and a signature count alike whether the client gave them on
// their link or the venue wrote them down (T-1115), a signature until it is
// taken back. Each is said on the day it was given.
//
// Of an event's bookings a proposal is for the one on the day that the accepted
// version names, and for those whose days follow it without a gap
// (proposal-days.ts). What is on record for one date is not known for another,
// and one deposit never stands under confirmed bookings on two runs of days.
//
// "Received" is the Proposals desk's own measure of a deposit
// (desk-deposits.ts), whether it came by card or was written down. No other is
// made here. One that is on record is said also while the client has another
// version before them: that version is not accepted, and the money is there.
// Where the accepted version agrees payments, it is the whole of the first of
// them; where the first is due after the event there is no deposit to receive,
// and a rule that asks for one is met only with a reason. A proposal that was
// accepted and is open again keeps that measure, of the version last accepted
// and for the day that it names, and what is missing is said in the same words.
// ---------------------------------------------------------------------------

type Reader = Pick<Database, "select">;

/** What the join is made on, and the times that say which day it is for. */
export interface JoinedBooking {
  readonly id: string;
  readonly eventId: string | null;
  readonly enquiryId: string | null;
  readonly startsAt: Date;
  readonly endsAt: Date;
}

/** What was found for one booking. */
export type FoundFacts = Pick<BookingReadiness, "basis" | "unknown" | "days" | "depositFor" | "proposalId">;

const NO_DEPOSIT = { requestId: null, stands: null, cameBy: null, amountMinor: null, onRecordMinor: null, currency: null } as const;

function noFacts(state: "missing" | "not_known"): ConfirmBasis {
  return {
    accepted: { state, proposalId: null, version: null, at: null },
    signed: { state, agreementId: null, version: null, at: null },
    deposit: { state, ...NO_DEPOSIT },
  };
}

type Candidate = Pick<typeof proposals.$inferSelect, "id" | "status" | "eventId" | "enquiryId" | "sentVersion">;

/** Every proposal these bookings could rest on, the newest first. */
export async function proposalsOf(db: Reader, venueId: string, joined: readonly JoinedBooking[]): Promise<readonly Candidate[]> {
  const eventIds = [...new Set(joined.flatMap(({ eventId }) => eventId ?? []))];
  const enquiryIds = [...new Set(joined.flatMap(({ enquiryId }) => enquiryId ?? []))];
  if (eventIds.length + enquiryIds.length === 0) return [];
  return db.select({
    id: proposals.id, status: proposals.status, eventId: proposals.eventId, enquiryId: proposals.enquiryId, sentVersion: proposals.sentVersion,
  }).from(proposals)
    .where(and(
      eq(proposals.venueId, venueId),
      isNull(proposals.deletedAt),
      or(
        eventIds.length === 0 ? undefined : inArray(proposals.eventId, eventIds),
        enquiryIds.length === 0 ? undefined : inArray(proposals.enquiryId, enquiryIds),
      ),
    ))
    .orderBy(desc(proposals.updatedAt), desc(proposals.id));
}

/** Whether this proposal is one the booking could rest on. */
function restsOn(booking: JoinedBooking, proposal: Candidate): boolean {
  if (booking.eventId !== null && proposal.eventId !== null) return proposal.eventId === booking.eventId;
  return booking.enquiryId !== null && proposal.enquiryId === booking.enquiryId;
}

/** Where a deposit stands once it was paid as asked, or came unasked. A part given back since is the venue's own doing. */
const CAME: ReadonlySet<string> = new Set(["paid", "partially_refunded", "not_asked"]);

/** A deposit as the rule reads it: received by the desk's own measure, with what the venue holds of it now. Of Stripe's
 *  record and the venue's own, which can be of the same money, the one that holds more speaks (as depositStandsAt has it). */
export function depositFact(deposit: StandingDeposit | undefined): ConfirmBasis["deposit"] {
  if (deposit === undefined) return { state: "missing", ...NO_DEPOSIT };
  const { desk: { heldMinor }, cardHeldMinor, agreed } = deposit;
  if (typeof agreed === "object") {
    const received = agreed.heldMinor >= agreed.amountMinor;
    return {
      state: received ? "met" : "missing", requestId: deposit.requestId, stands: deposit.desk.state,
      cameBy: !received ? null : agreed.byCard ? "card" : "written_down",
      amountMinor: agreed.amountMinor, onRecordMinor: agreed.heldMinor, currency: deposit.desk.currency, agreed: true,
    };
  }
  // What was agreed cannot be read, or nothing is agreed before the event: no other money is taken for the deposit.
  const received = agreed === undefined && !deposit.desk.toCome && CAME.has(deposit.desk.state);
  return {
    state: received ? "met" : "missing",
    requestId: deposit.requestId,
    stands: deposit.desk.state,
    cameBy: !received ? null : cardHeldMinor > 0 && cardHeldMinor >= heldMinor ? "card" : "written_down",
    amountMinor: deposit.desk.amountMinor,
    onRecordMinor: Math.max(cardHeldMinor, heldMinor),
    currency: deposit.desk.currency,
    ...(agreed === "none" ? { noneAgreed: true } : {}),
  };
}

/** When something was given: at the client's own press, or on the day that the venue wrote down, at noon, which is that day wherever it is read. */
function givenAt(pressedAt: Date, writtenDownFor: string | null): string {
  return (writtenDownFor === null ? pressedAt : new Date(`${writtenDownFor}T12:00:00Z`)).toISOString();
}

/** What each of these accepted proposals has, read once for all of them. */
async function basisOfAccepted(db: Reader, accepted: readonly Candidate[]): Promise<ReadonlyMap<string, ConfirmBasis>> {
  if (accepted.length === 0) return new Map();
  const ids = accepted.map(({ id }) => id);
  const acceptedAt = new Map([...await acceptancesOf(db, ids)].map(([id, { at, on }]) => [id, givenAt(at, on)]));
  const versions = await db.select().from(proposalContractVersions)
    .where(inArray(proposalContractVersions.proposalId, ids))
    .orderBy(asc(proposalContractVersions.version));
  // The newest agreement of each: one made since is the one to be signed.
  const agreements = new Map(versions.map((row) => [row.proposalId, row]));
  const signatures = await signaturesOn(db, [...agreements.values()].map(({ id }) => id));
  const deposits = await standingDeposits(db, inArray(proposals.id, ids));

  return new Map(accepted.map((proposal): readonly [string, ConfirmBasis] => {
    const agreement = agreements.get(proposal.id);
    // Signed for the version that was accepted, and still the document that was signed.
    const signature = agreement === undefined || agreement.proposalVersion !== proposal.sentVersion || storedDocument(agreement) === null
      ? null : standingOn(signatures, agreement.id);
    return [proposal.id, {
      accepted: { state: "met", proposalId: proposal.id, version: proposal.sentVersion, at: acceptedAt.get(proposal.id) ?? null },
      signed: {
        state: signature === null ? "missing" : "met",
        agreementId: agreement?.id ?? null, version: agreement?.version ?? null,
        at: signature === null ? null : givenAt(signature.row.signedAt, signature.byHand?.signedOn ?? null),
      },
      deposit: depositFact(deposits.get(proposal.id)),
    }];
  }));
}

/** The client has it, or will: what came for it before still counts for it. One declined, withdrawn or expired is over. */
const STILL_OPEN: ReadonlySet<string> = new Set(["draft", "sent", "changes_requested"]);

/** What each booking has on record, by its id. Every booking is of this venue. */
export async function factsOf(db: Reader, venueId: string, joined: readonly JoinedBooking[]): Promise<ReadonlyMap<string, FoundFacts>> {
  const candidates = await proposalsOf(db, venueId, joined);
  const accepted = await acceptedAmong(db, candidates);
  const byProposal = await basisOfAccepted(db, candidates.filter(({ id }) => accepted.has(id)));
  const open = candidates.filter(({ status }) => STILL_OPEN.has(status)).map(({ id }) => id);
  const openDeposits = open.length === 0 ? new Map<string, StandingDeposit>() : await standingDeposits(db, inArray(proposals.id, open));
  // What came for one that is open is on record; and of one that agreed payments, what is missing can be said.
  const speaking = new Map([...openDeposits].map(([id, deposit]) => [id, { version: deposit.proposalVersion, fact: depositFact(deposit) }] as const)
    .filter(([, { fact }]) => fact.state === "met" || fact.agreed === true || fact.noneAgreed === true));
  const days = await proposalDays(db, venueId, joined, candidates.filter(({ id }) => accepted.has(id) || speaking.has(id)));
  /** The deposit as it counts for this booking: not where a confirmed one on other days rests on it already. */
  const depositOf = (booking: JoinedBooking, run: Days, proposalId: string, deposit: ConfirmBasis["deposit"]): Pick<ConfirmBasis, "deposit"> & Pick<FoundFacts, "depositFor"> => {
    const elsewhere = deposit.state === "met" ? days.depositWentWith(booking.id, run, { proposalId, requestId: deposit.requestId, agreed: deposit.agreed === true }) : null;
    return elsewhere === null ? { deposit } : { deposit: { state: "not_known", ...NO_DEPOSIT }, depositFor: elsewhere };
  };
  return new Map(joined.map((booking): readonly [string, FoundFacts] => {
    const mine = candidates.filter((proposal) => restsOn(booking, proposal));
    const [newest] = mine;
    if (newest === undefined) return [booking.id, { basis: noFacts("not_known"), unknown: "no_proposal", proposalId: null }];
    const theirs = mine.filter(({ id }) => accepted.has(id));
    const standing = theirs.filter(({ status }) => status === "accepted");
    const counted = (standing.length === 0 ? theirs : standing).map((proposal) => ({ proposal, ...days.judge(booking, proposal, proposal.sentVersion) }));
    const [first] = counted;
    if (first === undefined) {
      const basis = noFacts("missing");
      const deposits = mine.flatMap((proposal) => {
        const its = speaking.get(proposal.id);
        return its === undefined ? [] : [{ proposal, fact: its.fact, ...days.judge(booking, proposal, its.version ?? proposal.sentVersion) }];
      });
      const received = deposits.filter(({ fact }) => fact.state === "met");
      const own = received.find(({ verdict }) => verdict === "this");
      const short = deposits.find(({ fact, verdict }) => fact.state !== "met" && verdict === "this");
      if (own === undefined && short !== undefined) return [booking.id, { basis: { ...basis, deposit: short.fact }, unknown: null, proposalId: short.proposal.id }];
      const on = own ?? received[0];
      if (on === undefined) return [booking.id, { basis, unknown: null, proposalId: newest.id }];
      const { deposit, ...rest } = on.verdict === "this" ? depositOf(booking, on.run, on.proposal.id, on.fact)
        : { deposit: { state: "not_known" as const, ...NO_DEPOSIT }, ...(on.day === null ? {} : { depositFor: on.day }) };
      // The proposal is named with it: what a confirmation rested on is found by it.
      return [booking.id, { basis: { ...basis, accepted: { ...basis.accepted, proposalId: on.proposal.id }, deposit }, ...rest, unknown: null, proposalId: newest.id }];
    }
    const forIt = counted.filter(({ verdict }) => verdict !== "another");
    const [one] = forIt;
    if (one === undefined) {
      return [booking.id, {
        basis: noFacts("not_known"), unknown: "other_day", ...(first.day === null ? {} : { days: { proposal: first.day, ...first.own } }), proposalId: first.proposal.id,
      }];
    }
    const basis = byProposal.get(one.proposal.id);
    // Two are accepted: whichever were taken, the other says something else.
    if (forIt.length > 1 || basis === undefined) return [booking.id, { basis: noFacts("not_known"), unknown: "two_accepted", proposalId: one.proposal.id }];
    if (one.verdict === "unsaid") return [booking.id, { basis: noFacts("not_known"), unknown: "no_day", proposalId: one.proposal.id }];
    const { deposit, ...rest } = depositOf(booking, one.run, one.proposal.id, basis.deposit);
    return [booking.id, { basis: { ...basis, deposit }, ...rest, unknown: null, proposalId: one.proposal.id }];
  }));
}

/** The facts without their sums, for a reader who may not see money. */
export function withoutSums(basis: ConfirmBasis): ConfirmBasis {
  return { ...basis, deposit: { ...basis.deposit, amountMinor: null, onRecordMinor: null, currency: null } };
}

type BookingRow = typeof bookings.$inferSelect;

/** Whether a booking can still be confirmed at all: provisional or interest only, and not ended. */
function canBeConfirmed(booking: Pick<BookingRow, "kind" | "status">): boolean {
  return booking.status === "active" && (booking.kind === "hold" || booking.kind === "prospect");
}

/** The live holds on a booking's room at a time that crosses its own, the earliest first: whose owners are told once it is confirmed. */
export async function holdsBeside(
  db: Reader,
  booking: Pick<BookingRow, "id" | "spaceId" | "startsAt" | "endsAt">,
): Promise<readonly BookingRow[]> {
  return db.select().from(bookings)
    .where(and(
      eq(bookings.spaceId, booking.spaceId),
      eq(bookings.kind, "hold"),
      eq(bookings.status, "active"),
      isNull(bookings.deletedAt),
      ne(bookings.id, booking.id),
      lt(bookings.startsAt, booking.endsAt),
      gt(bookings.endsAt, booking.startsAt),
    ))
    .orderBy(asc(bookings.startsAt), asc(bookings.id));
}

/** What the venue has closed a booking's room for at a time that crosses its own, the earliest first. */
async function closuresBeside(db: Reader, booking: Pick<BookingRow, "spaceId" | "startsAt" | "endsAt">): Promise<string[]> {
  const rows = await db.select({ title: bookings.title }).from(bookings)
    .where(and(
      eq(bookings.spaceId, booking.spaceId),
      eq(bookings.kind, "internal_block"),
      eq(bookings.status, "active"),
      isNull(bookings.deletedAt),
      lt(bookings.startsAt, booking.endsAt),
      gt(bookings.endsAt, booking.startsAt),
    ))
    .orderBy(asc(bookings.startsAt), asc(bookings.id));
  return rows.map(({ title }) => title);
}

async function namesOf(db: Reader, ids: readonly string[]): Promise<ReadonlyMap<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await db.select({ id: users.id, name: userDisplayName }).from(users).where(inArray(users.id, [...new Set(ids)]));
  return new Map(rows.flatMap((row) => (row.name === null ? [] : [[row.id, row.name] as const])));
}

/** The names of those of a venue's hold owners who are told themselves. The office is told of any other's hold, as of one nobody owns. */
async function ownersTold(
  db: Reader,
  venueId: string,
  ids: readonly string[],
  holdOwnerRoles: ReadonlySet<string>,
): Promise<ReadonlyMap<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await db.select({ id: users.id, role: users.role, venueId: users.venueId, name: userDisplayName }).from(users)
    .where(inArray(users.id, [...new Set(ids)]));
  return new Map(rows.flatMap((row) => (row.name === null || !ownerIsTold(row, venueId, holdOwnerRoles) ? [] : [[row.id, row.name] as const])));
}

/** What each confirmation of a booking rested on, the newest first. */
async function confirmationsOf(db: Reader, bookingId: string, seesSums: boolean): Promise<BookingConfirmation[]> {
  const rows = await db.select().from(bookingConfirmations)
    .where(eq(bookingConfirmations.bookingId, bookingId))
    .orderBy(desc(bookingConfirmations.confirmedAt), desc(bookingConfirmations.id));
  const names = await namesOf(db, rows.map((row) => row.confirmedBy));
  return rows.map((row) => {
    const basis = ConfirmBasisSchema.parse(row.basis);
    return {
      id: row.id,
      confirmedBy: names.get(row.confirmedBy) ?? FORMER_COLLEAGUE,
      confirmedAt: row.confirmedAt.toISOString(),
      rule: { needsAccepted: row.needsAccepted, needsSigned: row.needsSigned, needsDeposit: row.needsDeposit, allowsException: row.allowsException },
      basis: seesSums ? basis : withoutSums(basis),
      exceptionReason: row.exceptionReason,
      exception: row.isException,
      reasonRemoved: row.reasonRemovedAt !== null,
      told: row.told,
    };
  });
}

/** The enquiry a booking is joined to: the one it was made from, or the newest of its event. */
async function enquiryOf(db: Reader, booking: BookingRow): Promise<BookingReadiness["enquiry"]> {
  const { enquiryId, eventId, venueId } = booking;
  const joined = enquiryId !== null ? eq(enquiries.id, enquiryId) : eventId !== null ? eq(enquiries.eventId, eventId) : null;
  if (joined === null) return undefined;
  const [enquiry] = await db.select({ name: enquiries.name }).from(enquiries)
    .where(and(eq(enquiries.venueId, venueId), joined))
    .orderBy(desc(enquiries.createdAt), desc(enquiries.id)).limit(1);
  return enquiry === undefined ? undefined : { name: readsAsAName(enquiry.name) ? enquiry.name : null, own: enquiryId !== null };
}

/**
 * What one booking has on record, what is missing by the venue's rule, and what
 * it was confirmed on. The roles that may own a hold are passed in by whoever
 * asks: booking-mutations.ts has them, and it reaches this module.
 */
export async function bookingReadiness(
  db: Reader,
  booking: BookingRow,
  seesSums: boolean,
  holdOwnerRoles: ReadonlySet<string>,
): Promise<BookingReadiness> {
  const rule = await confirmRuleOf(db, booking.venueId);
  const found: FoundFacts = (await factsOf(db, booking.venueId, [booking])).get(booking.id) ?? { basis: noFacts("not_known"), unknown: "no_proposal", proposalId: null };
  const open = canBeConfirmed(booking);
  // Once it is confirmed they still stand, and theirs are the owners who were told.
  const confirmed = booking.status === "active" && booking.kind === "ink";
  const beside = (open || confirmed) && rule !== null ? await holdsBeside(db, booking) : [];
  const closedFor = (open || confirmed) && rule !== null ? await closuresBeside(db, booking) : [];
  const enquiry = rule !== null && found.unknown === "no_proposal" ? await enquiryOf(db, booking) : undefined;
  const owners = await ownersTold(db, booking.venueId, beside.flatMap(({ ownerUserId }) => ownerUserId ?? []), holdOwnerRoles);
  return {
    bookingId: booking.id,
    rule,
    ready: open && rule !== null && missingFacts(rule, found.basis).length === 0,
    ...found,
    ...(enquiry === undefined ? {} : { enquiry }),
    basis: seesSums ? found.basis : withoutSums(found.basis),
    alsoHeldBy: beside.map(({ ownerUserId }) => (ownerUserId === null ? null : owners.get(ownerUserId) ?? null)),
    ...(closedFor.length === 0 ? {} : { closedFor }),
    confirmations: await confirmationsOf(db, booking.id, seesSums),
  };
}

/**
 * The venue's bookings that can be confirmed by its rule now, the soonest
 * first: not over, in a room it still has, and with no confirmed booking and no
 * closure of that room on any of their time. None where it has no rule.
 */
export async function readyBookings(
  db: Reader,
  venueId: string,
  rule: ConfirmRule | null,
  now: Date,
  only?: readonly string[],
): Promise<readonly BookingRow[]> {
  if (rule === null || only?.length === 0) return [];
  const open = (await db.select({ booking: bookings }).from(bookings)
    .innerJoin(spaces, and(eq(spaces.id, bookings.spaceId), isNull(spaces.deletedAt)))
    .where(and(
      eq(bookings.venueId, venueId),
      isNull(bookings.deletedAt),
      eq(bookings.status, "active"),
      inArray(bookings.kind, ["hold", "prospect"]),
      gt(bookings.endsAt, now),
      only === undefined ? undefined : inArray(bookings.id, [...only]),
      // An acceptance and a signature are read from an accepted proposal, so without one a rule that asks for either is not met.
      exists(db.select({ one: sql`1` }).from(proposals).where(and(
        eq(proposals.venueId, venueId),
        rule.needsAccepted || rule.needsSigned ? inArray(proposals.status, ["accepted", "archived"]) : undefined,
        isNull(proposals.deletedAt),
        or(eq(proposals.eventId, bookings.eventId), eq(proposals.enquiryId, bookings.enquiryId)),
      ))),
    ))
    .orderBy(asc(bookings.startsAt), asc(bookings.id)))
    .map((row) => row.booking);
  if (open.length === 0) return [];
  const facts = await factsOf(db, venueId, open);
  const met = open.filter((booking) => {
    const found = facts.get(booking.id);
    return found !== undefined && missingFacts(rule, found.basis).length === 0;
  });
  if (met.length === 0) return [];
  const taken = await db.select({ spaceId: bookings.spaceId, startsAt: bookings.startsAt, endsAt: bookings.endsAt }).from(bookings)
    .where(and(
      eq(bookings.venueId, venueId),
      isNull(bookings.deletedAt),
      eq(bookings.status, "active"),
      inArray(bookings.kind, [...ROOM_BLOCKING_BOOKING_KINDS]),
      gt(bookings.endsAt, now),
      inArray(bookings.spaceId, [...new Set(met.map(({ spaceId }) => spaceId))]),
    ));
  return met.filter((booking) => !taken.some((other) => other.spaceId === booking.spaceId
    && other.startsAt.getTime() < booking.endsAt.getTime() && booking.startsAt.getTime() < other.endsAt.getTime()));
}
