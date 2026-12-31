import { gangwaysHoldWords, type ConfigurationReviewStatus, type GangwayPlace, type GangwaysHold } from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import type { GangwaysSaidHere } from "../../../components/dashboard/reviews/ReviewGangways.js";

// ---------------------------------------------------------------------------
// What the hallkeeper's page of tight gangways says. Whoever reads it decides
// on them and on nothing else of the layout: the office approves it or sends
// it back, and the page says which of the two comes next.
// ---------------------------------------------------------------------------

/** How they stand once nobody has to decide any more, though not every one is accepted. */
function sentBackWords(hold: GangwaysHold, places: readonly GangwayPlace[]): string {
  const refused = hold.refused.length, toChange = hold.toChange.length;
  const notes = places.flatMap(({ decision }) => (decision === null || decision.decision === "approved" || decision.note === null ? [] : [decision]));
  const many = new Set(notes.map(({ note }) => note)).size > 1;
  const whose = notes.every(({ mine }) => mine) ? "your" : "the";
  return [
    ...(refused === 0 ? [] : [refused === 1 ? "One is refused." : `${String(refused)} are refused.`]),
    ...(toChange === 0 ? [] : [toChange === 1 ? "A change is asked for at one." : `A change is asked for at ${String(toChange)}.`]),
    `The office sends the layout back with ${whose} ${many ? "notes" : "note"}.`,
  ].join(" ");
}

export const ON_THE_FLOOR: GangwaysSaidHere = {
  sum: (hold, places) => {
    if (hold === null) return "Every gangway is accepted. The office can approve the layout.";
    return hold.waiting > 0 ? gangwaysHoldWords(hold) : sentBackWords(hold, places);
  },
  noteGoes: "It is kept with the layout. The office reads it, and so does the planner once the office sends the layout back.",
};

/** Why there is nothing to decide, by where the layout stands. Null while its gangways can be decided. */
export const NOT_DECIDED_NOW: Readonly<Record<ConfigurationReviewStatus, string | null>> = {
  submitted: null,
  under_review: null,
  approved: "The layout is approved, so its gangways are not decided on any more.",
  changes_requested: "The layout is back with its planner for changes. Its gangways can be decided once it is sent again.",
  rejected: "The layout was rejected, so there is nothing to decide.",
  withdrawn: "The planner took the layout back, so there is nothing to decide.",
  draft: "The layout is with its planner and not with the venue, so there is nothing to decide.",
  archived: "The layout has been put away, so there is nothing to decide.",
};

/** Why deciding waits while the plan on the page is another version's than the gangways, or none is here yet. */
export function otherVersionWords(plan: number | null, gangways: number): string {
  const its = `version ${gangways.toLocaleString("en-GB")}`;
  return plan === null ? `Deciding waits until the plan of ${its} is here.`
    : `The plan here is version ${plan.toLocaleString("en-GB")}, and these are the gangways of ${its}. Deciding waits until both are of one version.`;
}

export const NOT_THEIRS = "Your account may not decide on the gangways of this layout. Somebody who runs your venue's team can say why.";
export const NO_VERSION = "No version of this layout is on record, so there is nothing to decide.";
export const NO_SUCH_LAYOUT = "There is no such layout any more.";
export const NOT_HERE_YET = "Gangways cannot be decided on this page yet: Venviewer is still being updated. Until then the office decides them, under Pending reviews.";

/** Why the page could not be read, and what helps. */
export function whyNotRead(failure: unknown): string {
  if (!(failure instanceof ApiError)) return "Venviewer could not read it.";
  if (failure.status === 0) return "No answer came. It is read again once the connection is back.";
  if (failure.status === 401) return "Your sign-in has expired. Sign in again in another tab, then press Try again.";
  if (failure.status === 429) return "Too much was asked of Venviewer in a short time. Wait a minute, then press Try again.";
  return "Venviewer could not answer just now.";
}
