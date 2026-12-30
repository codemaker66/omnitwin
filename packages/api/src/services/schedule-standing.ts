import { and, asc, eq, inArray, isNull, lte, sql } from "drizzle-orm";
import {
  ProposalVersionPayloadSchema,
  firstIsDeposit,
  paymentTotals,
  rotaLocalDate,
  standingOf,
  type DepositRequestView,
  type Schedule,
  type ScheduleStanding,
} from "@omnitwin/types";
import { enquiries, events, opportunities, proposalStatusHistory, proposalVersions, proposals, venues } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { proposalDepositViews } from "./deposits.js";
import { notGoingAhead } from "./event-invitations.js";
import { namedDay } from "./proposal-days.js";
import { movementsOf, recordedPayments, type Recorded } from "./payments/recorded-payments.js";

// ---------------------------------------------------------------------------
// The payments that an accepted version agrees, beside what the venue holds.
//
// One reader for every place that says it: the desk's row and its count, the
// money panel, the client's page and the venue's rule for confirming a booking.
// What is held is one sum (heldOnProposal), and where each payment stands is
// worked out from it each time (standingOf, in the shared types). Nothing of it
// is stored, nothing here writes, and it takes no lock.
//
// The accepted version is the proposal's sent_version while it stands at
// accepted. One that is open again has no agreed payments to speak of on any
// page. Only the rule for confirming still asks it for a deposit: the largest
// that it was to begin with (reopenedDeposits).
// ---------------------------------------------------------------------------

type Reader = Pick<Database, "select">;

/** A client's yes on record: when it was written, and the day the venue wrote down for it where it did. */
export interface Acceptance {
  readonly at: Date;
  readonly on: string | null;
}

/** The acceptance on record of each of these proposals, the last where there are more. */
export async function acceptancesOf(db: Reader, proposalIds: readonly string[]): Promise<ReadonlyMap<string, Acceptance>> {
  if (proposalIds.length === 0) return new Map();
  const steps = await db.select({ proposalId: proposalStatusHistory.proposalId, at: proposalStatusHistory.createdAt, on: proposalStatusHistory.acceptedOn })
    .from(proposalStatusHistory)
    .where(and(inArray(proposalStatusHistory.proposalId, [...proposalIds]), eq(proposalStatusHistory.toStatus, "accepted")))
    .orderBy(asc(proposalStatusHistory.createdAt));
  return new Map(steps.map(({ proposalId, at, on }) => [proposalId, { at, on }]));
}

export interface HeldOnProposal {
  readonly heldMinor: number;
  /** Of that, what only Stripe's record says. */
  readonly byCardMinor: number;
}

/** What Stripe took for a request, less what has been given back there since. */
export function cardHeldMinor(attempts: DepositRequestView["payments"]): number {
  return attempts.filter(({ state }) => state === "paid" || state === "partially_refunded")
    .reduce((held, attempt) => held + attempt.amountMinor - attempt.amountRefundedMinor, 0);
}

/**
 * What the venue holds on a proposal. For each deposit request, withdrawn ones
 * too, Stripe's record or the venue's own, whichever says more: the two can be
 * the same money seen twice. Then what was written down against none.
 */
export function heldOnProposal(requests: readonly Pick<DepositRequestView, "id" | "payments">[], records: readonly Recorded[]): HeldOnProposal {
  let { heldMinor } = paymentTotals(movementsOf(records, null));
  let byCardMinor = 0;
  for (const { id, payments } of requests) {
    const recorded = paymentTotals(movementsOf(records, id)).heldMinor;
    const moreByCard = Math.max(0, cardHeldMinor(payments) - recorded);
    heldMinor += recorded + moreByCard;
    byCardMinor += moreByCard;
  }
  return { heldMinor, byCardMinor };
}

/** What an accepted version agrees, with the days it is read by. */
export interface Agreed {
  readonly version: number;
  readonly schedule: Schedule;
  /** The day the acceptance went on record, on the venue's calendar. The day it was given on, where the venue wrote that
   *  down (Acceptance.on), says when the client said yes, and moves no payment: the client's page has the same day under the total. */
  readonly recordedOn: string;
  readonly recordedByVenue: boolean;
  readonly agreedForDay: string | null;
  readonly eventDay: string | null;
  readonly goingAhead: boolean;
  readonly timeZone: string;
}

/**
 * Of these accepted proposals, the ones whose accepted version agrees payments.
 * "unread" where it has some that this release cannot read: whoever asks must
 * not take that for none. The event and its day are the ones the client's page
 * goes by (clientFacts in proposal-taken.ts).
 */
export async function agreedOn(db: Reader, proposalIds: readonly string[]): Promise<ReadonlyMap<string, Agreed | "unread">> {
  if (proposalIds.length === 0) return new Map();
  const rows = await db.select({
    id: proposals.id,
    version: proposalVersions.version,
    payload: proposalVersions.payload,
    timeZone: venues.timezone,
    eventDay: sql<string | null>`COALESCE(${opportunities.preferredDate}, ${enquiries.preferredDate})::text`,
    eventStatus: events.status,
  }).from(proposals)
    .innerJoin(proposalVersions, and(eq(proposalVersions.proposalId, proposals.id), eq(proposalVersions.version, proposals.sentVersion)))
    .innerJoin(venues, eq(venues.id, proposals.venueId))
    .leftJoin(opportunities, and(eq(opportunities.id, proposals.opportunityId), eq(opportunities.venueId, proposals.venueId), isNull(opportunities.deletedAt)))
    .leftJoin(enquiries, and(
      eq(enquiries.id, sql`COALESCE(${proposals.enquiryId}, ${opportunities.sourceEnquiryId})`), eq(enquiries.venueId, proposals.venueId),
    ))
    .leftJoin(events, and(
      eq(events.id, sql`COALESCE(${proposals.eventId}, ${opportunities.eventId}, ${enquiries.eventId})`),
      eq(events.venueId, proposals.venueId), isNull(events.deletedAt),
    ))
    .where(and(inArray(proposals.id, [...proposalIds]), sql`${proposalVersions.payload} -> 'schedule' IS NOT NULL`));
  const acceptances = await acceptancesOf(db, rows.map(({ id }) => id));
  return new Map(rows.map(({ id, version, payload, timeZone, eventDay, eventStatus }): readonly [string, Agreed | "unread"] => {
    const read = ProposalVersionPayloadSchema.safeParse(payload);
    const yes = acceptances.get(id);
    if (!read.success || read.data.schedule === undefined || yes === undefined) return [id, "unread"];
    return [id, {
      version,
      schedule: read.data.schedule,
      recordedOn: rotaLocalDate(yes.at.getTime(), timeZone),
      recordedByVenue: yes.on !== null,
      agreedForDay: namedDay(read.data.facts?.eventDate ?? null),
      eventDay,
      goingAhead: eventStatus === null || !notGoingAhead(eventStatus),
      timeZone,
    }];
  }));
}

/**
 * Of these proposals, which a client accepted once and none of which is accepted
 * now, what the rule for confirming still asks for as the deposit: the largest
 * first payment of every version up to the one that is with the client. Sending
 * a smaller one, or asking for changes, does not make the deposit smaller.
 * "unread" where this release cannot read one of them. Not named where none of
 * them agrees payments with a deposit first, or nobody ever accepted one.
 */
export async function reopenedDeposits(db: Reader, proposalIds: readonly string[]): Promise<ReadonlyMap<string, number | "unread">> {
  const once = [...(await acceptancesOf(db, proposalIds)).keys()];
  if (once.length === 0) return new Map();
  const rows = await db.select({ id: proposals.id, payload: proposalVersions.payload }).from(proposals)
    .innerJoin(proposalVersions, and(eq(proposalVersions.proposalId, proposals.id), lte(proposalVersions.version, proposals.sentVersion)))
    .where(and(inArray(proposals.id, once), sql`${proposalVersions.payload} -> 'schedule' IS NOT NULL`));
  const found = new Map<string, number | "unread">();
  for (const { id, payload } of rows) {
    const { data } = ProposalVersionPayloadSchema.safeParse(payload);
    const before = found.get(id);
    if (before === "unread") continue;
    if (data?.schedule === undefined) found.set(id, "unread");
    else if (firstIsDeposit(data.schedule, namedDay(data.facts?.eventDate ?? null))) found.set(id, Math.max(before ?? 0, data.schedule.parts[0]?.amountMinor ?? 0));
  }
  return found;
}

/** Where they stand with so much held. `now` decides the venue's own day, which goes with the answer: a page says them by that day. */
export function standingAt({ version, schedule, agreedForDay, eventDay, goingAhead, recordedOn, recordedByVenue, timeZone }: Agreed, heldMinor: number, now: number): ScheduleStanding {
  const today = rotaLocalDate(now, timeZone);
  return {
    version,
    today,
    ...standingOf(schedule, { heldMinor, recordedOn, eventDay, today, goingAhead }),
    agreedForDay, eventDay, goingAhead, recordedByVenue, depositFirst: firstIsDeposit(schedule, agreedForDay),
  };
}

/** One proposal's agreed payments as its pages read them. No key at all where there are none to speak of. */
export async function scheduleOnPages(
  db: Reader,
  proposal: Pick<typeof proposals.$inferSelect, "id" | "status">,
  records?: readonly Recorded[],
): Promise<{ readonly schedule?: ScheduleStanding }> {
  if (proposal.status !== "accepted") return {};
  const agreed = (await agreedOn(db, [proposal.id])).get(proposal.id);
  if (agreed === undefined || agreed === "unread") return {};
  const { heldMinor } = heldOnProposal(await proposalDepositViews(db, proposal.id), records ?? await recordedPayments(db, [proposal.id]));
  return { schedule: standingAt(agreed, heldMinor, Date.now()) };
}
