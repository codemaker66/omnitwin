// -----------------------------------------------------------------------------
// quick-actions-copy — every word the quick-action rail says, as data.
//
// It lives beside its component rather than inside it for the reason
// measure-copy.ts records: the component imports its stylesheet for the side
// effect, and nothing outside a bundler can load that import. Node-side
// readers of these words (the unit suites' copy sweep, and the Playwright
// specs that assert the rendered quick-action rail against them) import this module
// instead, so no reader ever needs a second copy of a phrase.
// -----------------------------------------------------------------------------

/** Group name for the rail — screen readers announce it first, so the button's
 *  own label can stay short without losing its context. */
export const TWIN_QUICK_GROUP_LABEL = "Quick actions";

/** Switch the viewer out of the walk and into the overhead read of the hall. */
export const TWIN_QUICK_PLAN_LABEL = "See the plan";

/** Every user-visible string this rail can render, for the copy-claim sweep
 *  (mirrors allTwinCopy() in twin-copy.ts). */
export function allQuickActionCopy(): readonly string[] {
  return [TWIN_QUICK_GROUP_LABEL, TWIN_QUICK_PLAN_LABEL];
}
