// ---------------------------------------------------------------------------
// A page left on purpose. Every way out (leave-device.ts) says so while its
// sign-out goes, so what holds the page against a reload (the Proposals desk's
// unsaved words, proposal-memory.ts, and the other desks', desk-words.ts)
// stands aside for it rather than ask once the person has already signed out.
// ---------------------------------------------------------------------------

import { useAuthStore } from "../stores/auth-store.js";

let leaving = false;

/** The page is being left on purpose; or, the leaving having failed, it is not. */
export function letPageGo(going: boolean): void {
  leaving = going;
}

export function pageLetGo(): boolean {
  return leaving;
}

/**
 * Has the browser ask before a reload or a closed tab takes words not yet
 * saved. That is while the person is signed in, or while their access is
 * checked (moving between parts of the site checks it again) or could not be,
 * as it will be again. Not once they have signed out, nor while a sign-out
 * leaves the page: Sign Out asks about the words first, and the browser never
 * asks after the person has signed out. Each memory listens with a function
 * of its own, so that one with nothing left does not stop the other's. A
 * sign-in that ended by itself asked nobody, so for what still waits here for
 * whoever typed it (`signedOutToo`: Event details, event-details-kept.ts) the
 * browser asks with nobody signed in as well.
 */
export function holdPage(event: BeforeUnloadEvent, signedOutToo = false): void {
  if (leaving) return;
  const { user, accessStatus } = useAuthStore.getState();
  if (signedOutToo || user !== null || accessStatus === "checking" || accessStatus === "error") event.preventDefault();
}
