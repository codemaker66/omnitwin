import { useContext, useState } from "react";
import { useClerk } from "@clerk/react";
import { useAuthStore } from "../../stores/auth-store.js";
import { ActivityIndicator } from "../shared/Activity.js";
import { SignOutAskContext } from "../dashboard/staff-shell.js";
import { leaveThisDevice, SIGN_OUT_UNFINISHED, signOutHere } from "./leave-device.js";
import { useSignOutLayouts } from "./sign-out-layouts.js";

export interface ExitButtonProps {
  readonly onLocalSignOut: () => void;
}

/**
 * The refusal screen's way out through Clerk's own sign-out.
 *
 * This lives in its own module on purpose: ProtectedRoute is imported by the
 * router, which every visitor loads, and a static `@clerk/react` import there
 * put the whole Clerk chunk on the front door. ProtectedRoute loads this file
 * only when an access-denied screen is actually shown.
 *
 * Clerk's hook is reached through a component that only mounts when the
 * provider is really there. ClerkRouteProvider returns its children bare under
 * the E2E auth bypass, so calling useClerk() at the guard's level would throw
 * and take the whole refusal screen with it — a guard that renders nothing is
 * worse than the dead end it was meant to fix.
 *
 * It leaves the device as the staff header's Sign Out does (leave-device.ts):
 * asked first, this device's alerts forgotten, and only then signed out, so
 * the next person at the same screen is shown nothing meant for this one.
 */
export function ClerkExitButton({ onLocalSignOut }: ExitButtonProps): React.ReactElement {
  const { signOut } = useClerk();
  // Inside the staff shell its header asks first (staff-shell.ts). Outside it
  // nobody else would, so this exit asks about the layout changes kept on this
  // device for the person and takes them off it, as the header's Sign Out and
  // the client's own home do. That code loads with this button, never with
  // the guard. The button stays in sight, so staying needs no other focus.
  const shellAsk = useContext(SignOutAskContext);
  const person = useAuthStore((state) => state.user?.id ?? null);
  const ownAsk = useSignOutLayouts(shellAsk === null ? person : null, () => undefined);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);

  const finishSignOut = async (): Promise<void> => {
    const out = await signOutHere({ atProvider: () => signOut({ redirectUrl: "/login" }), onThisPage: onLocalSignOut });
    if (!out) setSignOutError(SIGN_OUT_UNFINISHED);
    setSigningOut(false);
  };
  const handleSignOut = (): void => {
    if (signingOut) return;
    leaveThisDevice({
      askFirst: shellAsk ?? ownAsk.askFirst,
      onLeaving: () => { setSigningOut(true); setSignOutError(null); },
      onOvertaken: () => { setSigningOut(false); },
      signOut: () => { void finishSignOut(); },
    });
  };

  return (
    <>
      <button type="button" className="vv-button primary" aria-disabled={signingOut} aria-busy={signingOut}
        onClick={handleSignOut}>
        {signingOut && <ActivityIndicator size={18} />}
        {signingOut ? "Signing out…" : "Use another account"}
      </button>
      {signOutError !== null && <p role="alert">{signOutError}</p>}
      {ownAsk.question}
    </>
  );
}
