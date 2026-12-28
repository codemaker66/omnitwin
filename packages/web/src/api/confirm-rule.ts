import {
  BookingReadinessSchema,
  CONFIRM_RULE_CHANGED,
  CONFIRM_RULE_NOT_MET,
  ConfirmRuleStandingSchema,
  ReadyToConfirmSchema,
  type BookingReadiness,
  type ConfirmRuleStanding,
  type ReadyToConfirm,
  type SaveConfirmRule,
} from "@omnitwin/types";
import { ApiError, api } from "./client.js";

// ---------------------------------------------------------------------------
// The venue's rule for confirming a booking (T-1116): what must be on record
// before one is confirmed, what a booking has of it, and the soonest that has
// it all. Whoever reads the Diary reads the rule; the venue's administrators
// and managers set it; staff and administrators confirm by it.
// ---------------------------------------------------------------------------

function rulePath(venueId: string): string {
  return `/venues/${encodeURIComponent(venueId)}/confirm-rule`;
}

export function getConfirmRule(venueId: string, signal?: AbortSignal): Promise<ConfirmRuleStanding> {
  return api.get(rulePath(venueId), ConfirmRuleStandingSchema, signal);
}

export function saveConfirmRule(venueId: string, change: SaveConfirmRule): Promise<ConfirmRuleStanding> {
  return api.put(rulePath(venueId), change, ConfirmRuleStandingSchema);
}

/** The rule as it stands, from the refusal of a change made over an older one. */
export function ruleFromRefusal(error: unknown): ConfirmRuleStanding | null {
  if (!(error instanceof ApiError) || error.code !== CONFIRM_RULE_CHANGED) return null;
  const told = ConfirmRuleStandingSchema.safeParse(error.details);
  return told.success ? told.data : null;
}

/** What a booking has on record of what the rule asks for, and what it was confirmed on. */
export function getBookingReadiness(bookingId: string, signal?: AbortSignal): Promise<BookingReadiness> {
  return api.get(`/bookings/${encodeURIComponent(bookingId)}/readiness`, BookingReadinessSchema, signal);
}

/** Where the first screen asks what is ready to confirm. */
export function readyToConfirmPath(venueId: string): string {
  return `/bookings/ready-to-confirm?${new URLSearchParams({ venueId }).toString()}`;
}

/** The soonest booking that can be confirmed by the venue's rule, and how many more there are. */
export function getReadyToConfirm(venueId: string, signal?: AbortSignal): Promise<ReadyToConfirm> {
  return api.get(readyToConfirmPath(venueId), ReadyToConfirmSchema, signal);
}

/** Whether a confirmation was refused by the venue's rule. */
export function refusedByVenueRule(error: unknown): error is ApiError {
  return error instanceof ApiError && error.code === CONFIRM_RULE_NOT_MET;
}

/** What such a refusal says the booking has on record; null where it does not
 *  say (the answer to a change asked for again keeps only its sentence). */
export function readinessFromRefusal(error: ApiError): BookingReadiness | null {
  const told = BookingReadinessSchema.safeParse(error.details);
  return told.success ? told.data : null;
}
