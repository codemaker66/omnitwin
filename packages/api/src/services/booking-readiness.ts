import { and, asc, desc, eq, exists, gt, inArray, isNull, lt, ne, or, sql } from "drizzle-orm";
import {
  ConfirmBasisSchema,
  FORMER_COLLEAGUE,
  missingFacts,
  type BookingConfirmation,
  type BookingReadiness,
  type ConfirmBasis,
  type ConfirmRule,
} from "@omnitwin/types";
import {
  bookingConfirmations,
  bookings,
  proposalContractSignatures,
  proposalContractVersions,
  proposals,
  proposalStatusHistory,
  spaces,
  users,
} from "../db/schema.js";
import type { Database } from "../db/client.js";
import { userDisplayName } from "../utils/user-display-name.js";
import { confirmRuleOf } from "./confirm-rule.js";
import { storedDocument } from "./contracts.js";
import { standingDeposits } from "./desk-deposits.js";
import { ownerIsTold } from "./hold-promotion.js";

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
// one counts. A booking that leads to no proposal, or to two that are
// accepted, is not known: nobody can say what is on record for it, which is
// not the same as something missing.
//
// "Received" is the Proposals desk's own measure of a deposit
// (desk-deposits.ts), whether it came by card or was written down. No other is
// made here.
// ---------------------------------------------------------------------------

type Reader = Pick<Database, "select">;

/** What the join is made on. */
export interface JoinedBooking {
  readonly id: string;
  readonly eventId: string | null;
  readonly enquiryId: string | null;
}

/** What was found for one booking. */
export interface FoundFacts {
  readonly basis: ConfirmBasis;
  readonly unknown: BookingReadiness["unknown"];
  /** The proposal to look at to put right what is missing. */
  readonly proposalId: string | null;
}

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

/** What each of these accepted proposals has, read once for all of them. */
async function basisOfAccepted(db: Reader, accepted: readonly Candidate[]): Promise<ReadonlyMap<string, ConfirmBasis>> {
  if (accepted.length === 0) return new Map();
  const ids = accepted.map(({ id }) => id);
  const steps = await db.select({ proposalId: proposalStatusHistory.proposalId, at: proposalStatusHistory.createdAt }).from(proposalStatusHistory)
    .where(and(inArray(proposalStatusHistory.proposalId, ids), eq(proposalStatusHistory.toStatus, "accepted")))
    .orderBy(asc(proposalStatusHistory.createdAt));
  const acceptedAt = new Map(steps.map(({ proposalId, at }) => [proposalId, at]));
  const versions = await db.select().from(proposalContractVersions)
    .where(inArray(proposalContractVersions.proposalId, ids))
    .orderBy(asc(proposalContractVersions.version));
  // The newest agreement of each: one made since is the one to be signed.
  const agreements = new Map(versions.map((row) => [row.proposalId, row]));
  const signatures = agreements.size === 0 ? [] : await db
    .select({ versionId: proposalContractSignatures.contractVersionId, at: proposalContractSignatures.signedAt })
    .from(proposalContractSignatures)
    .where(inArray(proposalContractSignatures.contractVersionId, [...agreements.values()].map(({ id }) => id)));
  const signedAt = new Map(signatures.map(({ versionId, at }) => [versionId, at]));
  const deposits = await standingDeposits(db, inArray(proposals.id, ids));

  return new Map(accepted.map((proposal): readonly [string, ConfirmBasis] => {
    const agreement = agreements.get(proposal.id);
    // Signed for the version that was accepted, and still the document that was signed.
    const signature = agreement === undefined || agreement.proposalVersion !== proposal.sentVersion || storedDocument(agreement) === null
      ? undefined : signedAt.get(agreement.id);
    const deposit = deposits.get(proposal.id);
    const received = deposit !== undefined && !deposit.desk.toCome && (deposit.desk.state === "paid" || deposit.desk.state === "not_asked");
    return [proposal.id, {
      accepted: { state: "met", proposalId: proposal.id, version: proposal.sentVersion, at: acceptedAt.get(proposal.id)?.toISOString() ?? null },
      signed: {
        state: signature === undefined ? "missing" : "met",
        agreementId: agreement?.id ?? null, version: agreement?.version ?? null, at: signature?.toISOString() ?? null,
      },
      deposit: deposit === undefined ? { state: "missing", ...NO_DEPOSIT } : {
        state: received ? "met" : "missing",
        requestId: deposit.requestId,
        stands: deposit.desk.state,
        cameBy: !received ? null : deposit.paidByCard ? "card" : "written_down",
        amountMinor: deposit.desk.amountMinor,
        onRecordMinor: deposit.paidByCard ? deposit.desk.amountMinor : deposit.desk.heldMinor,
        currency: deposit.desk.currency,
      },
    }];
  }));
}

/** What each booking has on record, by its id. Every booking is of this venue. */
export async function factsOf(db: Reader, venueId: string, joined: readonly JoinedBooking[]): Promise<ReadonlyMap<string, FoundFacts>> {
  const candidates = await proposalsOf(db, venueId, joined);
  const byProposal = await basisOfAccepted(db, candidates.filter(({ status }) => status === "accepted"));
  return new Map(joined.map((booking): readonly [string, FoundFacts] => {
    const mine = candidates.filter((proposal) => restsOn(booking, proposal));
    const [newest] = mine;
    if (newest === undefined) return [booking.id, { basis: noFacts("not_known"), unknown: "no_proposal", proposalId: null }];
    const accepted = mine.filter(({ status }) => status === "accepted");
    const [one] = accepted;
    if (one === undefined) return [booking.id, { basis: noFacts("missing"), unknown: null, proposalId: newest.id }];
    const basis = byProposal.get(one.id);
    // Two are accepted: whichever were taken, the other says something else.
    if (accepted.length > 1 || basis === undefined) return [booking.id, { basis: noFacts("not_known"), unknown: "two_accepted", proposalId: one.id }];
    return [booking.id, { basis, unknown: null, proposalId: one.id }];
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
  const found = (await factsOf(db, booking.venueId, [booking])).get(booking.id) ?? { basis: noFacts("not_known"), unknown: "no_proposal" as const, proposalId: null };
  const open = canBeConfirmed(booking);
  // Once it is confirmed they still stand, and theirs are the owners who were told.
  const confirmed = booking.status === "active" && booking.kind === "ink";
  const beside = (open || confirmed) && rule !== null ? await holdsBeside(db, booking) : [];
  const owners = await ownersTold(db, booking.venueId, beside.flatMap(({ ownerUserId }) => ownerUserId ?? []), holdOwnerRoles);
  return {
    bookingId: booking.id,
    rule,
    ready: open && rule !== null && missingFacts(rule, found.basis).length === 0,
    basis: seesSums ? found.basis : withoutSums(found.basis),
    unknown: found.unknown,
    proposalId: found.proposalId,
    alsoHeldBy: beside.map(({ ownerUserId }) => (ownerUserId === null ? null : owners.get(ownerUserId) ?? null)),
    confirmations: await confirmationsOf(db, booking.id, seesSums),
  };
}

/**
 * The venue's bookings that can be confirmed by its rule now, the soonest
 * first: not over, in a room it still has, and with no confirmed booking
 * already standing on some of their time. None where it has no rule.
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
      // Every fact is read from an accepted proposal, so without one nothing is met.
      exists(db.select({ one: sql`1` }).from(proposals).where(and(
        eq(proposals.venueId, venueId),
        eq(proposals.status, "accepted"),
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
  const confirmed = await db.select({ spaceId: bookings.spaceId, startsAt: bookings.startsAt, endsAt: bookings.endsAt }).from(bookings)
    .where(and(
      eq(bookings.venueId, venueId),
      isNull(bookings.deletedAt),
      eq(bookings.status, "active"),
      eq(bookings.kind, "ink"),
      gt(bookings.endsAt, now),
      inArray(bookings.spaceId, [...new Set(met.map(({ spaceId }) => spaceId))]),
    ));
  return met.filter((booking) => !confirmed.some((ink) => ink.spaceId === booking.spaceId
    && ink.startsAt.getTime() < booking.endsAt.getTime() && booking.startsAt.getTime() < ink.endsAt.getTime()));
}
