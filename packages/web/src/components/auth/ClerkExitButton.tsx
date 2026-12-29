import { useContext, useState } from "react";
import { useClerk } from "@clerk/react";
import { useNavigate } from "react-router-dom";
import { useAuthStore } from "../../stores/auth-store.js";
import { ActivityIndicator } from "../shared/Activity.js";
import { SignOutAskContext } from "../dashboard/staff-shell.js";
import { leaveThisDevice, SIGN_OUT_UNFINISHED, signOutHere } from "./leave-device.js";
import { useSignOutKeptWork } from "./sign-out-kept-work.js";
import { useSignOutLayouts } from "./sign-out-layouts.js";

export interface ExitButtonProps {
  readonly onLocalSignOut: () => void;
  /** Where the next person signs in: the sign-in page, with the place to come back to where there is one. */
  readonly next: string;
  readonly className: string;
}

/**
 * The refusal screen's way out of an account signed in through Clerk.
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
export function ClerkExitButton({ onLocalSignOut, next, className }: ExitButtonProps): React.ReactElement {
  const clerk = useClerk();
  // Inside the staff shell its header asks first (staff-shell.ts). Outside it
  // nobody else would, so this exit says what waits here to be sent under the
  // person's name, asks about the layout changes kept on this device for them
  // and takes those off it, as the header's Sign Out does. That code loads
  // with this button, never with the guard. The button stays in sight, so
  // staying needs no other focus.
  const shellAsk = useContext(SignOutAskContext);
  const person = useAuthStore((state) => state.user?.id ?? null);
  const navigate = useNavigate();
  const keptWork = useSignOutKeptWork(shellAsk === null ? person : null, () => undefined, (address) => { void navigate(address); });
  const ownAsk = useSignOutLayouts(shellAsk === null ? person : null, () => undefined);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);

  const finishSignOut = async (): Promise<void> => {
    const out = await signOutHere({ provider: clerk, next, onThisPage: onLocalSignOut });
    if (!out) setSignOutError(SIGN_OUT_UNFINISHED);
    setSigningOut(false);
  };
  const handleSignOut = (): void => {
    if (signingOut) return;
    leaveThisDevice({
      askFirst: shellAsk ?? ((signOut) => { keptWork.askFirst(() => { ownAsk.askFirst(signOut); }); }),
      onLeaving: () => { setSigningOut(true); setSignOutError(null); },
      onOvertaken: () => { setSigningOut(false); },
      signOut: () => { void finishSignOut(); },
    });
  };

  return (
    <>
      <button type="button" className={className} aria-disabled={signingOut} aria-busy={signingOut}
        onClick={handleSignOut}>
        {signingOut && <ActivityIndicator size={18} />}
        {signingOut ? "Signing out…" : "Use another account"}
      </button>
      {signOutError !== null && <p role="alert">{signOutError}</p>}
      {keptWork.question}
      {ownAsk.question}
    </>
  );
}
