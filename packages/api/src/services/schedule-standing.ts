import { and, asc, eq, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import { unionAll } from "drizzle-orm/pg-core";
import {
  ProposalVersionPayloadSchema,
  firstIsDeposit,
  paymentTotals,
  rotaLocalDate,
  standingOf,
  type DepositRequestView,
  type ProposalVersionPayload,
  type Schedule,
  type ScheduleStanding,
} from "@omnitwin/types";
import { enquiries, events, opportunities, proposalShareTokens, proposalStatusHistory, proposalVersions, proposals, venues } from "../db/schema.js";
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
// page. Only the rule for confirming still goes by them: by those of the
// version last accepted (lastAccepted), so that it answers as it did while the
// proposal stood accepted, whatever has been saved or sent since.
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
  /** Of that, what only the payments by card say. */
  readonly byCardMinor: number;
}

/** What came by card for a request, less what has gone back of it since, there or from the venue itself. */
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

/** A version that was accepted, with the days it is read by. */
export interface Accepted {
  readonly version: number;
  readonly payload: ProposalVersionPayload;
  /** The day the acceptance went on record, on the venue's calendar. The day it was given on, where the venue wrote that
   *  down (Acceptance.on), says when the client said yes, and moves no payment: the client's page has the same day under the total. */
  readonly recordedOn: string;
  readonly recordedByVenue: boolean;
  readonly eventDay: string | null;
  readonly goingAhead: boolean;
  readonly timeZone: string;
}

/** What one agrees. */
export interface Agreed extends Omit<Accepted, "payload"> {
  readonly schedule: Schedule;
  readonly agreedForDay: string | null;
}

/** A link made for one of these sends what was saved last. One made for any other shows what was answered (POST /:id/share-token). */
const SENT_BY_A_LINK: ReadonlySet<string> = new Set(["draft", "sent", "changes_requested"]);

/**
 * Of these proposals, none of which is accepted now, the version last accepted,
 * for those that ever were. While nothing has been sent since, it is still the
 * proposal's sent_version. After that nothing keeps its number, so what was
 * saved, sent and answered is followed in its order: an acceptance is of the
 * version that was with the client, which is not always the newest one saved by
 * then. Whatever saves, sends or accepts one takes the time of its row once it holds
 * the proposal (WHILE_IT_IS_HELD in routes/proposals.ts), so the order is the true one.
 */
export async function lastAccepted(db: Reader, proposalIds: readonly string[]): Promise<ReadonlyMap<string, number>> {
  const once = [...(await acceptancesOf(db, proposalIds)).keys()];
  if (once.length === 0) return new Map();
  const standing = await db.select({ id: proposals.id, sentVersion: proposals.sentVersion }).from(proposals).where(inArray(proposals.id, once));
  const steps = await stepsOf(db, once);
  return new Map(standing.flatMap(({ id, sentVersion }) => {
    const { accepted, sentSince } = follow(steps.filter((one) => one.id === id));
    const version = sentSince ? accepted.at(-1) ?? null : sentVersion;
    return version === null ? [] : [[id, version] as const];
  }));
}

/** The other versions of an accepted proposal that were accepted before the one that stands, each once, in their order. */
export async function acceptedBefore(db: Reader, { id, sentVersion }: Pick<typeof proposals.$inferSelect, "id" | "sentVersion">): Promise<readonly number[]> {
  const { accepted } = follow(await stepsOf(db, [id]));
  return [...new Set(accepted.slice(0, -1).filter((version) => version !== null))].filter((version) => version !== sentVersion);
}

/** What was saved, sent and answered of these proposals, in its order. */
function stepsOf(db: Reader, once: readonly string[]) {
  const [notSaved, noMove] = [sql<number | null>`null::integer`, sql<string | null>`null::varchar`];
  return unionAll(
    db.select({ id: proposalVersions.proposalId, at: proposalVersions.createdAt, saved: sql<number | null>`${proposalVersions.version}`, to: noMove })
      .from(proposalVersions).where(inArray(proposalVersions.proposalId, [...once])),
    db.select({ id: proposalStatusHistory.proposalId, at: proposalStatusHistory.createdAt, saved: notSaved, to: sql<string | null>`${proposalStatusHistory.toStatus}` })
      .from(proposalStatusHistory).where(inArray(proposalStatusHistory.proposalId, [...once])),
    db.select({ id: proposalShareTokens.proposalId, at: proposalShareTokens.createdAt, saved: notSaved, to: noMove })
      .from(proposalShareTokens).where(inArray(proposalShareTokens.proposalId, [...once])),
  ).orderBy(asc(proposalVersions.createdAt));
}

/** Of one proposal, the version of each yes in its order, and whether anything was sent since the last. */
function follow(steps: Awaited<ReturnType<typeof stepsOf>>): { readonly accepted: readonly (number | null)[]; readonly sentSince: boolean } {
  const accepted: (number | null)[] = [];
  let status = "draft";
  let sentSince = false;
  let saved: number | null = null;
  let sent: number | null = null;
  for (const step of steps) {
    if (step.saved !== null) {
      saved = step.saved;
      continue;
    }
    if (step.to === "sent" || (step.to === null && SENT_BY_A_LINK.has(status))) {
      sent = saved;
      sentSince = true;
    } else if (step.to === "accepted") {
      accepted.push(sent);
      sentSince = false;
    }
    status = step.to ?? status;
  }
  return { accepted, sentSince };
}

/** Versions of proposals, each with the event and its day that the client's page goes by (clientFacts in proposal-taken.ts). */
function versionRows(db: Reader, which: SQL | undefined) {
  return db.select({
    id: proposals.id,
    version: proposalVersions.version,
    payload: proposalVersions.payload,
    timeZone: venues.timezone,
    eventDay: sql<string | null>`COALESCE(${opportunities.preferredDate}, ${enquiries.preferredDate})::text`,
    eventStatus: events.status,
  }).from(proposals)
    .innerJoin(proposalVersions, eq(proposalVersions.proposalId, proposals.id))
    .innerJoin(venues, eq(venues.id, proposals.venueId))
    .leftJoin(opportunities, and(eq(opportunities.id, proposals.opportunityId), eq(opportunities.venueId, proposals.venueId), isNull(opportunities.deletedAt)))
    .leftJoin(enquiries, and(
      eq(enquiries.id, sql`COALESCE(${proposals.enquiryId}, ${opportunities.sourceEnquiryId})`), eq(enquiries.venueId, proposals.venueId),
    ))
    .leftJoin(events, and(
      eq(events.id, sql`COALESCE(${proposals.eventId}, ${opportunities.eventId}, ${enquiries.eventId})`),
      eq(events.venueId, proposals.venueId), isNull(events.deletedAt),
    ))
    .where(which);
}

/** One as it was accepted; "unread" where this release cannot read it. */
function asAccepted({ version, payload, timeZone, eventDay, eventStatus }: Awaited<ReturnType<typeof versionRows>>[number], yes: Acceptance | undefined): Accepted | "unread" {
  const read = ProposalVersionPayloadSchema.safeParse(payload);
  if (!read.success || yes === undefined) return "unread";
  return {
    version,
    payload: read.data,
    recordedOn: rotaLocalDate(yes.at.getTime(), timeZone),
    recordedByVenue: yes.on !== null,
    eventDay,
    goingAhead: eventStatus === null || !notGoingAhead(eventStatus),
    timeZone,
  };
}

/** The accepted version of one proposal, whether or not it agrees payments; null where none is there. Only to be asked of one that reads as accepted. */
export async function acceptedAsItStands(db: Reader, proposalId: string): Promise<Accepted | "unread" | null> {
  const [row] = await versionRows(db, and(eq(proposals.id, proposalId), eq(proposalVersions.version, proposals.sentVersion)));
  return row === undefined ? null : asAccepted(row, (await acceptancesOf(db, [proposalId])).get(proposalId));
}

/**
 * The ones whose accepted version agrees payments: of `accepted`, which stand
 * there or were filed from there, and of `reopened`, each by the version that
 * was last accepted. "unread" where it has some that this release cannot read:
 * whoever asks must not take that for none. The event and its day are the ones
 * the client's page goes by (clientFacts in proposal-taken.ts).
 */
export async function agreedOn(db: Reader, accepted: readonly string[], reopened: ReadonlyMap<string, number> = new Map()): Promise<ReadonlyMap<string, Agreed | "unread">> {
  if (accepted.length + reopened.size === 0) return new Map();
  const rows = await versionRows(db, and(
    or(
      and(inArray(proposals.id, [...accepted]), eq(proposalVersions.version, proposals.sentVersion)),
      ...[...reopened].map(([id, version]) => and(eq(proposals.id, id), eq(proposalVersions.version, version))),
    ),
    sql`${proposalVersions.payload} -> 'schedule' IS NOT NULL`,
  ));
  const acceptances = await acceptancesOf(db, rows.map(({ id }) => id));
  return new Map(rows.map((row): readonly [string, Agreed | "unread"] => {
    const stands = asAccepted(row, acceptances.get(row.id));
    if (stands === "unread" || stands.payload.schedule === undefined) return [row.id, "unread"];
    const { payload: { schedule, facts }, ...rest } = stands;
    return [row.id, { ...rest, schedule, agreedForDay: namedDay(facts?.eventDate ?? null) }];
  }));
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
