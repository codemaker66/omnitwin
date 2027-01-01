import { z } from "zod";
import { ApiError } from "./client.js";

// ---------------------------------------------------------------------------
// What a person reads when a public enquiry they sent did not go through, in
// the forms' own words, never the API's (T-963).
//
// The enquiry route refuses a send for one of its limits with details: which
// limit was met, how many it takes, and the wait in seconds (packages/api
// services/enquiry-limits.ts, enquiryRefusalBody). The web app calls the API
// from another origin and cannot read Retry-After, so the wait comes in the
// body. A refusal whose details cannot be read (an API from before them, or
// another limiter) gets no words here: each form says it in its own, which
// claim no wait.
//
// A refusal is an answer in the 400s: the API gives those before it stores
// anything, so the enquiry was not sent. Any other end (no answer, a server
// error, an answer that cannot be read) may come after it was stored: "not
// sent" is never said of it. The person is told that it may have arrived, and
// that sent again unchanged it goes once (./enquiry-send-key.ts, T-1050).
// ---------------------------------------------------------------------------

/**
 * How long a form is held for the answer to a Send, where it stops asking and
 * says that nobody can tell: past the API's own limit on a request that has
 * arrived and says nothing (the 30 seconds of its socket). The planner's and
 * the walkthrough's forms hold themselves as long and go on listening, to show
 * an answer that comes later still.
 */
export const ENQUIRY_ANSWER_LIMIT_MS = 35_000;

/** The longest wait the route's limits give, in seconds: the hour they are counted over. */
const LONGEST_WAIT_SECONDS = 3600;

const LimitMetSchema = z.enum(["plan", "email", "network", "posts"]);
const RefusalDetailsSchema = z.object({
  limit: LimitMetSchema,
  max: z.number().int().positive(),
  retryAfterSeconds: z.number().int().positive().max(LONGEST_WAIT_SECONDS),
});

/** A refusal for one of the enquiry route's limits: which, how many it takes, and when it takes this sender again,
 *  by this browser's clock. */
export const EnquiryLimitRefusalSchema = z.object({
  limit: LimitMetSchema,
  max: z.number().int().positive(),
  clearsAt: z.number(),
});
export type EnquiryLimitRefusal = z.infer<typeof EnquiryLimitRefusalSchema>;

/**
 * Whether the API refused what was sent: it answers in the 400s only before it
 * stores anything. Not a 408, by which whatever stands in front of the API says
 * that it waited too long: what was sent may have arrived (lib/may-have-landed.ts).
 */
export function enquiryWasRefused(error: unknown): error is ApiError {
  return error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 408;
}

/** The limit an enquiry was refused for (429, RATE_LIMITED, with its details); null for any other failure. */
export function enquiryLimitRefusal(error: unknown, now: number): EnquiryLimitRefusal | null {
  if (!enquiryWasRefused(error) || error.status !== 429 || error.code !== "RATE_LIMITED") return null;
  const details = RefusalDetailsSchema.safeParse(error.details);
  if (!details.success) return null;
  const { limit, max, retryAfterSeconds } = details.data;
  return { limit, max, clearsAt: now + retryAfterSeconds * 1000 };
}

/** Whether a refusal is said beside the Send it answers, or later, of one sent before. */
export type RefusalSaid = "now" | "before";

/**
 * Which limit was met, as a person says it. The plan's own is counted from
 * enquiries the venue has, so it says that the team has the plan. Said later,
 * it speaks of the time of that send, whatever has cleared or whichever
 * network the person is on by then.
 */
export function enquiryLimitMet({ limit, max }: EnquiryLimitRefusal, said: RefusalSaid): string {
  const now = said === "now";
  switch (limit) {
    case "plan":
      return now
        ? `The team already has this plan: it has been sent ${String(max)} times in the last hour.`
        : `The team already has this plan: it had been sent ${String(max)} times in an hour.`;
    case "email":
      return now
        ? `This email address has sent ${String(max)} enquiries in the last hour.`
        : `The email address it gave had sent ${String(max)} enquiries in an hour.`;
    case "network":
      return now
        ? "Many enquiries have been sent from this network in the last hour."
        : "Many enquiries had been sent from the same network in an hour.";
    case "posts":
      return now
        ? "Too many enquiries are coming from this network just now."
        : "Too many enquiries were coming from the same network at once.";
  }
}

/** When it can be sent again, as said at `at`, rounded up so that it is never too early: "in a minute",
 *  "in 37 minutes", "in an hour", or "now" once the wait has run out. */
export function enquirySendAgainWhen({ clearsAt }: EnquiryLimitRefusal, at: number): string {
  const minutes = Math.ceil((clearsAt - at) / 60_000);
  if (minutes <= 0) return "now";
  if (minutes === 1) return "in a minute";
  return minutes >= 60 ? "in an hour" : `in ${String(minutes)} minutes`;
}

/** Both sentences: which limit was met, and when it can be sent again. */
export function enquiryLimitWords(refusal: EnquiryLimitRefusal, said: RefusalSaid, at: number): string {
  return `${enquiryLimitMet(refusal, said)} You can send it again ${enquirySendAgainWhen(refusal, at)}.`;
}

/**
 * What a form says when Send did not end in an arrival: that the enquiry was
 * not sent, the limit it met and the wait, where that is why; the form's own
 * words for any other refusal; and the form's own for a send with no answer,
 * which may have arrived.
 */
export function enquiryFailureWords(error: unknown, words: { readonly refused: string; readonly unanswered: string }): string {
  if (!enquiryWasRefused(error)) return words.unanswered;
  const now = Date.now();
  const refusal = enquiryLimitRefusal(error, now);
  return refusal === null ? words.refused : `This enquiry was not sent. ${enquiryLimitWords(refusal, "now", now)}`;
}

/** Said after a refusal, of a send before it that had no answer. */
export const EARLIER_MAY_HAVE_ARRIVED = "An earlier one you sent may have arrived.";

/**
 * enquiryFailureWords, for a form that can be sent again. Make one as the form
 * opens and give it each failure: it remembers that a send had no answer. "Not
 * sent" is true of the send a refusal answers and says nothing of the one
 * before it, which may have arrived, so the refusal then says that too.
 */
export function enquiryFailureTeller(words: { readonly refused: string; readonly unanswered: string }): (error: unknown) => string {
  let unanswered = false;
  return (error) => {
    const said = enquiryFailureWords(error, words);
    if (!enquiryWasRefused(error)) {
      unanswered = true;
      return said;
    }
    return unanswered ? `${said} ${EARLIER_MAY_HAVE_ARRIVED}` : said;
  };
}
