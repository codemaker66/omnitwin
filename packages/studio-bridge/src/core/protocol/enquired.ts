import type { EnquiryState, Went } from "./enquiry.js";
import { isPlannerEditable } from "@omnitwin/types/configuration-review";
import { isToldLittle, isWithheld } from "./phase.js";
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

/** Beside the plan, for as long as no review of it says more. An enquiry holds it up in nothing. */
export function enquiredLines(state: BridgeState, here: Went | null, venue: string, wallNow: number): readonly string[] {
  const { record } = state, went = lastWent(state, here);
  if (record === null || went === null || isToldLittle(record) || isWithheld(state)) return [];
  const { reviewStatus, class: whose } = record.about;
  if (reviewStatus !== "draft" && !(whose === "preview" && isPlannerEditable(reviewStatus))) return [];
  const when = whenOf(went.at, wallNow);
  return [record.about.reader === "venue" ? ENQUIRY_WORDS.came(when) : `${SEND_WORDS.went(venue, when)}.`, ...(besideWhatWent(state, went) === "changed" ? [ENQUIRY_WORDS.changed] : [])];
}
