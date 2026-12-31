import { GangwaysPlanSchema, GangwaysWaitingSchema, type GangwaysPlan, type GangwaysWaiting } from "@omnitwin/types";
import { ApiError, api } from "./client.js";

// ---------------------------------------------------------------------------
// A venue's tight gangways, for whoever decides on them where the room is set:
// which layouts have one that waits, and the plan of one of them. What was
// decided, and the press that decides, are in review-gangways.ts.
// ---------------------------------------------------------------------------

/** The layouts of the reader's own venue with a gangway that nobody has decided. */
export async function getGangwaysWaiting(signal?: AbortSignal): Promise<GangwaysWaiting> {
  return api.get("/configurations/reviews/gangways-waiting", GangwaysWaitingSchema, signal);
}

/** One layout, and the plan of the version whose gangways are decided on. */
export async function getGangwaysPlan(configId: string, signal?: AbortSignal): Promise<GangwaysPlan> {
  return api.get(`/configurations/${configId}/review/gangways/plan`, GangwaysPlanSchema, signal);
}

/** Whether the server has no such address, being from before it: it says which one it has not, and of a thing that is not there it does not. */
export function noSuchAddress(failure: unknown): boolean {
  return failure instanceof ApiError && failure.status === 404 && /^Route [A-Z]+ /u.test(failure.message);
}
