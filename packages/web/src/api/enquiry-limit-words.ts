import { z } from "zod";
import { ApiError } from "./client.js";

// ---------------------------------------------------------------------------
// What a guest reads when the public enquiry route refuses a send for its
// limits (T-963), in the forms' own words: which limit was met and when they
// can send again. Every form that sends an enquiry shows these words and keeps
// what was typed.
//
// The words are made here from the refusal's details, never taken from the
// API's message: the limit met, how many it takes, and the wait in seconds
// (packages/api services/enquiry-limits.ts, enquiryRefusalBody). The web app
// calls the API from another origin and cannot read Retry-After, so the wait
// comes in the body. A refusal without readable details (an API from before
// them, or any other limiter) gets no words here: the form says it in its own
// words for a failure, and never shows the API's.
// ---------------------------------------------------------------------------

const RefusalDetailsSchema = z.object({
  limit: z.enum(["plan", "email", "network", "posts"]),
  max: z.number().int().positive(),
  retryAfterSeconds: z.number().int().nonnegative(),
});

/** When a refused guest can send again, as a person says it, rounded up: "in a minute", "in 37 minutes", "in an hour". */
export function enquirySendAgainIn(retryAfterSeconds: number): string {
  if (retryAfterSeconds <= 60) return "in a minute";
  const minutes = Math.ceil(retryAfterSeconds / 60);
  return minutes >= 60 ? "in an hour" : `in ${String(minutes)} minutes`;
}

/**
 * The words for a refusal the enquiry route gave for its limits (429,
 * RATE_LIMITED, with its details). Null for any other failure, which each form
 * words for itself.
 */
export function enquiryLimitWords(error: unknown): string | null {
  if (!(error instanceof ApiError) || error.status !== 429 || error.code !== "RATE_LIMITED") return null;
  const details = RefusalDetailsSchema.safeParse(error.details);
  if (!details.success) return null;
  const { limit, max, retryAfterSeconds } = details.data;
  const when = enquirySendAgainIn(retryAfterSeconds);
  switch (limit) {
    case "plan":
      return `This plan has been sent ${String(max)} times in the last hour. You can send it again ${when}.`;
    case "email":
      return `This email address has sent ${String(max)} enquiries in the last hour. You can send another ${when}.`;
    case "network":
      return `Many enquiries have been sent from this network in the last hour. You can send yours ${when}.`;
    case "posts":
      return `Too many enquiries are coming from this network just now. You can send yours ${when}.`;
  }
}
