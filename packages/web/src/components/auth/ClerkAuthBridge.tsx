import { useEffect, useRef } from "react";
import { useUser, useAuth, useClerk } from "@clerk/react";
import { useAuthStore } from "../../stores/auth-store.js";
import { setTokenGetter } from "../../api/auth-bridge.js";
import { getCurrentAuthUser } from "../../api/auth.js";
import { ApiError } from "../../api/client.js";
import { limitReading, untilStopped } from "../../api/reading-limit.js";
import { senderNotChecked } from "../../lib/may-have-landed.js";
import { takeUpSignInElsewhere } from "../../lib/sign-in-elsewhere.js";

/** Has Clerk make a new token. It may ask for that on a line that has died and
 *  wait for good, so this has the limit of a reading (api/reading-limit.ts). */
async function renewToken(getToken: ReturnType<typeof useAuth>["getToken"]): Promise<void> {
  const limit = limitReading(undefined);
  try {
    await untilStopped(getToken({ skipCache: true }), limit.signal);
  } finally {
    limit.end();
  }
}

/** Clerk proves identity; only the API may populate venue and platform access. */
export function ClerkAuthBridge(): null {
  const { isLoaded, isSignedIn, user } = useUser();
  const { getToken } = useAuth();
  // The provider's own script can fail to load (patchy wifi, an outage, a
  // content blocker). It gives up by itself and reports "error"; `isLoaded`
  // then stays false for good. Nobody is signed in on a page whose sign-in
  // could not load, so that reads as signed out: a protected page sends the
  // person to the sign-in page, which says sign-in is unavailable, instead of
  // every page standing at "Checking access…" for ever.
  const clerk = useClerk();
  const signInUnavailable = clerk.status === "error";
  // Asked whenever a request needs to know whose token it would carry: Clerk's
  // own `user` is whoever its session is for at that moment, before any
  // render has told this page of them. Like the getter, it outlives the bridge.
  const liveClerk = useRef(clerk);
  useEffect(() => { liveClerk.current = clerk; });
  const retry = useAuthStore((state) => state.accessRetry);
  const identityId = user?.id;
  const email = user?.primaryEmailAddress?.emailAddress ?? "";

  useEffect(() => {
    let cancelled = false;
    if (!isLoaded && !signInUnavailable) {
      useAuthStore.getState().setLoading(true);
    } else if (isLoaded && isSignedIn) {
      setTokenGetter(getToken, () => liveClerk.current.user?.id ?? null);
      // Each route group mounts its own bridge. A person already confirmed for
      // this same identity stays on the page while /auth/me is asked again
      // behind it; its answer applies a changed role, or a refusal, as a first
      // check's would. Any other identity is checked from nobody.
      useAuthStore.getState().beginAccessCheck(email, identityId ?? null);
      // An explicit retry after email verification must not reuse older JWT claims.
      const request = retry > 0
        ? renewToken(getToken).then(() => cancelled ? null : getCurrentAuthUser())
        : getCurrentAuthUser();
      void request.then((dbUser) => {
        // A confirmation: the same person, field for field, keeps the object
        // held (auth-store.ts, confirmUser); a sign-in reached it from nobody.
        if (!cancelled && dbUser !== null) useAuthStore.getState().confirmUser(dbUser);
      }).catch((error: unknown) => {
        if (cancelled) return;
        const pending = error instanceof ApiError && error.code === "INVITATION_REQUIRED";
        // The API could not ask the sign-in service who this is: signing in again would mend nothing.
        const unasked = senderNotChecked(error);
        useAuthStore.getState().failAccessCheck(
          pending ? "Your account is ready. Venue access is waiting for an invitation."
            : unasked ? "The sign-in service is slow or not answering, so we could not check your venue access. Try again in a moment."
              : "We could not confirm your venue access. Try again, or sign in again if your session has expired.",
          pending,
        );
      });
    } else {
      // Only a sign-out (or a sign-in that cannot load) lets go of the getter.
      setTokenGetter(null);
      useAuthStore.getState().setUser(null);
    }
    // Leaving the getter in place as the bridge unmounts is deliberate. What a
    // page sends as it goes (the planner's last save, the action log behind
    // it) is built after every cleanup of that route change, and the next page
    // may have no sign-in provider at all. Clerk's getToken reads the browser's
    // one live session each time it is called and answers null once nobody is
    // signed in, so it never speaks for a person who has signed out, nor for
    // the last person once another has signed in.
    return () => {
      cancelled = true;
    };
  }, [getToken, isLoaded, isSignedIn, signInUnavailable, identityId, email, retry]);

  // A page that something typed waits on looks for a sign-in made in another tab (sign-in-elsewhere.ts), once the
  // provider's script is there. Only `status` tells of that where somebody signed in on this page and then cancelled
  // the leaving: the script names nobody from then on, and `isLoaded` stays false.
  useEffect(() => {
    if (isSignedIn !== true) void takeUpSignInElsewhere(liveClerk.current);
  }, [isLoaded, isSignedIn, clerk.status, retry]);

  return null;
}
