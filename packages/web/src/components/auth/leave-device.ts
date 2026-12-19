import { forgetPushAlertsThen } from "../../lib/push-alerts.js";
import type { AskBeforeSignOut } from "../dashboard/staff-shell.js";

// ---------------------------------------------------------------------------
// The one way a signed-in person leaves this device. The staff header's Sign
// Out, a refusal's "Use another account" and the access card's all go through
// here, so what a sign-out takes off a shared screen is decided in one place:
//
//   1. `askFirst` asks about what the person would lose, and removes what is
//      kept here under their name: layout changes kept on the device and the
//      change record's set-aside entries (sign-out-layouts.tsx) and, inside
//      the staff shell, proposal words and an unfinished stock correction.
//   2. This device's alerts are forgotten, on the server and in the browser
//      (lib/push-alerts.ts), while the person's token still works.
//   3. Only then does `signOut` run.
//
// A way out that skipped this left the next person at the same desk shown
// alerts meant for the last one.
// ---------------------------------------------------------------------------

export interface LeavingThisDevice {
  /** Asks first and removes what is kept here. Left out where no person has
   *  been confirmed, so nothing is kept under a name to ask about. */
  readonly askFirst?: AskBeforeSignOut;
  /** The person is going: nothing more will be asked of them. */
  readonly onLeaving?: () => void;
  /** Signs the account out, once this device holds nothing of theirs. */
  readonly signOut: () => void;
}

function atOnce(leave: () => void): void { leave(); }

export function leaveThisDevice({ askFirst = atOnce, onLeaving, signOut }: LeavingThisDevice): void {
  askFirst(() => {
    onLeaving?.();
    forgetPushAlertsThen(signOut);
  });
}
