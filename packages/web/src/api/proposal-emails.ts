import {
  ProposalEmailHeldBackSchema,
  ProposalEmailRefusedSchema,
  ProposalEmailsSchema,
  SentProposalEmailSchema,
  type ProposalEmailHeldBack,
  type ProposalEmailRefused,
  type ProposalEmails,
  type SendProposalEmailInput,
  type SentProposalEmail,
} from "@omnitwin/types";
import { ApiError, api } from "./client.js";

// ---------------------------------------------------------------------------
// A proposal sent to its client by email, and what became of each time it was
// (@omnitwin/types proposal-email.ts). Read by the venue's commercial team only.
// ---------------------------------------------------------------------------

export async function getProposalEmails(id: string, signal?: AbortSignal): Promise<ProposalEmails> {
  return api.get(`/proposals/${id}/emails`, ProposalEmailsSchema, signal);
}

/** How long a press's answer is waited for: past the time the API waits for the email service itself. */
const GIVE_UP_MS = 30_000;

/**
 * One press. The same press again, after an answer that never came or an email
 * that did not go, keeps its `clientKey` and is one letter. The key is in the
 * body and nowhere else, not in an Idempotency-Key header either: the letter's
 * link can be worked out from it, and a header is kept where a body is not.
 */
export async function sendProposalEmail(id: string, press: SendProposalEmailInput): Promise<SentProposalEmail> {
  return api.post(`/proposals/${id}/emails`, press, undefined, SentProposalEmailSchema, { signal: AbortSignal.timeout(GIVE_UP_MS) });
}

/** Why a press sent nothing, where the API says more than its words: something its page showed no longer holds (409), or it
 *  cannot be sent from here (422). Told apart by `code`; null for every other failure. */
export function proposalNotSent(error: unknown): ProposalEmailHeldBack | ProposalEmailRefused | null {
  if (!(error instanceof ApiError) || (error.status !== 409 && error.status !== 422)) return null;
  const said = (error.status === 409 ? ProposalEmailHeldBackSchema : ProposalEmailRefusedSchema).safeParse(error.body);
  return said.success ? said.data : null;
}

/** What the API says of a proposal that is not there. To a route it does not have it answers 404 as well, in other words. */
const PROPOSAL_GONE = "Proposal not found";

export function proposalGone(error: unknown): boolean {
  return error instanceof ApiError && error.status === 404 && error.message === PROPOSAL_GONE;
}

/** Whether the API is another release than this page's: it has no such route, or answers what this page cannot read. */
export function otherRelease(error: unknown): boolean {
  if (!(error instanceof ApiError)) return true;
  return error.code === "RESPONSE_VALIDATION_ERROR" || (error.status === 404 && !proposalGone(error));
}
