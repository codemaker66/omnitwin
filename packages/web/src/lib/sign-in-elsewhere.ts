import { useEffect } from "react";
import { useAuthStore } from "../stores/auth-store.js";
import { hasLikelyClerkSession } from "./clerk-session-hint.js";

// ---------------------------------------------------------------------------
// Signing in again in another tab, for a page that must not be loaded afresh.
//
// Signing in loads the page whole (the sign-in service leaves for the address
// it was given), and what a page keeps in its memory goes with it. So somebody
// whose words wait on this page signs in again in another tab, and comes back.
// The sign-in service tells a browser's other tabs of a sign-out and never of
// a sign-in, so this page asks it, each time it is come back to.
//
// Only the sign-in that the words were typed under is taken up here. Anybody
// else who has signed in in the meantime stays where they did so, and this
// page stays as it is: signed out.
// ---------------------------------------------------------------------------

/** The sign-in to look for, until the bridge to the sign-in service has asked (ClerkAuthBridge). */
let lookingFor: string | null = null;

/** While nobody is signed in here: looks for this sign-in whenever the page is come back to. Null looks for nobody. */
export function useSignInElsewhere(identity: string | null): void {
  useEffect(() => {
    if (identity === null) return;
    const cameBack = (): void => {
      // The service's own mark in this browser says whether anybody may be signed in at all.
      if (document.visibilityState !== "visible" || !hasLikelyClerkSession()) return;
      lookingFor = identity;
      useAuthStore.getState().retryAccess();
    };
    window.addEventListener("focus", cameBack);
    window.addEventListener("online", cameBack);
    document.addEventListener("visibilitychange", cameBack);
    return () => {
      window.removeEventListener("focus", cameBack);
      window.removeEventListener("online", cameBack);
      document.removeEventListener("visibilitychange", cameBack);
    };
  }, [identity]);
}

interface Session {
  readonly id: string;
  readonly user: { readonly id: string } | null;
}

/** The sign-in service, as far as this needs it. `useClerk()` gives it. */
export interface SignInService {
  readonly client: {
    /** Asks the service again who is signed in in this browser. */
    readonly reload: () => Promise<unknown>;
    readonly signedInSessions: readonly Session[];
  } | undefined;
  readonly setActive: (made: { readonly session: string }) => Promise<unknown>;
}

/** Takes up the sign-in looked for, if it has been made. One look for each time the page is come back to. */
export async function takeUpSignInElsewhere(service: SignInService): Promise<void> {
  const identity = lookingFor;
  lookingFor = null;
  if (identity === null || service.client === undefined) return;
  try {
    await service.client.reload();
    const made = service.client.signedInSessions.find((session) => session.user?.id === identity);
    if (made !== undefined && useAuthStore.getState().accessStatus === "signed_out") await service.setActive({ session: made.id });
  } catch {
    // Not reached: the page still says that they are signed out, and looks again when it is next come back to.
  }
}
