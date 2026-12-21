import { ApiError } from "./client.js";

/**
 * What a guest reads when the public enquiry route refused them for its
 * limits: the API's own words, which name the limit met and when they can send
 * again (T-963). Null for any other failure, which each form words for itself.
 * Every form that sends an enquiry shows these and keeps what was typed.
 */
export function enquiryLimitWords(error: unknown): string | null {
  return error instanceof ApiError && error.status === 429 && error.code === "RATE_LIMITED" ? error.message : null;
}
