import { useAuthStore } from "../../stores/auth-store.js";

// ---------------------------------------------------------------------------
// The person the API last confirmed in this tab, and for which sign-in.
//
// A check made behind a later page that is refused, or cannot be made, takes
// the person out of the auth store (failAccessCheck) and puts the access card
// in front of them. Layout changes kept on this device are kept under that
// person's id, so the card's way out needs to know who was confirmed a moment
// ago to ask about them (WorkspaceAccessGate.tsx). This remembers it in memory
// only: a sign-out forgets it, another sign-in is never given it, and after a
// reload nobody has been confirmed in this tab.
// ---------------------------------------------------------------------------

interface Confirmed {
  readonly identity: string;
  readonly person: string;
}

let lastConfirmed: Confirmed | null = null;

function remember(state: ReturnType<typeof useAuthStore.getState>): void {
  if (state.accessStatus === "signed_out") {
    lastConfirmed = null;
    return;
  }
  if (state.accessStatus === "ready" && state.user !== null && state.accessIdentity !== null) {
    lastConfirmed = { identity: state.accessIdentity, person: state.user.id };
  }
}

remember(useAuthStore.getState());
useAuthStore.subscribe(remember);

/** The person the API last confirmed in this tab for this sign-in identity;
 *  null when nobody has been, since a sign-out, or for another identity. */
export function personConfirmedHere(identity: string | null): string | null {
  return identity !== null && lastConfirmed !== null && lastConfirmed.identity === identity ? lastConfirmed.person : null;
}
