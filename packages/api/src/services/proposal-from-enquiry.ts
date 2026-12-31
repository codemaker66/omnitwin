import type { FastifyBaseLogger } from "fastify";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import {
  CLOSED_OPPORTUNITY_STAGES,
  HOLDABLE_ENQUIRY_STATES,
  isBookingEnquiry,
  type ProposalStatus,
} from "@omnitwin/types";
import { enquiries, opportunities, proposals } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { lockConflictOf, RETRY_ANSWER } from "../utils/sql-state.js";
import { clipped } from "./client-answer-notice.js";
import { dealFromEnquiry, type DealRow, type EnquiryRow, type JoiningEvent } from "./deal-from-enquiry.js";
import { moveDealToDrafting } from "./deal-stage-from-proposal.js";
import { EVENT_HAS_OPEN_DEAL, lockDealEnquiry, openDealAnswer, openDealRefusedFor } from "./event-links.js";
import type { PeopleTx } from "./people-records.js";
import { draftProposal } from "./proposal-draft.js";
import { resolveProposalLinks } from "./proposal-links.js";
import type { ProposalRecord } from "./proposal-send.js";

// ---------------------------------------------------------------------------
// "Write the proposal" on an enquiry (POST /crm/from-enquiry/:id/proposal):
// one press from the enquiry to the proposal that answers it.
//
// All of it is one transaction. First the enquiry's deal, by the press that
// "Create opportunity" is (services/deal-from-enquiry.ts) and under its lock,
// so both buttons, pressed by anyone at any moment, end on one deal. Then the
// deal's newest proposal that is still in hand, or a new draft with the deal's
// links and event, as the pipeline's "Draft a proposal" makes one. A second
// press, a colleague's in the same moment and one after an answer that never
// came all wait for the first and land on what it made.
//
// The enquiry is judged under its row's lock, after the deal is found and
// before a draft is made, so a withdrawal or an erasure that came first is
// seen, whatever the page showed. A refusal is thrown, and takes back the deal
// made on the way: whoever is told no leaves nothing behind.
//
// Locks, in the house's order: the press's own, the person (both in
// dealFromEnquiry), the enquiry, the deal, then the event as the draft takes
// it. The draft is a new row, which nobody can be waiting for.
// ---------------------------------------------------------------------------

/** What proposals.title holds (varchar(200)). */
const PROPOSAL_TITLE_MAX = 200;
/** What the pipeline puts after the deal's name. */
const TITLE_END = " proposal";

/** A proposal its team is still working on with the client: the one a press lands on. */
export const PROPOSALS_IN_HAND: readonly ProposalStatus[] = ["draft", "sent", "changes_requested", "accepted"];

/** The enquiry is not there: never was, or was erased with its person. */
export const ENQUIRY_GONE = {
  error: "This enquiry is no longer here, so no proposal was started.",
  code: "ENQUIRY_NOT_FOUND",
} as const;

/** Why no proposal is started from an enquiry (422), as its team reads it. */
export const NO_PROPOSAL = {
  ENQUIRY_NOT_SENT: { error: "This enquiry has not been sent yet, so no proposal was started.", code: "ENQUIRY_NOT_SENT" },
  NOT_A_BOOKING_ENQUIRY: { error: "This request asks to book nothing, so no proposal was started.", code: "NOT_A_BOOKING_ENQUIRY" },
  rejected: { error: "This enquiry has been declined, so no proposal was started.", code: "ENQUIRY_CLOSED" },
  withdrawn: { error: "The client has withdrawn this enquiry, so no proposal was started.", code: "ENQUIRY_CLOSED" },
  archived: { error: "This enquiry is archived, so no proposal was started.", code: "ENQUIRY_CLOSED" },
} as const;

/** What a closed deal answers (409): a proposal sent on it would leave it lost, whatever the client said. */
export const DEAL_CLOSED = "DEAL_CLOSED";
const CLOSED_AS: Readonly<Record<string, string>> = { lost: "marked lost", archived: "archived" };

interface Refusal {
  readonly status: 404 | 409 | 422;
  readonly body: { readonly error: string; readonly code: string; readonly dealId?: string };
}

export type WrittenProposal =
  | { readonly kind: "here"; readonly proposal: ProposalRecord; readonly opportunity: DealRow; readonly created: boolean }
  | ({ readonly kind: "refused" } & Refusal);

/** Thrown inside the transaction, so a deal made on the way to a refusal is not kept. */
class NoProposal extends Error {
  constructor(readonly refusal: Refusal) {
    super("No proposal is started from this enquiry");
    this.name = "NoProposal";
  }
}

/** Why the enquiry, as it stands under its lock, takes no new proposal; null when it does. */
function refusedFor(enquiry: { readonly state: string; readonly eventType: string | null }): Refusal | null {
  if (enquiry.state === "draft") return { status: 422, body: NO_PROPOSAL.ENQUIRY_NOT_SENT };
  if (!isBookingEnquiry(enquiry.eventType)) return { status: 422, body: NO_PROPOSAL.NOT_A_BOOKING_ENQUIRY };
  if (HOLDABLE_ENQUIRY_STATES.includes(enquiry.state)) return null;
  const closed = enquiry.state === "rejected" || enquiry.state === "withdrawn" ? enquiry.state : "archived";
  return { status: 422, body: NO_PROPOSAL[closed] };
}

function refusedForDeal(deal: DealRow): Refusal | null {
  if (!(CLOSED_OPPORTUNITY_STAGES as readonly string[]).includes(deal.stage)) return null;
  return { status: 409, body: {
    error: `The deal for this enquiry is ${CLOSED_AS[deal.stage] ?? "closed"}, so no proposal was started. To quote for them again, open a new deal in the pipeline.`,
    code: DEAL_CLOSED, dealId: deal.id,
  } };
}

async function press(tx: PeopleTx, enquiry: EnquiryRow, byUserId: string, joining: JoiningEvent): Promise<WrittenProposal> {
  const found = await dealFromEnquiry(tx, enquiry, byUserId, joining);
  if (found.kind === "refused") throw new NoProposal({ status: 422, body: NO_PROPOSAL[found.refusal.code] });

  // The enquiry, then its deal, each held until the end: whatever changed
  // either before now is read here, and nothing changes them after.
  const held = await lockDealEnquiry(tx, enquiry.id, enquiry.venueId);
  if (held === undefined) throw new NoProposal({ status: 404, body: ENQUIRY_GONE });
  const [deal] = await tx.select().from(opportunities)
    .where(and(eq(opportunities.id, found.opportunity.id), eq(opportunities.venueId, enquiry.venueId), isNull(opportunities.deletedAt)))
    .limit(1)
    .for("no key update");
  if (deal === undefined) throw new NoProposal({ status: 409, body: RETRY_ANSWER });

  // One made in the pipeline in the same moment held the enquiry, and is read here.
  const [inHand] = await tx.select().from(proposals)
    .where(and(
      eq(proposals.opportunityId, deal.id),
      eq(proposals.venueId, enquiry.venueId),
      isNull(proposals.deletedAt),
      inArray(proposals.status, [...PROPOSALS_IN_HAND]),
    ))
    .orderBy(desc(proposals.createdAt), desc(proposals.id))
    .limit(1);
  if (inHand !== undefined) return { kind: "here", proposal: inHand, opportunity: deal, created: false };

  const refusal = refusedFor(held) ?? refusedForDeal(deal);
  if (refusal !== null) throw new NoProposal(refusal);

  const linked = await resolveProposalLinks(tx, enquiry.venueId, { opportunityId: deal.id });
  if (!linked.ok) throw new Error(`The deal just held gave a proposal no links: ${linked.code}`);
  const proposal = await draftProposal(tx, {
    venueId: enquiry.venueId,
    links: linked.links,
    title: `${clipped(deal.title, PROPOSAL_TITLE_MAX - TITLE_END.length)}${TITLE_END}`,
    createdBy: byUserId,
  });
  return { kind: "here", proposal, opportunity: await moveDealToDrafting(tx, deal, byUserId), created: true };
}

/** The proposal that answers this enquiry, already in hand or drafted now, with its deal; or why there is none. */
export async function proposalFromEnquiry(db: Database, log: FastifyBaseLogger, enquiry: EnquiryRow, byUserId: string): Promise<WrittenProposal> {
  const joining: JoiningEvent = { eventId: null };
  try {
    return await db.transaction((tx) => press(tx, enquiry, byUserId, joining));
  } catch (error) {
    if (error instanceof NoProposal) return { kind: "refused", ...error.refusal };
    // The enquiry's event already has an open deal: refused by the check, or,
    // when another writer put one there at the same moment, by the index.
    const openDeal = await openDealRefusedFor(db, error, joining.eventId);
    if (openDeal !== undefined) {
      return { kind: "refused", status: 409, body: openDeal === null ? RETRY_ANSWER : openDealAnswer(EVENT_HAS_OPEN_DEAL, openDeal) };
    }
    const pgCode = lockConflictOf(error);
    if (pgCode !== null) {
      log.warn({ event: "crm.write_proposal.retry", pgCode }, "write the proposal met a lock conflict");
      return { kind: "refused", status: 409, body: RETRY_ANSWER };
    }
    // Erased while this press was filing its person: nothing it wrote is
    // kept, and the enquiry it was asked for is not there any more.
    const [still] = await db.select({ id: enquiries.id }).from(enquiries).where(eq(enquiries.id, enquiry.id)).limit(1);
    if (still === undefined) return { kind: "refused", status: 404, body: ENQUIRY_GONE };
    throw error;
  }
}
