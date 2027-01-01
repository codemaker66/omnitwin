// ---------------------------------------------------------------------------
// Clerk session hint — cookie-only detection of a likely existing Clerk
// session, with NO Clerk imports, so the check can run inside the router
// chunk without pulling the Clerk SDK into guest page loads.
//
// Why this exists (C2, the Run of Show): the planner routes (/plan,
// /plan/:code, /v/:venueSlug/plan) are deliberately Clerk-free so
// client-facing planning surfaces never pay the Clerk script/long-task
// cost (see AppRoot's comment in main.tsx). That held until the
// layout-timeline dock and the phase-snapshot freeze arrived: those are
// staff actions served by authenticated endpoints, so a signed-in
// coordinator deep-linking into /plan/<id> was silently unauthenticated —
// no ClerkAuthBridge ever mounted, the api client had no token getter,
// and every staff surface 401'd ("Session expired") despite a live Clerk
// session in the same browser. The router uses this hint to mount the
// (lazy) ClerkRouteProvider on planner routes only for returning
// signed-in users; guests keep the zero-Clerk fast path unchanged.
//
// Session evidence: Clerk maintains a `__client_uat` cookie (plus an
// instance-suffixed `__client_uat_<hash>` twin) on the app origin in both
// development and production instances. Its value is the unix timestamp
// of the last authentication — `0` is Clerk's own signed-out marker. A
// non-zero value means "a session very likely exists"; ClerkProvider then
// verifies it properly. A false positive costs one Clerk mount for a
// signed-out visitor with a stale cookie; a false negative is impossible
// for cookie-bearing sessions on this origin.
//
// The decision is taken at route mount: a user who signs in from another
// tab mid-session hydrates on their next navigation or reload, matching
// how the rest of the app treats cross-tab auth. One case looks again
// sooner: a planner that still holds what somebody typed before their
// sign-in ended, as it ends and each time the page is come back to
// (sign-in-elsewhere.ts).
// ---------------------------------------------------------------------------

export function hasLikelyClerkSession(): boolean {
  return clerkMarkers().some((value) => value !== "" && value !== "0");
}

/**
 * Whether this browser has been to sign-in here before, signed in now or not:
 * Clerk leaves its marker, `0` for signed out, on the first visit. Such a
 * browser can be given the sign-in form's scripts ahead of the press. To any
 * other, asking Clerk's host for them would be news: most of the front door's
 * visitors only pass the "Log in" link, and the privacy page says that Clerk
 * has to do with people who sign in.
 */
export function hasBeenToSignIn(): boolean {
  return clerkMarkers().length > 0;
}

/** The values of Clerk's `__client_uat` cookies, empty where there are none. */
function clerkMarkers(): readonly string[] {
  try {
    return document.cookie.split("; ").flatMap((entry) => {
      const eq = entry.indexOf("=");
      if (eq === -1) return [];
      const name = entry.slice(0, eq);
      return name === "__client_uat" || name.startsWith("__client_uat_") ? [entry.slice(eq + 1)] : [];
    });
  } catch {
    // Cookie access can throw in sandboxed/embedded documents; treat as
    // "no session" so the guest fast path stays intact.
    return [];
  }
}
