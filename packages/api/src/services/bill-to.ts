import { and, eq, isNull, sql } from "drizzle-orm";
import {
  BILL_TO_CHANGED,
  BILL_TO_NOT_ACCEPTED,
  ClientBillToSchema,
  FORMER_COLLEAGUE,
  PROPOSAL_ARCHIVED,
  PROPOSAL_LINK_CLOSED,
  ProposalBillToSchema,
  tidyBillToAddress,
  tidyBillToLine,
  type ClientBillTo,
  type InvoiceBillTo,
  type ProposalBillTo,
  type SaveBillTo,
} from "@omnitwin/types";
import { clientAccounts, contacts, events, opportunities, proposalBillTo, proposalShareTokens, proposals, users } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { canReadClients } from "../utils/query.js";
import { userDisplayName } from "../utils/user-display-name.js";
import { readsAsAccepted } from "./deposits.js";
import { notGoingAhead } from "./event-invitations.js";
import { nameGiven } from "./proposal-client.js";
import { PROPOSAL_NOT_FOUND, agreementRefusal, type SignatureRefusal } from "./recorded-signatures.js";
import { ERASED_TEXT } from "./people-erasure-text.js";
import type { RequestActor } from "./requests.js";

// ---------------------------------------------------------------------------
// Whom an accepted proposal's invoices are made out to (T-NNN): the one reader
// and the one writer of "proposal_bill_to", for the office and for the client
// on their link. An erasure and the 24-month pass alone change it besides
// (bill-to-erasure.ts). What they took reads as "nobody has said", with the
// count of the saves going on; the office alone is told that something was
// there, and the day on which it went.
//
// A save holds the proposal, then its own row, and nothing else. An accept, a
// proposal opened again and an erasure hold the proposal too, so what a save
// was allowed by still stands as it is kept. Nothing waits for these words: no
// agreement, payment or confirmation reads them.
//
// The client is never told a colleague's name, nor what the People Book has.
// ---------------------------------------------------------------------------

type Reader = Pick<Database, "select">;
type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
type ProposalRow = typeof proposals.$inferSelect;
type Refusal = Pick<SignatureRefusal, "kind" | "body"> & { readonly status: 403 | 404 | 409 };

/** The link was closed, has run out, or never was. */
export const LINK_CLOSED: Refusal = { kind: "refused", status: 404, body: { error: "This link no longer opens the proposal.", code: PROPOSAL_LINK_CLOSED } };
export const NOT_ACCEPTED: Refusal = { kind: "refused", status: 409, body: { error: "This proposal is not accepted, so nobody is asked whom to invoice.", code: BILL_TO_NOT_ACCEPTED } };
const ARCHIVED: Refusal = { kind: "refused", status: 409, body: { error: "The venue has closed this proposal. Ask them if something has to change.", code: PROPOSAL_ARCHIVED } };

/** Neither page asks where the event was cancelled or lost. What is on record stays, and can be changed: a deposit that is kept is invoiced too. */
async function eventIsOff(db: Reader, proposal: ProposalRow): Promise<boolean> {
  if (proposal.eventId === null) return false;
  const [event] = await db.select({ status: events.status }).from(events)
    .where(and(eq(events.id, proposal.eventId), eq(events.venueId, proposal.venueId))).limit(1);
  return event !== undefined && notGoingAhead(event.status);
}

/** The name given with the yes, to start from: none where an erasure has taken it, or a part of it. */
function nameOfTheYes(acceptedName: string | null): string | null {
  const name = tidyBillToLine(acceptedName ?? "");
  return name === "" || name.split(/[^\p{L}\p{N}]+/u).includes(ERASED_TEXT) ? null : name;
}

/** What is on record, with who wrote it, for whichever side is then told its part. */
async function standing(db: Reader, proposal: ProposalRow): Promise<Omit<ProposalBillTo, "known">> {
  const accepted = await readsAsAccepted(db, proposal);
  const [found] = await db.select({ row: proposalBillTo, colleague: userDisplayName }).from(proposalBillTo)
    .leftJoin(users, eq(users.id, proposalBillTo.updatedBy))
    .where(eq(proposalBillTo.proposalId, proposal.id))
    .limit(1);
  const row = found?.row;
  return {
    name: row?.name ?? null,
    address: row?.address ?? null,
    reference: row?.reference ?? null,
    revision: row?.revision ?? 0,
    givenBy: row?.givenBy ?? null,
    updatedAt: row === undefined || row.clearedAt !== null ? null : row.updatedAt.toISOString(),
    updatedBy: row?.givenBy === "venue" ? found?.colleague ?? FORMER_COLLEAGUE : null,
    clearedAt: row?.clearedAt?.toISOString() ?? null,
    acceptedName: nameOfTheYes(proposal.acceptedName),
    asks: accepted && !await eventIsOff(db, proposal),
    mayChange: accepted,
  };
}

/** The same as an invoice has it. Null while nobody has said, and once it was taken out: then with the moment of that. */
export async function readBillTo(db: Reader, proposalId: string): Promise<{ readonly billTo: InvoiceBillTo | null; readonly clearedAt: Date | null }> {
  const [row] = await db.select({ name: proposalBillTo.name, address: proposalBillTo.address, reference: proposalBillTo.reference, clearedAt: proposalBillTo.clearedAt })
    .from(proposalBillTo).where(eq(proposalBillTo.proposalId, proposalId)).limit(1);
  if (row === undefined) return { billTo: null, clearedAt: null };
  const { name, address, reference, clearedAt } = row;
  return { billTo: name === null || address === null ? null : { name, address, reference }, clearedAt };
}

/**
 * The client's own address in the People Book, read and never written: the
 * organisation's that the deal is for, if it has one, else its main contact's.
 */
async function addressOnFile(db: Reader, proposal: ProposalRow): Promise<ProposalBillTo["known"]> {
  if (proposal.opportunityId === null) return null;
  const [deal] = await db.select({
    organisation: clientAccounts.name, organisationAddress: clientAccounts.address,
    person: contacts.name, phone: contacts.phone, personAddress: contacts.postalAddress,
  }).from(opportunities)
    .leftJoin(clientAccounts, and(eq(clientAccounts.id, opportunities.clientAccountId), eq(clientAccounts.venueId, opportunities.venueId),
      eq(clientAccounts.kind, "organisation"), isNull(clientAccounts.deletedAt)))
    .leftJoin(contacts, and(eq(contacts.id, opportunities.primaryContactId), eq(contacts.venueId, opportunities.venueId), isNull(contacts.deletedAt)))
    .where(and(eq(opportunities.id, proposal.opportunityId), eq(opportunities.venueId, proposal.venueId), isNull(opportunities.deletedAt)))
    .limit(1);
  const [ofOrganisation, ofPerson] = [tidyBillToAddress(deal?.organisationAddress ?? ""), tidyBillToAddress(deal?.personAddress ?? "")];
  if (ofOrganisation !== "") return { name: tidyBillToLine(deal?.organisation ?? "") || null, address: ofOrganisation };
  // Somebody filed under the number they rang from has no name to invoice.
  return ofPerson === "" ? null : { name: tidyBillToLine(nameGiven(deal?.person ?? "", deal?.phone ?? null) ?? "") || null, address: ofPerson };
}

/** As the office reads it. The People Book's address goes only to whoever may read it there. */
export async function officeBillTo(db: Reader, proposal: ProposalRow, actor: RequestActor): Promise<ProposalBillTo> {
  return ProposalBillToSchema.parse({ ...await standing(db, proposal), known: canReadClients(actor, proposal.venueId) ? await addressOnFile(db, proposal) : null });
}

/** As the client reads it: the schema leaves out who at the venue wrote it, and that something was there once. Of a proposal that the venue has archived they are asked nothing, and change nothing. */
export async function clientBillTo(db: Reader, proposal: ProposalRow): Promise<ClientBillTo> {
  const stands = await standing(db, proposal);
  return ClientBillToSchema.parse(proposal.status === "archived" ? { ...stands, asks: false, mayChange: false } : stands);
}

export type BillToSaved<View> =
  | Refusal
  | { readonly kind: "saved"; readonly view: View }
  | { readonly kind: "changed"; readonly body: { readonly error: string; readonly code: string; readonly details: View } };

/**
 * Saves all three words, begun from the revision the page showed. Words that
 * somebody changed since stand, and are said, unless they are these: a save
 * sent again after its answer was lost is answered as saved, and counted once.
 * They stay whose they were then.
 */
async function save<View>(
  tx: Transaction, proposal: ProposalRow, sent: SaveBillTo,
  by: { readonly givenBy: "client" | "venue"; readonly updatedBy: string | null }, view: () => Promise<View>,
): Promise<BillToSaved<View>> {
  if (!await readsAsAccepted(tx, proposal)) return NOT_ACCEPTED;
  const { revision, ...words } = sent;
  const [row] = await tx.select().from(proposalBillTo).where(eq(proposalBillTo.proposalId, proposal.id)).for("update");
  const same = row?.name === words.name && row.address === words.address && row.reference === words.reference;
  if (!same && (row?.revision ?? 0) !== revision) {
    return { kind: "changed", body: { error: "This was changed after the page read it. Nothing was saved.", code: BILL_TO_CHANGED, details: await view() } };
  }
  if (row === undefined) await tx.insert(proposalBillTo).values({ proposalId: proposal.id, venueId: proposal.venueId, ...words, ...by });
  else if (!same) await tx.update(proposalBillTo).set({ ...words, ...by, clearedAt: null, clearedFor: null, revision: revision + 1, updatedAt: sql`now()` }).where(eq(proposalBillTo.proposalId, proposal.id));
  return { kind: "saved", view: await view() };
}

/** The proposal, held until the save ends: of two first saves at once the second finds the first's row. */
async function hold(tx: Transaction, proposalId: string): Promise<ProposalRow | undefined> {
  const [proposal] = await tx.select().from(proposals).where(and(eq(proposals.id, proposalId), isNull(proposals.deletedAt))).for("update");
  return proposal;
}

export async function saveOfficeBillTo(db: Database, input: { readonly actor: RequestActor; readonly proposalId: string; readonly sent: SaveBillTo }): Promise<BillToSaved<ProposalBillTo> | SignatureRefusal> {
  const { actor, proposalId, sent } = input;
  return db.transaction(async (tx) => {
    const proposal = await hold(tx, proposalId);
    if (proposal === undefined) return PROPOSAL_NOT_FOUND;
    return agreementRefusal(actor, proposal) ?? save(tx, proposal, sent, { givenBy: "venue", updatedBy: actor.id }, () => officeBillTo(tx, proposal, actor));
  });
}

export async function saveClientBillTo(db: Database, input: { readonly shareTokenId: string; readonly proposalId: string; readonly sent: SaveBillTo }): Promise<BillToSaved<ClientBillTo>> {
  const { shareTokenId, proposalId, sent } = input;
  return db.transaction(async (tx) => {
    const proposal = await hold(tx, proposalId);
    // Asked again now that the proposal is held: an erasure closes the person's links in the transaction that takes their words.
    const [link] = await tx.select({ id: proposalShareTokens.id }).from(proposalShareTokens)
      .where(and(eq(proposalShareTokens.id, shareTokenId), isNull(proposalShareTokens.revokedAt))).limit(1);
    if (proposal === undefined || link === undefined) return LINK_CLOSED;
    if (proposal.status === "archived") return ARCHIVED;
    return save(tx, proposal, sent, { givenBy: "client", updatedBy: null }, () => clientBillTo(tx, proposal));
  });
}
