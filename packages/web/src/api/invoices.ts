import { ProposalInvoicesSchema, type ProposalInvoices } from "@omnitwin/types";
import { api } from "./client.js";

// ---------------------------------------------------------------------------
// The invoice for one of an accepted proposal's payments, worked out and not
// issued (T-NNN). It has a client's address and the venue's bank details, so it
// is asked for each time it is opened, and kept nowhere on this device.
// ---------------------------------------------------------------------------

/** How long an answer is waited for before the browser lets go of it. */
const GIVE_UP_MS = 30_000;

/** `dueOn`: the day it is to be paid by, where somebody has said one. */
export function getInvoice(proposalId: string, { part, dueOn }: { readonly part: number; readonly dueOn: string | null }): Promise<ProposalInvoices> {
  const asked = new URLSearchParams({ part: String(part), ...(dueOn === null ? {} : { dueOn }) });
  return api.get(`/proposals/${encodeURIComponent(proposalId)}/invoices?${asked.toString()}`, ProposalInvoicesSchema, AbortSignal.timeout(GIVE_UP_MS));
}
