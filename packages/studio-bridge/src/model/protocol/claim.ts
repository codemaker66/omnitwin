import type { NetworkAnswer } from "../../ports/index.js";
import { worksAt } from "./links.js";
import type { ServerPlan, ServerState } from "./server.js";

// ---------------------------------------------------------------------------
// A plan that is nobody's, in the made-up platform: who may put it in an
// account, and how long it stays without one. The order of the questions and
// the answers are those of packages/api/src/routes/claim-config.ts, and the
// rule of what keeps a plan is that of its services/plan-keep.ts.
// ---------------------------------------------------------------------------

/** Whether this browser may put the plan in an account now. Nobody has to be signed in to be told so. */
export const mayClaim = (plan: ServerPlan, secret: string | null): boolean => plan.owner === null && plan.secret !== null && plan.secret === secret && plan.inVenueWork !== true;

/** How many hours after its last save the plan is removed; null for one that stays: it is somebody's, a working link shows it, or the venue has it in its work or in its records. */
export function hoursUntilRemoved(server: ServerState, plan: ServerPlan, now: string): number | null {
  const isKept = plan.owner !== null || plan.inVenueWork === true || plan.review !== "draft" || plan.frozen !== undefined || (server.links ?? []).some((link) => link.planId === plan.id && worksAt(link, now));
  return isKept ? null : 72;
}

/** Whoever is signed in takes it, by the secret of the browser that made it. `person` is null with no token, and with one that is no good. */
export function claimed(plan: ServerPlan | undefined, { person, secret, hasToken }: { readonly person: string | null; readonly secret: string | null; readonly hasToken: boolean }): { readonly plan: ServerPlan | null; readonly answer: NetworkAnswer } {
  const no = (status: number, code: string, error: string): { readonly plan: null; readonly answer: NetworkAnswer } => ({ plan: null, answer: { kind: "response", status, isJson: true, json: { error, code } } });
  if (person === null) return no(401, "UNAUTHORIZED", hasToken ? "Invalid or expired token" : "Authentication required");
  if (secret === null || secret.length < 16 || secret.length > 256) return no(400, "VALIDATION_ERROR", "A claim secret is required");
  if (plan === undefined) return no(404, "NOT_FOUND", "Configuration not found");
  if (plan.owner !== null) return no(409, "ALREADY_CLAIMED", "Configuration is already claimed");
  if (plan.secret !== secret) return no(403, "NOT_PLAN_CREATOR", "Only the browser that started this plan can add it to an account");
  if (plan.inVenueWork === true) return no(409, "CONFIGURATION_IN_VENUE_WORK", "This plan is part of the venue's work on an event, so it stays with the venue");
  return { plan: { ...plan, owner: person, secret: null }, answer: { kind: "response", status: 200, isJson: true, json: { data: { id: plan.id, userId: person, isPublicPreview: false } } } };
}
