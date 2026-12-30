import type { ConfigurationReviewStatus } from "@omnitwin/types";
import type { PlanMovedDetails, PlanSendRefusalCode, PlanSendRequest, PlanWithVenueDetails } from "@omnitwin/types/plan-send";
import { RETRY_ANSWER } from "../utils/sql-state.js";
import { sentAtOf } from "./plan-review-facts.js";
import type { AsSeen } from "./plan-send.js";

// ---------------------------------------------------------------------------
// What a send of a plan document is refused with, for a review
// (routes/configuration-reviews.ts) and with an enquiry
// (services/plan-enquiry.ts) alike: one code and one sentence for each reason,
// so that a planner reads the same refusal the same way whichever it sent.
// The codes and their details are docs/engineering/studio-bridge.md, 6.2.
// ---------------------------------------------------------------------------

export interface SendRefusal {
  readonly kind: "refused";
  readonly status: 403 | 404 | 409;
  readonly body: { readonly error: string; readonly code: string; readonly currentStatus?: ConfigurationReviewStatus; readonly details?: unknown };
}

function sendRefused(status: SendRefusal["status"], code: PlanSendRefusalCode, error: string, details?: unknown): SendRefusal {
  return { kind: "refused", status, body: { error, code, ...(details === undefined ? {} : { details }) } };
}

export const SEND_NOT_FOUND = sendRefused(404, "NOT_FOUND", "Configuration not found");
export const SEND_FORBIDDEN = sendRefused(403, "FORBIDDEN", "Insufficient permissions");
export const SENDING_NOT_OPEN = sendRefused(409, "SENDING_NOT_OPEN", "This plan is saved. Sending it to the venue from here is not open yet.");
/** A plan whose stored document cannot be read: not the sender's fault, and nothing they can send again would mend it. */
export const SEND_UNREADABLE = sendRefused(409, "SENDING_NOT_OPEN", "This plan cannot be sent at the moment. It stays as it is saved.");
export const SEND_KEY_REUSED = sendRefused(409, "IDEMPOTENCY_KEY_REUSED", "This key was already used for another send.");
export const SEND_RETRY = sendRefused(409, RETRY_ANSWER.code, RETRY_ANSWER.error);

/** The refusal of a plan kept as a document that cannot go to the venue from the state it is in: that state, and since when the venue has it. */
export function notFromThisState(status: ConfigurationReviewStatus, submittedAt: Date | null): SendRefusal {
  const details: PlanWithVenueDetails = { sentAt: sentAtOf(status, submittedAt) };
  return { kind: "refused", status: 409, body: { error: `Cannot submit from state '${status}'`, code: "INVALID_TRANSITION", currentStatus: status, details } };
}

/** The refusal of a plan that is no longer what its sender had on screen (standsAsSeen). */
export function notAsSeen(request: Pick<PlanSendRequest, "revision">, seen: Exclude<AsSeen, { readonly kind: "stands" }>): SendRefusal {
  if (seen.kind === "moved") {
    const details: PlanMovedDetails = { expectedRevision: request.revision, currentRevision: seen.currentRevision };
    return sendRefused(409, "PLAN_MOVED", "The plan changed after you opened it, so it was not sent.", details);
  }
  const { removals, notesRemovedAt } = seen;
  return sendRefused(409, "WORDS_REMOVED", "Words were removed from this plan for privacy, so it was not sent.", { removals, notesRemovedAt });
}
