import { proposals } from "../db/schema.js";
import { ensureProposalEvent, holdProposalEnquiries } from "./proposal-event.js";
import type { ProposalLinks } from "./proposal-links.js";
import type { ProposalRecord, ProposalTransaction } from "./proposal-send.js";

export interface NewDraft {
  readonly venueId: string;
  /** The deal, its enquiry and that enquiry's layout, worked out and checked (services/proposal-links.ts). */
  readonly links: ProposalLinks;
  readonly title: string;
  readonly createdBy: string;
}

/**
 * A new draft proposal, with no version yet, and its event: its deal's, else
 * its enquiry's (services/proposal-event.ts). From a plan alone it has none
 * until it is sent. Its enquiry is held first, before the insert takes a key
 * share of the deal.
 */
export async function draftProposal(tx: ProposalTransaction, draft: NewDraft): Promise<ProposalRecord> {
  await holdProposalEnquiries(tx, [draft.links.enquiryId], draft.venueId);
  const [row] = await tx.insert(proposals).values({
    venueId: draft.venueId,
    ...draft.links,
    title: draft.title,
    status: "draft",
    currentVersion: 0,
    createdBy: draft.createdBy,
  }).returning();
  if (row === undefined) throw new Error("proposal insert returned no row");
  return { ...row, eventId: await ensureProposalEvent(tx, row, draft.createdBy) };
}
