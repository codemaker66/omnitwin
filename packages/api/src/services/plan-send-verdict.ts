import { isPlannerEditable, type ConfigurationReviewStatus, type PlanReader } from "@omnitwin/types";
import type { JwtUser } from "../middleware/auth.js";
import { canTransition } from "../state-machines/config-review.js";
import { canAccessResource, canManageVenue } from "../utils/query.js";
import type { PlanRecord, PlanSwitches } from "./plan-access.js";

// ---------------------------------------------------------------------------
// Whether a plan kept as one document may be sent to its venue now, by this
// person (T-1052; docs/engineering/studio-bridge.md, section 6).
//
// One rule, for what a planner is told it may do (`can.send` of a load) and
// for what the send itself refuses, so that the two cannot disagree: nobody is
// shown a button whose press is refused, and nobody is refused one that was
// not shown. It is pure. Whether the plan is still the version the person saw
// is another question, asked of the plan itself when it is sent.
// ---------------------------------------------------------------------------

/** The role a user takes in a layout's review: their own on the venue's
 *  floor, and otherwise its planner's. canAccessResource admits only the
 *  venue's floor and the layout's owner, and anyone may plan in a venue's room
 *  (another venue's team, sales, a caterer), so whoever is not on this venue's
 *  floor is the owner: they submit and withdraw it, and the venue reviews it. */
export function reviewRole(user: Pick<JwtUser, "role" | "venueId" | "platformRole">, venueId: string): string {
  return canManageVenue(user, venueId) ? user.role : "client";
}

export interface PlanSendFacts {
  /** 1 for a plan whose record is its rows, 2 for one whose record is its document. */
  readonly format: 1 | 2;
  /** The switch that opens sending (services/plan-switches.ts). It is not the one that opens saving. */
  readonly sendRoute: "closed" | "open";
  /** canAccessResource, of a person who is signed in. Holding a public preview's id, or the secret of the browser that made it, is not enough. */
  readonly mayAct: boolean;
  /** Their part in this plan's review: reviewRole. */
  readonly role: string;
  readonly reviewStatus: ConfigurationReviewStatus;
}

/** Those facts, and the only place they are built: the load and the send each ask here in their own transaction, so that neither can leave out what the other goes by. */
export function planSendFactsOf(
  plan: Pick<PlanRecord, "planFormat" | "ownerId" | "venue">, user: JwtUser | null, switches: Pick<PlanSwitches, "sendRoute">, reviewStatus: ConfigurationReviewStatus,
): PlanSendFacts {
  return {
    format: plan.planFormat,
    sendRoute: switches.sendRoute,
    mayAct: user !== null && canAccessResource(user, plan.ownerId, plan.venue.id),
    role: user === null ? "client" : reviewRole(user, plan.venue.id),
    reviewStatus,
  };
}

export type PlanSendVerdict =
  | { readonly accept: true }
  | { readonly accept: false; readonly code: "FORBIDDEN" | "SENDING_NOT_OPEN" | "INVALID_TRANSITION" };

/**
 * Whether the plan may be sent, and if not, the first thing that stops it: that it is not theirs, then that sending is
 * not open, then its review. A plan kept as rows is never sent here, whatever the switch says: it is submitted as it
 * always was. Whom the state lets send is today's rule of a submit, the hallkeeper left out as there.
 */
export function planSendVerdict(facts: PlanSendFacts): PlanSendVerdict {
  if (!facts.mayAct) return { accept: false, code: "FORBIDDEN" };
  if (facts.format !== 2 || facts.sendRoute !== "open") return { accept: false, code: "SENDING_NOT_OPEN" };
  if (!canTransition(facts.reviewStatus, "submitted", facts.role)) return { accept: false, code: "INVALID_TRANSITION" };
  return { accept: true };
}

/**
 * Whether the plan may go to its venue with an enquiry, and if not, the first thing that stops it. Only the browser that
 * made the plan sends one so, while the plan is nobody's: whoever has it by a link would give the venue somebody else's
 * plan as their own. A plan that a review holds is with the venue already, and stays the version it decides on.
 *
 * It asks nothing of the venue: that one takes enquiries is asked where this is (services/enquiry-venues.ts).
 */
export function planEnquiryVerdict(facts: Pick<PlanSendFacts, "format" | "sendRoute" | "reviewStatus"> & { readonly reader: PlanReader }): PlanSendVerdict {
  if (facts.reader !== "maker") return { accept: false, code: "FORBIDDEN" };
  if (facts.format !== 2 || facts.sendRoute !== "open") return { accept: false, code: "SENDING_NOT_OPEN" };
  if (!isPlannerEditable(facts.reviewStatus)) return { accept: false, code: "INVALID_TRANSITION" };
  return { accept: true };
}
