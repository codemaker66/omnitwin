import { forgetPushAlertsThen } from "../../lib/push-alerts.js";
import { useAuthStore } from "../../stores/auth-store.js";

// ---------------------------------------------------------------------------
// The one way a signed-in person leaves this device. The staff header's Sign
// Out, a refusal's "Use another account", the access card's and the client
// home's Sign out all go through here, so what a sign-out takes off a shared
// screen is decided in one place:
//
//   1. `askFirst` asks about what the person would lose, and removes what is
//      kept here under their name: layout changes kept on the device and the
//      change record's set-aside entries (sign-out-layouts.tsx) and, inside
//      the staff shell, proposal words and an unfinished stock correction.
//   2. Removal of this device's alerts is attempted in the browser, and on
//      the server when the device is saved against the person leaving
//      (lib/push-alerts.ts), while the person's token still works.
//   3. Only then does `signOut` run.
//
// A way out that skipped this left the next person at the same desk shown
// alerts meant for the last one.
//
// The sign-in is the one in the tab when the press was made. Should another
// sign-in take the tab before this one is gone (from another tab of the same
// browser), nothing more is done for the earlier one: no alert of the new
// person's is touched, the new person is not signed out, and `onOvertaken`
// puts the way out back.
// ---------------------------------------------------------------------------

export interface LeavingThisDevice {
  /** Asks first and removes what is kept here; with nobody to ask for, or
   *  nothing kept, it leaves at once. The staff shell's own question has this
   *  shape (AskBeforeSignOut in staff-shell.ts). It is written out here and
   *  not imported: the planner loads this file, and the guard on who reads
   *  the planner's keys (planner-keyboard-owner.test.ts) follows a type's
   *  import like any other, so that import led its walk into the staff pages. */
  readonly askFirst: (signOut: () => void) => void;
  /** The person is going: nothing more will be asked of them. */
  readonly onLeaving?: () => void;
  /** Signs the account out, once this device holds nothing of theirs. */
  readonly signOut: () => void;
  /** Another sign-in took the tab before the sign-out: undo what `onLeaving`
   *  did, so the page holds and offers its way out again. */
  readonly onOvertaken?: () => void;
}

function signInNow(): string | null {
  return useAuthStore.getState().accessIdentity;
}

export function leaveThisDevice({ askFirst, onLeaving, signOut, onOvertaken }: LeavingThisDevice): void {
  const leaving = signInNow();
  const stillLeaving = (): boolean => signInNow() === leaving;
  askFirst(() => {
    if (!stillLeaving()) {
      onOvertaken?.();
      return;
    }
    onLeaving?.();
    forgetPushAlertsThen(() => {
      if (!stillLeaving()) {
        onOvertaken?.();
        return;
      }
      signOut();
    }, undefined, stillLeaving);
  });
}
