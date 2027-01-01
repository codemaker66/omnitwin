import { BILL_TO_CHANGED, ClientBillToSchema, ProposalBillToSchema, type ClientBillTo, type ProposalBillTo, type SaveBillTo } from "@omnitwin/types";
import { ApiError, api } from "./client.js";

// ---------------------------------------------------------------------------
// Whom an accepted proposal's invoices are made out to (T-NNN): the office's
// two calls, and the client's on their link. A save says what it was begun
// from, so the same one sent again after a lost answer is counted once.
// ---------------------------------------------------------------------------

const deskPath = (proposalId: string): string => `/proposals/${encodeURIComponent(proposalId)}/bill-to`;
const sharePath = (token: string): string => `/proposal-share/${encodeURIComponent(token)}/bill-to`;

/** How long an answer is waited for before the page looks for itself. */
const GIVE_UP_MS = 30_000;
const inTime = (): AbortSignal => AbortSignal.timeout(GIVE_UP_MS);

export function getBillTo(proposalId: string): Promise<ProposalBillTo> {
  return api.get(deskPath(proposalId), ProposalBillToSchema, inTime());
}

export function saveBillTo(proposalId: string, sent: SaveBillTo): Promise<ProposalBillTo> {
  return api.put(deskPath(proposalId), sent, ProposalBillToSchema, { signal: inTime() });
}

export function getShareBillTo(token: string): Promise<ClientBillTo> {
  return api.get(sharePath(token), ClientBillToSchema, inTime());
}

export function saveShareBillTo(token: string, sent: SaveBillTo): Promise<ClientBillTo> {
  return api.put(sharePath(token), sent, ClientBillToSchema, { signal: inTime() });
}

const refusalDetails = (error: unknown): unknown => (error instanceof ApiError && error.code === BILL_TO_CHANGED ? error.details : null);

/** The words as they stand, from the refusal of a save made over older ones. */
export function billToFromRefusal(error: unknown): ProposalBillTo | null {
  return ProposalBillToSchema.safeParse(refusalDetails(error)).data ?? null;
}

export function shareBillToFromRefusal(error: unknown): ClientBillTo | null {
  return ClientBillToSchema.safeParse(refusalDetails(error)).data ?? null;
}
