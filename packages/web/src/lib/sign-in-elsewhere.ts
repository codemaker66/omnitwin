import { useLayoutEffect } from "react";
import { create } from "zustand";
import { useAuthStore } from "../stores/auth-store.js";
import { hasLikelyClerkSession } from "./clerk-session-hint.js";

// ---------------------------------------------------------------------------
// Signing in again in another tab, for a page that must not be loaded afresh.
//
// Signing in loads the page whole (the sign-in service leaves for the address
// it was given), and what a page keeps in its memory goes with it. So somebody
// whose words wait on this page signs in again in another tab, and comes back.
// The sign-in service tells a browser's other tabs of a sign-out and never of
// a sign-in, so this page asks it: each time it is come back to, and once as
// the waiting begins, for a tab that slept while they signed in again.
//
// Only the sign-in that the words were typed under is taken up here. Anybody
// else who has signed in in the meantime stays where they did so, and this
// page stays as it is: signed out.
// ---------------------------------------------------------------------------

/** A look for a sign-in, from when it is called for until it has its answer; and after that, where it had none. */
export interface SignInLook {
  readonly identity: string;
  /** Made as the waiting began: nobody has been told yet that they are signed out. */
  readonly first: boolean;
  readonly failed: boolean;
  /** When it was called for. */
  readonly since: number;
}

const useLook = create<{ readonly look: SignInLook | null }>(() => ({ look: null }));

/** The look that the bridge to the sign-in service has still to make (ClerkAuthBridge). */
let toMake: SignInLook | null = null;

/** Not for a page out of sight; and the service's own mark in this browser says whether anybody may be signed in at all. */
function lookFor(identity: string, first: boolean): void {
  toMake = document.visibilityState === "visible" && hasLikelyClerkSession() ? { identity, first, failed: false, since: Date.now() } : null;
  useLook.setState({ look: toMake });
  if (toMake !== null) useAuthStore.getState().retryAccess();
}

/** Once the page has said that they are signed out, it goes on saying so while it looks again; not before the first look has ended. */
export function lookAgain(identity: string): void {
  const { look } = useLook.getState();
  lookFor(identity, look !== null && look.first && !look.failed);
}

/** While nobody is signed in here: looks for this sign-in, at once and whenever the page is come back to. Null looks for nobody. */
export function useSignInElsewhere(identity: string | null): void {
  // Before the page is painted, so that it does not first say what the look may take back.
  useLayoutEffect(() => {
    if (identity === null) return;
    // A look can bring the provider, which puts this page up afresh: that look is still to be made, and is enough.
    if (toMake?.identity !== identity) lookFor(identity, true);
    // Out of sight it is told to nobody, and the first look waits until the page is seen.
    let seen = document.visibilityState === "visible";
    const cameBack = (): void => {
      if (document.visibilityState !== "visible") return;
      if (seen) lookAgain(identity);
      else lookFor(identity, true);
      seen = true;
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

/** The look under way, or the last one where it had no answer; null where there is nothing to say of one. */
export function useSignInLook(): SignInLook | null {
  return useLook((state) => state.look);
}

interface Session {
  readonly id: string;
  readonly user: { readonly id: string } | null;
}

/** The sign-in service, as far as this needs it. `useClerk()` gives it. */
export interface SignInService {
  /** "error" once its script has given up loading. */
  readonly status: string;
  readonly client: {
    /** Asks the service again who is signed in in this browser. */
    readonly reload: () => Promise<unknown>;
    readonly signedInSessions: readonly Session[];
  } | undefined;
  readonly setActive: (made: { readonly session: string }) => Promise<unknown>;
}

/** With no connection the service's script gives up without a word: its reload ends well, with whoever it knew of before. */
function needConnection(): void {
  if (!navigator.onLine) throw new Error("This browser has no connection.");
}

/** Makes the look that was called for, and takes up the sign-in if it has been made. */
export async function takeUpSignInElsewhere(service: SignInService): Promise<void> {
  const look = toMake;
  // Not loaded yet: the look is made once it has.
  if (look === null || (service.client === undefined && service.status !== "error")) return;
  toMake = null;
  const end = (as: SignInLook | null): void => { if (useLook.getState().look === look) useLook.setState({ look: as }); };
  try {
    if (service.client === undefined) throw new Error("The sign-in service has not loaded.");
    needConnection();
    await service.client.reload();
    needConnection();
    const made = service.client.signedInSessions.find((session) => session.user?.id === look.identity);
    // Taken up, the page goes until it is known whose it is: nothing more is said on it.
    if (made !== undefined && useAuthStore.getState().accessStatus === "signed_out") await service.setActive({ session: made.id });
    else end(null);
  } catch {
    // Not reached: they are still signed out here, and the page looks again when it is next come back to, or asked to.
    end({ ...look, failed: true });
  }
}
