import type { PageTarget } from "../ports/index.js";

// ---------------------------------------------------------------------------
// The one table of where a page can be sent. Every address is on the page's own
// origin, and none holds a word of a plan: a reference or an id, and no more.
// The web application's are held to its own code by a test.
// ---------------------------------------------------------------------------

/** The web application's sign-in, and the name it reads the way back from (packages/web/src/lib/auth-return.ts). */
const SIGN_IN = "/login";
const WAY_BACK = "returnTo";
/** The older planner, by a plan's id (packages/web/src/router.tsx). */
const EARLIER_PLANNER = "/plan/";
/** Where the web application takes somebody signed in to their own page: a client's events, the venue's desk (packages/web/src/lib/role-routing.ts). */
const HOME = "/app";
/** The venue's reviews, at one plan: the address that its own email gives (packages/api/src/routes/configuration-reviews.ts). */
const REVIEWS = "/dashboard";

/** The page that only shows a plan, by the secret part of its link (packages/web/src/router.tsx). */
const PLAN_VIEW = "/plan-view/";

const onThisOrigin = (address: URL): string => `${address.pathname}${address.search}`;

/** This page again, with what its address says of a plan replaced or gone. How the person looks at the room stays. */
function here(page: string, ref: string | null): string {
  const address = new URL(page);
  address.searchParams.delete("plan");
  address.searchParams.delete("draft");
  // Which part of an event's day it was opened for was said of the plan that stood here.
  address.searchParams.delete("act");
  if (ref !== null) address.searchParams.set("plan", ref);
  return onThisOrigin(address);
}

/** A link's whole address, to be sent to somebody. */
export const viewAddressOf = (token: string, page: string): string => new URL(`${PLAN_VIEW}${encodeURIComponent(token)}`, page).href;

/** A plan's whole address, by its short code or its id: the one that leads to whichever planner opens it. */
export const wholeAddressOf = (ref: string, page: string): string => new URL(`${EARLIER_PLANNER}${encodeURIComponent(ref)}`, page).href;

/**
 * Another plan, on this page or in the earlier planner. It has a room of its own, so nothing goes along of how this one is looked
 * at. With `actId` it opens here at the version that this part of an event's day goes by.
 */
export const planAddressOf = (planId: string, opensHere: boolean, page: string, actId?: string): string =>
  opensHere ? `${new URL(page).pathname}?${new URLSearchParams({ plan: planId, ...(actId === undefined ? {} : { act: actId }) }).toString()}` : `${EARLIER_PLANNER}${encodeURIComponent(planId)}`;

/** What a plan's venue has to know and its room does not show (packages/web/src/pages/PlanDetailsPage.tsx). */
export const detailsAddressOf = (planId: string): string => `${EARLIER_PLANNER}${encodeURIComponent(planId)}/details`;
/** The sheet that the venue's crew works from (packages/web/src/pages/HallkeeperPage.tsx). */
export const sheetAddressOf = (planId: string): string => `/hallkeeper/${encodeURIComponent(planId)}`;

export function addressOf(to: PageTarget, page: string): string {
  switch (to.kind) {
    case "plan": return to.afresh === true ? planAddressOf(to.ref, true, page) : here(page, to.ref);
    case "device-draft": return here(page, null);
    case "sign-in": return `${SIGN_IN}?${new URLSearchParams({ [WAY_BACK]: onThisOrigin(new URL(page)) }).toString()}`;
    case "earlier-planner": return `${EARLIER_PLANNER}${encodeURIComponent(to.planId)}`;
    case "home": return HOME;
    case "review": return `${REVIEWS}?${new URLSearchParams({ view: "reviews", config: to.planId }).toString()}`;
  }
}
