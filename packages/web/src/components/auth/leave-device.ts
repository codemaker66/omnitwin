import { forgetPushAlertsThen } from "../../lib/push-alerts.js";
import type { AskBeforeSignOut } from "../dashboard/staff-shell.js";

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
//   2. This device's alerts are forgotten in the browser, and on the server
//      when the device is saved against the person leaving (lib/push-alerts.ts),
//      while the person's token still works.
//   3. Only then does `signOut` run.
//
// A way out that skipped this left the next person at the same desk shown
// alerts meant for the last one.
// ---------------------------------------------------------------------------

export interface LeavingThisDevice {
  /** Asks first and removes what is kept here; with nobody to ask for, or
   *  nothing kept, it leaves at once. */
  readonly askFirst: AskBeforeSignOut;
  /** The person is going: nothing more will be asked of them. */
  readonly onLeaving?: () => void;
  /** Signs the account out, once this device holds nothing of theirs. */
  readonly signOut: () => void;
}

export function leaveThisDevice({ askFirst, onLeaving, signOut }: LeavingThisDevice): void {
  askFirst(() => {
    onLeaving?.();
    forgetPushAlertsThen(signOut);
  });
}
