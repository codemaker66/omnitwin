import type { EnquiryState, Went } from "./enquiry.js";
import { isPlannerEditable } from "@omnitwin/types/configuration-review";
import type { Sought } from "./history.js";
import { isBehind, isToldLittle, isWithheld, mayLookBack } from "./phase.js";
import type { BridgeState } from "./state.js";
import { ENQUIRY_WORDS, SEND_WORDS, whenOf } from "./words.js";

// ---------------------------------------------------------------------------
// The version of a plan that went to its venue with an enquiry, beside the
// plan as it stands now.
// ---------------------------------------------------------------------------

/** What went last: by the plan's own record, or from this page since. */
export function lastWent({ record }: Pick<BridgeState, "record">, here: Went | null): Went | null {
  const there = record?.about.enquiry ?? null;
  return here === null || (there !== null && Date.parse(there.at) >= Date.parse(here.at)) ? there : here;
}

/** How the plan on this page stands beside the version that went. "behind": another tab of theirs saved a later one and sent that, and this page does not show it yet. */
export function besideWhatWent({ record, copy }: Pick<BridgeState, "record" | "copy">, { revision }: Went): "same" | "changed" | "behind" {
  const base = record?.base ?? null;
  if (base === null || revision === null || base.revision > revision || (copy !== null && copy.digest !== null && copy.digest !== base.digest)) return "changed";
  return base.revision < revision ? "behind" : "same";
}

/** Another version stands here, all of it saved. Another tab of theirs may have sent that one, and nothing has said so here. */
export function mayHaveGoneSince(state: BridgeState, { went: here, unsaid }: Pick<EnquiryState, "went" | "unsaid">): boolean {
  const { record, copy } = state, base = record?.base ?? null, went = lastWent(state, here);
  return unsaid === null && record?.about.class === "preview" && base !== null && copy?.digest === base.digest && went !== null && besideWhatWent(state, went) !== "same";
}

/** For as long as no review of the plan says more, its enquiry does. */
function byEnquiry(state: BridgeState, here: Went | null): Went | null {
  const { record } = state;
  if (record === null || isToldLittle(record) || isWithheld(state)) return null;
  const { reviewStatus, class: whose } = record.about;
  return reviewStatus === "draft" || (whose === "preview" && isPlannerEditable(reviewStatus)) ? lastWent(state, here) : null;
}

/** The version that the venue has: of its review while that holds the plan, and else of the enquiry that the plan's line speaks of. */
export function theOneThatWent(state: BridgeState, here: Went | null): Sought {
  const { record } = state, went = byEnquiry(state, here);
  return went === null ? { revision: null, version: record?.about.sentVersion ?? null } : { revision: went.revision, version: went.version ?? null };
}

/**
 * The venue has another version than this page shows. Not where nobody can say, as on a page that has yet to open a newer
 * version; nor to whoever is not shown the plan's earlier versions, since it stands among those.
 */
export function isAnotherThanWent(state: BridgeState, here: Went | null): boolean {
  const { record, copy, online } = state, base = record?.base ?? null;
  if (record === null || base === null || !online || !mayLookBack(state) || isBehind(state)) return false;
  const { reviewStatus, savedSinceSent, revision } = record.about;
  if (isPlannerEditable(reviewStatus)) {
    const went = byEnquiry(state, here);
    return went !== null && besideWhatWent(state, went) === "changed";
  }
  // The load says whether it was saved since. What was saved from here after that, or is still to be, is known here first.
  return savedSinceSent !== null && (savedSinceSent || base.revision > revision || (copy !== null && copy.digest !== null && copy.digest !== base.digest));
}

/** Beside the plan. An enquiry holds it up in nothing. */
export function enquiredLines(state: BridgeState, here: Went | null, venue: string, wallNow: number): readonly string[] {
  const { record } = state, went = byEnquiry(state, here);
  if (record === null || went === null) return [];
  const when = whenOf(went.at, wallNow);
  return [record.about.reader === "venue" ? ENQUIRY_WORDS.came(when) : `${SEND_WORDS.went(venue, when)}.`, ...(besideWhatWent(state, went) === "changed" ? [ENQUIRY_WORDS.changed] : [])];
}
