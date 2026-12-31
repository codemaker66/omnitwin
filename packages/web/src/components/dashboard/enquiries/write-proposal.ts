import { ApiError } from "../../../api/client.js";
import type { FromEnquiryProposal } from "../../../api/crm.js";
import { saveMayHaveLanded } from "../../../lib/may-have-landed.js";
import { routeNotThere } from "../../../lib/older-api.js";
import type { ProposalArrival } from "../proposals/start-from-enquiry.js";

// ---------------------------------------------------------------------------
// "Write the proposal" on an enquiry: what its answer opens, and what is said
// when it did not go through. Pressing again is always safe: the API keeps one
// deal and one proposal in hand for an enquiry, whoever presses.
// ---------------------------------------------------------------------------

// The presses that no answer came to, by person and enquiry, for as long as the page lives: the next press finds what they made.
const unanswered = new Set<string>();
const pressOf = (person: string, enquiryId: string): string => `${person}\u0000${enquiryId}`;

/** Remembers that nobody can tell what this person's press on the enquiry came to. */
export function markUnanswered(person: string, enquiryId: string): void {
  unanswered.add(pressOf(person, enquiryId));
}

/**
 * What the answer opens. A proposal is this person's own to start when the
 * press made it, or when an earlier press of theirs did whose answer was lost:
 * theirs, and nothing written in it yet. Any other is opened as it is.
 */
export function arrivalOf({ proposal, created }: FromEnquiryProposal, person: string, enquiryId: string): ProposalArrival {
  const lost = unanswered.delete(pressOf(person, enquiryId));
  const mine = lost && proposal.createdBy === person && proposal.status === "draft" && proposal.currentVersion === 0;
  return { proposalId: proposal.id, made: created || mine };
}

/** Refusals whose words are written for whoever pressed: what stands in the way, and what does work. */
const SAID_AS_IS: ReadonlySet<string> = new Set([
  "ENQUIRY_NOT_FOUND", "ENQUIRY_NOT_SENT", "NOT_A_BOOKING_ENQUIRY", "ENQUIRY_CLOSED", "DEAL_CLOSED", "EVENT_HAS_OPEN_DEAL",
]);

/** Why the press opened nothing, beside its button. */
export function notWrittenSaid(error: unknown): string {
  if (routeNotThere(error)) return "This needs a moment: the new version is still going out. Until then, Create opportunity takes you there.";
  if (saveMayHaveLanded(error) || !(error instanceof ApiError)) return "No clear answer came, so the proposal may have been made. Press again: it opens the one there is, or makes it.";
  if (SAID_AS_IS.has(error.code)) return error.message;
  if (error.code === "RETRY") return "Someone else changed this enquiry at the same moment, so no proposal was made. Press again.";
  if (error.status === 401) return "Your sign-in has expired, so no proposal was made. Sign in again in another tab, then press Write the proposal.";
  if (error.status === 403) return "Your account may not write a proposal for this enquiry, so none was made.";
  if (error.status === 429) return "Too much was asked of Venviewer in a short time, so no proposal was made. Wait a minute, then press again.";
  if (error.status === 503) return "Venviewer could not check your sign-in just now, so no proposal was made. Wait a minute, then press again.";
  return "The proposal could not be made. Nothing was changed; try again.";
}

/** The same, for somebody who has gone on to something else by then. */
export function notWrittenElsewhere(error: unknown, name: string): string {
  return saveMayHaveLanded(error)
    ? `No clear answer came, so the proposal for ${name} may have been made. The Proposals desk shows it if it was.`
    : `The proposal for ${name} was not made. ${notWrittenSaid(error)}`;
}

/** Whether the refusal says that the enquiry is no longer as the page shows it. */
export function enquiryMovedOn(error: unknown): boolean {
  return error instanceof ApiError && (error.code === "ENQUIRY_CLOSED" || error.code === "ENQUIRY_NOT_FOUND");
}

/** What is said of a proposal made for an enquiry that the person has turned from. */
export function proposalReadySaid(name: string, made: boolean): string {
  return made ? `The proposal for ${name} is made.` : `The enquiry from ${name} already has a proposal.`;
}
