import { and, eq, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { OPEN_OPPORTUNITY_STAGES, ProposalStatusSchema, SENT_PROPOSAL_STATUSES, proposalMustHaveEvent } from "@omnitwin/types";
import { z } from "zod";
import { bookings, enquiries, events, opportunities, payments, proposalDepositRequests, proposals } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { enquiryEventNaming, eventReached, makeEnquiryEvent, readEnquiryWaits } from "./enquiry-event.js";
import { createEventFor, readEnquiryReach, setEnquiryEvent, type BindConn } from "./event-binding.js";
import {
  enquiryFollowsDeal,
  isLiveEvent,
  lockDealEnquiry,
  lockEnquiriesOfEdit,
  mayBecomeEvent,
  statedOccasion,
  type DealEnquiry,
} from "./event-links.js";
import { eventsMadeFor } from "./events-made-for.js";
import { newestHandoffPack } from "./newest-handoff-pack.js";
import { followRecordsEnquiry } from "./people-erasure.js";
import type { PeopleTx } from "./people-records.js";
import { keepWhoseItWas } from "./records-given-on.js";

// ---------------------------------------------------------------------------
// A proposal's event (the spine, part two). A proposal takes its event as it
// is made for a deal or an enquiry (POST /proposals), when its deal, enquiry
// or plan is changed while it has none (PATCH /proposals/:id), and, when it
// still has none, as it is given to the client or marked as given
// (/transition, /share-token). A draft made from a plan alone has none until
// then. What is announced about a proposal is announced on that event
// (proposalEventContext), never on one found through its plan.
//
// ensureProposalEvent decides a stored proposal with no event as the join of
// old records decides it (spine_join_old_records, the spine's links
// migration), in the join's order:
//   - step 1, its enquiry, when that has no link and may become an event:
//     what the enquiry's own records reach (eventReached, this proposal among
//     them). One event: the enquiry joins it. Several, or a deal the join
//     settles first: the proposal waits with its enquiry;
//   - step 3, the proposal (its proposal loop). It waits for an open deal of
//     its that has no event yet, and for any undeleted deal with none that is
//     not its enquiry's own. A person decides when its deposit request in
//     force names a deleted event; when its deal is in one event and its
//     enquiry, not that deal's, in another; when its deposit request names
//     another event than its deal's (or, without one, its enquiry's); when it
//     must have an event (proposalMustHaveEvent) and its floor plan is linked
//     to another than that, or to several with nothing else to say which; and
//     when its undeleted deal's link names a deleted event. Otherwise it takes
//     its deal's live event, else its enquiry's, else the one its deposit
//     request names, else its plan's one event; and when it must have one and
//     reaches none, one is made: for its enquiry when that may become an event
//     and has no link (whatever the enquiry's state, as step 3 makes one),
//     otherwise the proposal's own, named by its title. A draft made from a
//     plan alone, and one that is over and reaches nothing, have none (where
//     the enquiry of one that is over is still open, the join makes the event
//     for the enquiry and the proposal follows it; that is left to the join).
// Where a person decides, or it waits, the proposal is left with no event, its
// own change is still made, and the nightly join lists it, or gives it its
// event once what it waits for is settled. It never chooses among several.
// Unlike the join, it does not skip a proposal, or an enquiry, already on the
// list of joins to check: it decides on today's data, as ensureEnquiryEvent
// does, and the join's step 0 then closes that question as joined.
//
// An edit of a proposal that has an event is the one thing the join never
// meets (it reads only proposals with none). When its deal or its enquiry
// changes, eventAfterEdit moves its event with it: to its deal's live event;
// else, with no undeleted deal, to its enquiry's, joined or made as above. A
// link is moved, never emptied (a database trigger holds that), so where they
// give none (the deal has none yet, the enquiry waits or reaches several, the
// links were taken away) it stays where it is; a deal with none is then listed
// by the join, for a person to say which event it is. An enquiry that reaches no
// event joins the one the proposal brings when that is nobody else's. Once an
// agreement or a deposit request in force stands on the proposal its event no
// longer moves, because both were given for that event: the edit is refused
// (ProposalEventFixed). The client name on an event made for the proposal
// follows the proposal's own enquiry (followRecordsEnquiry in
// services/people-erasure.ts), so no event keeps the name of a client whose
// enquiry the proposal has left.
//
// Locks: the proposal, then its enquiry FOR NO KEY UPDATE (before the
// proposal is written with it, since that write takes a key share of its
// deal; an edit that changes it takes both, the lower id first), then its
// deposit request as it is written. The deal is only read, after the
// enquiry's lock. An event is locked only by an edit that changes the
// enquiry, last: the proposal's own write takes its key share.
// ---------------------------------------------------------------------------

/** What a proposal's event is decided from, as it is stored. */
export interface ProposalForEvent {
  readonly id: string;
  readonly venueId: string;
  readonly status: string;
  readonly opportunityId: string | null;
  readonly enquiryId: string | null;
  readonly configurationId: string | null;
  readonly title: string;
  readonly eventId: string | null;
}

/** The refusal an edit meets when it would move the event of a proposal something was agreed on. */
export const PROPOSAL_EVENT_FIXED = {
  error: "This proposal has an agreement, a deposit request or a payment on record, so it stays with its event.",
  code: "PROPOSAL_EVENT_FIXED",
} as const;

/** Thrown inside an edit's transaction, so nothing it wrote on the way (an enquiry's link, a new event) is kept. */
export class ProposalEventFixed extends Error {
  constructor() {
    super("The proposal's event is fixed by an agreement, a deposit request or a payment");
    this.name = "ProposalEventFixed";
  }
}

const OPEN_STAGES: ReadonlySet<string> = new Set(OPEN_OPPORTUNITY_STAGES);
const SENT_STATUSES: ReadonlySet<string> = new Set(SENT_PROPOSAL_STATUSES);

/** True for a status that says the client has the proposal: from then on it must have an event. */
export function isSentProposalStatus(status: string): boolean {
  return SENT_STATUSES.has(status);
}

interface ProposalPapers {
  readonly hasAgreement: boolean;
  /** Its deposit request in force (one at most): the event it names, and that event when it is live. */
  readonly request: { readonly eventId: string | null; readonly live: string | null } | null;
  /** The live events its floor plan is linked to. */
  readonly plan: readonly string[];
}

const ProposalPapersRow = z.object({
  has_agreement: z.boolean(),
  has_request: z.boolean(),
  request_event: z.string().nullable(),
  request_live: z.string().nullable(),
  plan: z.array(z.string()),
});

/** What stands on the proposal and what its floor plan reaches, as the join's step 3 reads them, in one statement. */
async function readProposalPapers(conn: BindConn, proposalId: string): Promise<ProposalPapers> {
  const result = await conn.execute(sql`
    SELECT
      EXISTS (SELECT 1 FROM proposal_contract_versions a WHERE a.proposal_id = p.id) AS has_agreement,
      d.id IS NOT NULL AS has_request,
      d.event_id::text AS request_event,
      (SELECT e.id::text FROM events e WHERE e.id = d.event_id AND e.deleted_at IS NULL) AS request_live,
      ARRAY(SELECT DISTINCT e.id::text
        FROM event_configuration_links k JOIN events e ON e.id = k.event_id
        WHERE k.configuration_id = p.configuration_id AND e.venue_id = p.venue_id AND e.deleted_at IS NULL
        ORDER BY 1) AS plan
    FROM proposals p
    LEFT JOIN proposal_deposit_requests d ON d.proposal_id = p.id AND d.cancelled_at IS NULL
    WHERE p.id = ${proposalId}
  `);
  const row = ProposalPapersRow.parse(result.rows[0]);
  return {
    hasAgreement: row.has_agreement,
    request: row.has_request ? { eventId: row.request_event, live: row.request_live } : null,
    plan: row.plan,
  };
}

interface ProposalDeal {
  readonly eventId: string | null;
  readonly liveEventId: string | null;
  readonly deleted: boolean;
  readonly stage: string;
  readonly sourceEnquiryId: string | null;
  readonly eventType: string | null;
}

/** The proposal's deal, when it is of the proposal's venue (the join counts another venue's as none). */
async function readProposalDeal(conn: BindConn, dealId: string, venueId: string): Promise<ProposalDeal | undefined> {
  const [deal] = await conn.select({
    eventId: opportunities.eventId,
    liveEventId: events.id,
    deletedAt: opportunities.deletedAt,
    stage: opportunities.stage,
    sourceEnquiryId: opportunities.sourceEnquiryId,
    eventType: opportunities.eventType,
  })
    .from(opportunities)
    .leftJoin(events, and(eq(events.id, opportunities.eventId), eq(events.venueId, opportunities.venueId), isNull(events.deletedAt)))
    .where(and(eq(opportunities.id, dealId), eq(opportunities.venueId, venueId)))
    .limit(1);
  if (deal === undefined) return undefined;
  const { deletedAt, ...rest } = deal;
  return { ...rest, deleted: deletedAt !== null };
}

/** The proposal's enquiry, locked, then its deal, read under that lock (above). */
async function readLinks(
  conn: BindConn,
  proposal: Pick<ProposalForEvent, "venueId" | "enquiryId" | "opportunityId">,
): Promise<{ readonly enquiry: DealEnquiry | undefined; readonly deal: ProposalDeal | undefined }> {
  const enquiry = proposal.enquiryId === null ? undefined : await lockDealEnquiry(conn, proposal.enquiryId, proposal.venueId);
  const deal = proposal.opportunityId === null ? undefined : await readProposalDeal(conn, proposal.opportunityId, proposal.venueId);
  return { enquiry, deal };
}

/** A new event for the proposal's enquiry, which the two then share: its occasion the enquiry's, else the deal's. */
function eventForEnquiry(conn: BindConn, enquiry: DealEnquiry, deal: ProposalDeal | undefined, byUserId: string | null): Promise<string> {
  return makeEnquiryEvent(conn, { ...enquiry, eventType: statedOccasion(enquiry.eventType) ?? deal?.eventType ?? null }, byUserId);
}

/** The event a stored proposal with none belongs to, or null when it waits, a person decides or it need not have one (above). */
async function eventForProposal(conn: BindConn, proposal: ProposalForEvent, byUserId: string | null): Promise<string | null> {
  const { enquiry, deal } = await readLinks(conn, proposal);

  // Step 1, its enquiry.
  let enquiryEventId = enquiry?.eventId ?? null;
  if (enquiry !== undefined && enquiryEventId === null && mayBecomeEvent(enquiry)) {
    const reached = eventReached(await readEnquiryReach(conn, enquiry), await readEnquiryWaits(conn, enquiry));
    if (reached.kind === "several" || reached.kind === "waits") return null;
    if (reached.kind === "one") {
      await setEnquiryEvent(conn, enquiry.id, reached.eventId);
      enquiryEventId = reached.eventId;
    }
  }

  // Step 3, the proposal. First the deals it waits for.
  const crossed = deal !== undefined && enquiry !== undefined && deal.sourceEnquiryId !== enquiry.id;
  if (deal !== undefined && !deal.deleted && deal.eventId === null && (crossed || OPEN_STAGES.has(deal.stage))) return null;

  const papers = await readProposalPapers(conn, proposal.id);
  const asked = papers.request?.live ?? null;
  if (papers.request !== null && papers.request.eventId !== null && asked === null) return null;
  const fromDeal = deal?.liveEventId ?? null;
  const fromEnquiry = enquiry !== undefined && enquiryEventId !== null && await isLiveEvent(conn, enquiryEventId, enquiry.venueId)
    ? enquiryEventId : null;
  if (crossed && fromDeal !== null && fromEnquiry !== null && fromDeal !== fromEnquiry) return null;
  const base = fromDeal ?? fromEnquiry;
  if (base !== null && asked !== null && base !== asked) return null;

  const must = proposalMustHaveEvent({
    status: ProposalStatusSchema.parse(proposal.status),
    deleted: false,
    hasDeal: proposal.opportunityId !== null,
    hasEnquiry: proposal.enquiryId !== null,
    hasAgreement: papers.hasAgreement,
    hasDepositRequestInForce: papers.request !== null,
  });
  const joined = base ?? asked;
  const [planned] = papers.plan;
  let target: string | null = null;
  if (joined !== null) {
    if (must && papers.plan.some((eventId) => eventId !== joined)) return null;
    target = joined;
  } else if (must) {
    if (papers.plan.length > 1) return null;
    target = planned ?? null;
  } else if (proposal.status !== "draft" && papers.plan.length === 1) {
    target = planned ?? null;
  } else {
    return null;
  }
  // A deal and its proposals are in one event, and this one's undeleted deal names an event that has been deleted.
  if (deal !== undefined && !deal.deleted && deal.eventId !== null && deal.eventId !== target) return null;
  if (target !== null) return target;

  // Nothing reaches any event: one for its enquiry and itself, else its own.
  if (enquiry !== undefined && enquiryEventId === null && mayBecomeEvent(enquiry)) return eventForEnquiry(conn, enquiry, deal, byUserId);
  return createEventFor(conn, {
    venueId: proposal.venueId,
    title: proposal.title,
    eventType: statedOccasion(enquiry?.eventType ?? null) ?? deal?.eventType ?? null,
    startsAt: null,
    endsAt: null,
    createdBy: byUserId,
    clientName: enquiry === undefined ? null : enquiryEventNaming(enquiry).clientName,
    fixtureSource: enquiry?.fixtureSource ?? null,
    // Named by the proposal, so made for it: the rules that follow a copied name find the event by this.
    madeFor: { kind: "proposal", id: proposal.id },
  });
}

/**
 * Gives a proposal with no event the one it belongs to (above), with its
 * deposit request in force when that names none, and answers the event it is
 * then on, or null when it is left without one. Call inside the transaction
 * that wrote the proposal, with that write made and its row held; on a send,
 * after the send is recorded as its enquiry's first reply.
 */
export async function ensureProposalEvent(conn: BindConn, proposal: ProposalForEvent, byUserId: string | null): Promise<string | null> {
  if (proposal.eventId !== null) return proposal.eventId;
  const eventId = await eventForProposal(conn, proposal, byUserId);
  if (eventId === null) return null;
  await conn.update(proposals).set({ eventId }).where(eq(proposals.id, proposal.id));
  await conn.update(proposalDepositRequests).set({ eventId }).where(and(
    eq(proposalDepositRequests.proposalId, proposal.id),
    isNull(proposalDepositRequests.cancelledAt),
    isNull(proposalDepositRequests.eventId),
  ));
  return eventId;
}

/** Whether something was agreed on the proposal: an agreement, a deposit request in force, or money the venue took for it. */
async function hasPapers(conn: BindConn, proposalId: string): Promise<boolean> {
  const papers = await readProposalPapers(conn, proposalId);
  if (papers.hasAgreement || papers.request !== null) return true;
  const [payment] = await conn.select({ id: payments.id }).from(payments).where(eq(payments.proposalId, proposalId)).limit(1);
  return payment !== undefined;
}

/** Whether the event is only this proposal's: no enquiry, undeleted deal or other undeleted proposal is on it, and
 *  no undeleted booking sits in it. What names no enquiry may be anyone's, so it counts too (a booking, or a client
 *  staff gave the event), but in an event made for this proposal, where it is this proposal's occasion. */
async function isItsAlone(conn: BindConn, proposalId: string, venueId: string, eventId: string): Promise<boolean> {
  const [enquiry] = await conn.select({ id: enquiries.id }).from(enquiries).where(eq(enquiries.eventId, eventId)).limit(1);
  const [deal] = await conn.select({ id: opportunities.id }).from(opportunities)
    .where(and(eq(opportunities.eventId, eventId), isNull(opportunities.deletedAt))).limit(1);
  const [other] = await conn.select({ id: proposals.id }).from(proposals)
    .where(and(eq(proposals.eventId, eventId), isNull(proposals.deletedAt), ne(proposals.id, proposalId))).limit(1);
  const forIt = eventsMadeFor({ venueId: sql`${venueId}::uuid`, records: { proposal: (id) => sql`${id} = ${proposalId}::uuid` } });
  const madeForAnother = sql`${eventId}::uuid not in (select "made"."event_id" from (${forIt}) as "made")`;
  const [booking] = await conn.select({ id: bookings.id }).from(bookings)
    .where(and(eq(bookings.eventId, eventId), isNull(bookings.deletedAt), or(isNotNull(bookings.enquiryId), madeForAnother))).limit(1);
  const [client] = await conn.select({ id: events.id }).from(events)
    .where(and(eq(events.id, eventId), or(isNotNull(events.clientName), isNotNull(events.clientAccountId)), madeForAnother)).limit(1);
  return [enquiry, deal, other, booking, client].every((found) => found === undefined);
}

/** Where the edited links put a proposal that is on `current` (above): theirs, or where it is. */
async function eventOfEditedLinks(conn: BindConn, edited: ProposalForEvent, current: string, byUserId: string | null): Promise<string> {
  const { enquiry, deal } = await readLinks(conn, edited);
  if (deal !== undefined && deal.liveEventId !== null) return deal.liveEventId;
  if (deal !== undefined && !deal.deleted) return current;
  if (enquiry === undefined) return current;
  if (enquiry.eventId !== null) return await isLiveEvent(conn, enquiry.eventId, enquiry.venueId) ? enquiry.eventId : current;
  if (!mayBecomeEvent(enquiry)) return current;
  const reached = eventReached(await readEnquiryReach(conn, enquiry), await readEnquiryWaits(conn, enquiry));
  if (reached.kind === "one") return reached.eventId;
  if (reached.kind !== "none") return current;
  if (await isLiveEvent(conn, current, edited.venueId) && await isItsAlone(conn, edited.id, edited.venueId, current)) return current;
  return eventForEnquiry(conn, enquiry, deal, byUserId);
}

/**
 * The event a proposal that has one is on once an edit gives it another deal
 * or enquiry (above): write it with the edit. Its event when neither changes.
 * Throws ProposalEventFixed when it would move and something was agreed on the
 * proposal. Call with the proposal held, before the edit is written, with the
 * proposal as stored and as the edit will leave it.
 */
export async function eventAfterEdit(
  conn: BindConn,
  stored: ProposalForEvent & { readonly eventId: string },
  edited: ProposalForEvent,
  byUserId: string | null,
): Promise<string> {
  if (edited.opportunityId === stored.opportunityId && edited.enquiryId === stored.enquiryId) return stored.eventId;
  const moved = await eventOfEditedLinks(conn, edited, stored.eventId, byUserId);
  if (moved !== stored.eventId && await hasPapers(conn, stored.id)) throw new ProposalEventFixed();
  return moved;
}

/** The event of a proposal whose edited links are written: the one it belongs to when it has none; else its own, which
 *  its enquiry joins when that may become an event, has no link and reaches no other. */
async function eventOnceEdited(conn: BindConn, proposal: ProposalForEvent, byUserId: string | null): Promise<string | null> {
  if (proposal.eventId === null) return ensureProposalEvent(conn, proposal, byUserId);
  const enquiry = proposal.enquiryId === null ? undefined : await lockDealEnquiry(conn, proposal.enquiryId, proposal.venueId);
  if (enquiry !== undefined) await enquiryFollowsDeal(conn, enquiry, proposal.eventId);
  return proposal.eventId;
}

/**
 * Settles a proposal's event once an edit of its links is written
 * (eventOnceEdited), and the client name on the events made for it when the
 * edit took it from its enquiry, and keeps whose it was when the edit gave it
 * on (records-given-on.ts). Call with both enquiries held
 * (holdProposalEnquiries), with the links the proposal had and the proposal
 * as written. Answers the event it is on, or null.
 */
export async function settleEditedProposal(
  conn: PeopleTx,
  proposal: ProposalForEvent,
  had: { readonly enquiryId: string | null; readonly opportunityId: string | null },
  byUserId: string | null,
): Promise<string | null> {
  const eventId = await eventOnceEdited(conn, proposal, byUserId);
  const hadEnquiryId = had.enquiryId;
  if (hadEnquiryId !== null && hadEnquiryId !== proposal.enquiryId) {
    const held = await lockEnquiriesOfEdit(conn, [hadEnquiryId, proposal.enquiryId], proposal.venueId);
    const from = held.get(hadEnquiryId);
    const to = proposal.enquiryId === null ? null : held.get(proposal.enquiryId) ?? null;
    if (from !== undefined) {
      await followRecordsEnquiry(conn, { venueId: proposal.venueId, record: { kind: "proposal", id: proposal.id, eventId }, from, to });
    }
  }
  await keepWhoseItWas(conn, {
    venueId: proposal.venueId, kind: "proposal", id: proposal.id, actorUserId: byUserId,
    from: {
      enquiryId: hadEnquiryId === proposal.enquiryId ? null : hadEnquiryId,
      dealId: had.opportunityId === proposal.opportunityId ? null : had.opportunityId,
    },
  });
  return eventId;
}

/** Takes the enquiry a proposal is about to be written with, and the one an edit takes it from, before the write takes
 *  a key share of its deal (above). */
export async function holdProposalEnquiries(conn: BindConn, enquiryIds: readonly (string | null)[], venueId: string): Promise<void> {
  await lockEnquiriesOfEdit(conn, enquiryIds, venueId);
}

/** The event a proposal's changes are announced on. */
export interface ProposalEventContext {
  readonly eventId: string;
  readonly venueId: string;
  readonly handoffPackId: string | null;
}

/** The proposal's own live event and the pack that stands for it, read from its link as it now is. */
export async function proposalEventContext(db: Database, proposalId: string): Promise<ProposalEventContext | null> {
  const [event] = await db.select({ eventId: events.id, venueId: events.venueId })
    .from(proposals)
    .innerJoin(events, and(eq(events.id, proposals.eventId), eq(events.venueId, proposals.venueId), isNull(events.deletedAt)))
    .where(eq(proposals.id, proposalId))
    .limit(1);
  if (event === undefined) return null;
  // The pack that stands for the event, as the Event Day board shows it: a
  // change is recorded against it and the hallkeeper asked to acknowledge
  // it, never against a deleted layout's pack (T-695 review K1, I5).
  const pack = await newestHandoffPack(db, event);
  return { ...event, handoffPackId: pack?.id ?? null };
}
