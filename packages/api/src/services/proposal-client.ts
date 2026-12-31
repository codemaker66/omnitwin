import { and, eq, isNull, sql } from "drizzle-orm";
import { contacts, enquiries, opportunities, proposalStatusHistory, proposals } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { outerColumn } from "../utils/outer-column.js";
import { isPhoneNumberAlone } from "./enquiry-contact.js";
import type { BindConn } from "./event-binding.js";
import { lockEnquiriesOfEdit } from "./event-links.js";
import { isNumberForAName } from "./people-erasure-text.js";

// ---------------------------------------------------------------------------
// The client a proposal is addressed to (Plan 19 L5): the deal's primary
// contact when they have an email, else the person who made the enquiry (the
// proposal's own, or its deal's). Read only at the proposal's own venue, so
// another venue's people are never named. A name and email are taken as a
// pair from one record, never one from each.
//
// A share link is minted for the proposal, not for a person; the person the
// venue addressed the proposal to is the identity a link speaks for. The
// contract names them and their email, and a signature records that email.
// Someone filed under the number they rang from has no name here, whether or
// not an email has been added for them since: a contract names the email.
//
// The Proposals desk's rows are given their client by the same rule
// (clientOf), over the records they are read with.
// ---------------------------------------------------------------------------

export interface ProposalClient {
  /** The record they were read from, the contact's or the enquiry's; null where there is neither. */
  readonly recordId: string | null;
  readonly name: string | null;
  readonly email: string | null;
}

/** A contact, or an enquiry, as far as it says who the client is. */
export interface ClientRecord {
  readonly id: string;
  readonly name: string;
  readonly email: string | null;
  readonly phone: string | null;
}

/** The name somebody gave. One filed under the number they rang from gave
 *  none, also once their record holds another number. */
export function nameGiven(name: string, phone: string | null): string | null {
  return isPhoneNumberAlone(name, phone) || isNumberForAName(name.trim()) ? null : name;
}

function emailOf(record: ClientRecord | undefined): string | null {
  const email = record?.email?.trim() ?? "";
  return email === "" ? null : email;
}

/** Who the client is, of the deal's contact and the enquiry: the first of them with an email, else the first there is. */
export function clientOf(contact: ClientRecord | undefined, enquiry: ClientRecord | undefined): ProposalClient {
  const from = [contact, enquiry].find((record) => emailOf(record) !== null) ?? contact ?? enquiry;
  return from === undefined ? { recordId: null, name: null, email: null } : { recordId: from.id, name: nameGiven(from.name, from.phone), email: emailOf(from) };
}

/** Whether the client's link still opens, as presentedStatus (routes/proposals.ts) decides it. */
export const linkStillOpens = sql<boolean>`(${outerColumn(proposals.status)} IN ('sent', 'changes_requested', 'accepted', 'declined', 'expired')
  OR (${outerColumn(proposals.status)} = 'archived' AND COALESCE((
    SELECT ${proposalStatusHistory.fromStatus} FROM ${proposalStatusHistory}
    WHERE ${proposalStatusHistory.proposalId} = ${outerColumn(proposals.id)} AND ${proposalStatusHistory.toStatus} = 'archived'
    ORDER BY ${proposalStatusHistory.createdAt} DESC LIMIT 1) = 'accepted', false)))`;

export async function proposalClient(
  db: Pick<Database, "select">,
  proposal: Pick<typeof proposals.$inferSelect, "venueId" | "opportunityId" | "enquiryId">,
): Promise<ProposalClient> {
  let contact: ClientRecord | undefined;
  let sourceEnquiryId: string | null = null;
  if (proposal.opportunityId !== null) {
    const [deal] = await db.select({ contactId: opportunities.primaryContactId, sourceEnquiryId: opportunities.sourceEnquiryId })
      .from(opportunities)
      .where(and(eq(opportunities.id, proposal.opportunityId), eq(opportunities.venueId, proposal.venueId), isNull(opportunities.deletedAt)))
      .limit(1);
    sourceEnquiryId = deal?.sourceEnquiryId ?? null;
    if (deal?.contactId !== undefined && deal.contactId !== null) {
      [contact] = await db.select({ id: contacts.id, name: contacts.name, email: contacts.email, phone: contacts.phone }).from(contacts)
        .where(and(eq(contacts.id, deal.contactId), eq(contacts.venueId, proposal.venueId), isNull(contacts.deletedAt)))
        .limit(1);
    }
  }
  const enquiryId = emailOf(contact) === null ? proposal.enquiryId ?? sourceEnquiryId : null;
  const [enquiry] = enquiryId === null ? [] : await db.select({ id: enquiries.id, name: enquiries.name, email: enquiries.email, phone: enquiries.guestPhone }).from(enquiries)
    .where(and(eq(enquiries.id, enquiryId), eq(enquiries.venueId, proposal.venueId)))
    .limit(1);
  return clientOf(contact, enquiry);
}

// ---------------------------------------------------------------------------
// The client, held (T-1115): read so that who they are cannot change until the
// transaction ends. Everything that decides it is locked, in the one order the
// writers keep (docs/engineering/the-spine.md): the deal's contact before the
// proposal, then the enquiry, then the deal. Which rows those are is read
// before each is locked and again under the deal's lock: where that has
// changed meanwhile the client is read, but not held.
// ---------------------------------------------------------------------------

/** The proposal's deal's contact, held; to be called before the proposal is. Null where there is none. */
export async function holdProposalContact(tx: BindConn, proposalId: string): Promise<string | null> {
  const [contact] = await tx.select({ id: contacts.id }).from(contacts)
    .innerJoin(opportunities, eq(opportunities.primaryContactId, contacts.id))
    .innerJoin(proposals, eq(proposals.opportunityId, opportunities.id))
    .where(eq(proposals.id, proposalId))
    .for("share", { of: contacts });
  return contact?.id ?? null;
}

/** The client of a proposal the caller holds, with the contact held before it; not `held` where the deal has taken another contact or enquiry since. */
export async function heldProposalClient(
  tx: BindConn,
  proposal: Pick<typeof proposals.$inferSelect, "venueId" | "opportunityId" | "enquiryId">,
  contactId: string | null,
): Promise<ProposalClient & { readonly held: boolean }> {
  const { opportunityId } = proposal;
  const deal = () => tx.select({ contactId: opportunities.primaryContactId, enquiryId: opportunities.sourceEnquiryId })
    .from(opportunities).where(eq(opportunities.id, opportunityId ?? "")).limit(1);
  const [before] = opportunityId === null ? [] : await deal();
  await lockEnquiriesOfEdit(tx, [proposal.enquiryId ?? before?.enquiryId ?? null], proposal.venueId);
  const [now] = opportunityId === null ? [] : await deal().for("no key update");
  return { ...await proposalClient(tx, proposal), held: (now?.contactId ?? null) === contactId && now?.enquiryId === before?.enquiryId };
}
