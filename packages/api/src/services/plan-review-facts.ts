import { isPlannerEditable, type ConfigurationReviewStatus } from "@omnitwin/types";

// ---------------------------------------------------------------------------
// What a review has left on a plan's own row, as its planner may be told it
// (T-1052). Pure: the load (services/plan-load.ts) and what it shares with the
// state read (services/plan-sent.ts) go by these, so that no two answers differ.
//
// The row keeps one note and one time of sending for the whole of a review
// (routes/configuration-reviews.ts), and neither says by itself what it is:
//
//   - The note is overwritten by nearly every move, whoever makes it. What an
//     organiser writes when they send the plan, or take it back, stands where
//     the venue's answer does. The state the plan is in says whose it is.
//   - The time of sending is written by each send and taken off by nothing, so
//     it is still there once the plan has come back to its planner.
// ---------------------------------------------------------------------------

/** The states in which the plan is its planner's again because the venue has answered: it asked for a change, or said no. */
export const isVenuesAnswer = (status: ConfigurationReviewStatus): boolean => status === "changes_requested" || status === "rejected";

/** The venue's note with a review: what it asked to change, or why it said no. Null in every other state, whatever
 *  the row holds: the one an approval may carry is kept in the review's history and not on the row. */
export function venueNoteOf(status: ConfigurationReviewStatus, note: string | null): string | null {
  return isVenuesAnswer(status) ? note : null;
}

/** When the plan last went to the venue, while its review holds it (sent, under review, approved or archived). Null
 *  for a plan that is its planner's to change, sent before or not, and for one whose sending no time was kept of. */
export function sentAtOf(status: ConfigurationReviewStatus, submittedAt: Date | null): string | null {
  return submittedAt === null || isPlannerEditable(status) ? null : submittedAt.toISOString();
}
