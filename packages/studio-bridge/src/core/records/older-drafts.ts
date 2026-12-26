import { NOBODY } from "./scope.js";

/**
 * The keys the older planner may keep an unsaved draft of a plan under that it would open for this person: their own,
 * if they are somebody, and the one of a page where nobody was signed in, which it opens for them too while the plan is
 * a visitor's and not after. A draft of another account's is not among them. A test holds this to that planner's own
 * functions. Only whether a key is there is ever asked: the draft is not the bridge's to read.
 */
export function olderPlannerDraftKeys(planId: string, person: string): { readonly own: string | null; readonly nobodys: string } {
  return { own: person === NOBODY ? null : `venviewer:planner-draft:${person}:${planId}`, nobodys: `venviewer:anonymous-planner-draft:${planId}` };
}

/**
 * The room and the event Studio keeps for itself when it is opened with no plan (contract 3.8), which a test holds to
 * Studio's own code; and what each further event of its own begins with, in its newest code.
 */
export const STUDIO_OWN_KEYS: readonly string[] = ["vv:hall-review:06:2:room/46182ec0-35de-4218-a8dd-000000000100", "vv:trades-hall:06:event"];
export const STUDIO_OWN_EVENTS = "vv:trades-hall:06:draft/";
