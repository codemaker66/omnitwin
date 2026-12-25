import { browserDevice, type StorageWindow } from "./browser/device.js";
import { heldForPerson as held, removeCleanCopiesOf as removeCleanCopies, type HeldOnDevice } from "./core/records/sign-out.js";

// ---------------------------------------------------------------------------
// For the web application's own sign-out, on a page with no plan open: what its
// warning counts before the act, and what goes with the person. `personId` is
// the sign-in library's id of the one who signs out. Both calls throw where the
// browser gives the page no storage: nobody can say then what is there.
// ---------------------------------------------------------------------------

export type { HeldOnDevice };

/** What this browser holds for the person that is not on the platform, or that nobody can read: a row for each plan and reason. Changes nothing. */
export function heldForPerson(personId: string, page: StorageWindow = window): readonly HeldOnDevice[] {
  return held(browserDevice(page), personId);
}

/** Every copy of theirs with nothing unsent in it goes. `kept` says what stays, and why. */
export function removeCleanCopiesOf(personId: string, page: StorageWindow = window): { readonly removed: number; readonly kept: readonly HeldOnDevice[] } {
  return removeCleanCopies(browserDevice(page), personId);
}
