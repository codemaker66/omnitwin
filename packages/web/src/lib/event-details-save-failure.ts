import { z } from "zod";
import type { ApiError } from "../api/client.js";
import { placeInWords } from "./event-details-saved-values.js";

// ---------------------------------------------------------------------------
// What the Event details sheet says when a save of it is refused (T-935)
//
// The API answers a refused save of a layout's details (PATCH
// /configurations/:id) with a code and a message. The messages are written for
// whoever reads the API's logs: "Validation failed", "Insufficient
// permissions", "Configuration is locked for editing in state 'submitted'". The
// sheet says what happened in its own words, from the code, and what the person
// can do about it. Each refusal before the write says that nothing was saved;
// an answer that may have come after it (a server error) says that this may not
// be saved, as the sheet then reads the layout before the next save.
//
// Two answers are the web app's own words already, and are kept: a dropped
// connection, and a sign-in that has run out (api/client.ts).
// ---------------------------------------------------------------------------

/** A validation refusal's issues: where in the request each one is. */
const IssuesSchema = z.array(z.object({ path: z.array(z.union([z.string(), z.number()])) }).loose());

/** The field of the sheet a validation refusal points at, in the sheet's words; null when it points at none it shows. */
function refusedField(details: unknown): string | null {
  const issues = IssuesSchema.safeParse(details);
  if (!issues.success) return null;
  for (const { path } of issues.data) {
    const [body, instructions, ...within] = path;
    if (body !== "metadata" || instructions !== "instructions") continue;
    const place = placeInWords(within);
    if (place !== null) return place;
  }
  return null;
}

/** A field of the API's answer that is a whole number of seconds still to wait, if it has one. */
function secondsToWait(body: unknown): number | null {
  const parsed = z.object({ retryAfterSeconds: z.number().int().positive() }).safeParse(body);
  return parsed.success ? parsed.data.retryAfterSeconds : null;
}

function reviewStatusOf(body: unknown): string | null {
  const parsed = z.object({ reviewStatus: z.string() }).safeParse(body);
  return parsed.success ? parsed.data.reviewStatus : null;
}

/**
 * What the sheet says when a save of its details is refused, or answered with a
 * failure, by the API. `isFor`: what the sheet calls the thing its details are
 * of, a layout over the older planner and a plan on a page of its own.
 */
export function saveFailureWords(error: ApiError, isFor: "layout" | "plan" = "layout"): string {
  const details = isFor === "plan" ? "details" : "event details";
  switch (error.code) {
    case "VALIDATION_ERROR": {
      const field = refusedField(error.details);
      return field === null
        ? `These ${details} can't be saved as they are, so nothing was saved. If it happens again, copy anything you typed, then reload the page and save again.`
        : `${field} can't be saved as it is, so nothing was saved. Check it, then save again.`;
    }
    case "FORBIDDEN":
    case "INVITATION_REQUIRED":
      return `Your account can't change this ${isFor}'s ${details}, so nothing was saved.`;
    case "NOT_FOUND":
      return `This ${isFor} couldn't be found, so nothing was saved. It may have been deleted.`;
    case "CONFIG_LOCKED": {
      const status = reviewStatusOf(error.body);
      const why = status === "approved" ? "has been approved" : status === "archived" ? "is archived" : `is with the ${isFor === "plan" ? "venue" : "events team"} for review`;
      return `This ${isFor} ${why}, so its ${details} can't be changed now. Nothing was saved.`;
    }
    case "RETRY":
      return `Someone saved this ${isFor} at the same moment, so nothing was saved. Save again.`;
    case "RATE_LIMITED": {
      const seconds = secondsToWait(error.body);
      return `The server has had too many requests from you in the last minute, so nothing was saved. Save again ${seconds === null ? "in a minute" : `in ${String(seconds)} second${seconds === 1 ? "" : "s"}`}.`;
    }
    case "INSTRUCTIONS_SAVE_TOO_LATE":
      return `The server was too slow to save these ${details}, so nothing was saved. Save again.`;
    case "INSTRUCTIONS_BASE_REQUIRED":
      return `This page is out of date, so these ${details} were not saved. Copy anything you typed, then reload the page and save again.`;
    case "INSTRUCTIONS_CHANGED":
      // Only a refusal whose values this page cannot read comes here: one it can read is the notice.
      return `These details changed after you opened them, so nothing was saved, and this page can't show where. Copy anything you typed, then ${isFor === "plan" ? "reload the page" : "close the sheet and open it again"}.`;
    case "DB_POOL_FULL":
    case "DB_UNREACHABLE":
      return `The server was too busy to save these ${details} just now. This may not be saved: save again in a moment.`;
    default:
      break;
  }
  // The web app's own words: no connection (status 0), or a sign-in that has run out.
  if (error.status === 0 || error.status === 401) return error.message;
  if (error.status >= 400 && error.status < 500) {
    return `These ${details} couldn't be saved, so nothing was saved. Save again, and if it happens again, copy anything you typed, then reload the page.`;
  }
  return "Something went wrong on the server. This may not be saved: save again in a moment.";
}
