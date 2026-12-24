import { answeredWithin } from "../../lib/device-answer.js";
import { letPageGo } from "../../lib/page-leave.js";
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
//   3. Only then does `signOut` run: at the sign-in provider first, and on this
//      page once the provider has done it (`signOutHere`, below).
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

/** What a way out says when the sign-out was refused, or gave no answer in
 *  time: nobody can tell from here whether the session is over. */
export const SIGN_OUT_UNFINISHED = "Sign out did not finish, so you may still be signed in here. Please try again.";

/** The longest a way out waits for the sign-in provider before it says so and
 *  is offered again. */
export const SIGN_OUT_WAIT_MS = 15_000;

/** The sign-in provider, as far as a sign-out needs it. `useClerk()` gives it,
 *  and it is handed over whole: what it answers changes as it goes. */
export interface SignInProvider {
  /** This browser's sessions there; nothing until the provider's script has loaded. */
  readonly client: {
    readonly removeSessions: () => Promise<unknown>;
    /** Those that still stand, as the provider last answered. */
    readonly signedInSessions: readonly unknown[];
  } | undefined;
  readonly setActive: (nobody: { readonly session: null }) => Promise<unknown>;
}

interface SigningOutHere {
  readonly provider: SignInProvider;
  /** Where the page goes once the person is out, by a full page load. */
  readonly next: string;
  /** Forgets the person on this page. Left out by the access card, which stands
   *  in front of the page until the next one is there. */
  readonly onThisPage?: () => void;
}

/** Asks the provider to end this browser's sessions, and does nothing else.
 *  Without a connection its script answers as if it had asked, and leaves its
 *  list of sessions as it was: any answer from the provider empties that list. */
async function endSessions({ client }: SignInProvider): Promise<void> {
  if (client === undefined) throw new Error("The sign-in provider has not loaded.");
  await client.removeSessions();
  if (client.signedInSessions.length > 0) throw new Error("The provider was not asked: the session still stands.");
}

/** The provider's script tells the browser's other tabs of a sign-out only from
 *  its own `signOut`, on this channel; each then asks the provider and signs
 *  itself out. Should the script stop listening here, or the browser have no
 *  such channel, a tab learns of it when it next asks, as it does on focus. */
function tellOtherTabs(): void {
  try {
    const tabs = new BroadcastChannel("clerk");
    tabs.postMessage({ type: "signout" });
    tabs.close();
  } catch {
    // No such channel in this browser.
  }
}

/** The sessions are over: the person goes from this page, and the page goes. */
async function goSignedOut({ provider, next, onThisPage }: SigningOutHere): Promise<void> {
  if (onThisPage !== undefined) {
    // The provider's script still has the person until it is told. Forgetting
    // them here leads to the sign-in page, which would begin to check them again.
    try { await provider.setActive({ session: null }); } catch { /* The sessions are over all the same. */ }
    onThisPage();
  }
  tellOtherTabs();
  // Going back can bring this page as it stood, and the person with it: it is read afresh instead.
  window.addEventListener("pageshow", (event) => { if (event.persisted) window.location.reload(); });
  window.location.assign(next);
}

/**
 * Signs the account out at the provider, then on this page, and leaves by a
 * full page load. True once it is done; false when it was refused or gave no
 * answer in time, and the caller then says SIGN_OUT_UNFINISHED and offers its
 * way out again.
 *
 * The provider comes first. Forgotten here first, the page went to the
 * sign-in page at once, and with it whatever would have said that the
 * provider had failed; the session was still there, so the person was let
 * straight back in, having been told nothing, and may have walked away from a
 * shared desk believing they were out.
 *
 * It is asked by its request alone, and not by its script's own `signOut`: that
 * one lets go of the person before it asks and does not take them back when the
 * request fails, so the page turned into "Checking access…" at the press, and
 * the button and the words that say it failed went with it.
 *
 * While it goes, the page is being left on purpose (page-leave.ts): the
 * browser must not ask about words the person has already been asked about.
 */
export async function signOutHere(out: SigningOutHere): Promise<boolean> {
  const leaving = signInNow();
  const finish = async (): Promise<void> => {
    letPageGo(true);
    // The provider's answer can reach the page's own sign-in first, which is then
    // nobody's; one that is somebody else's by now is left alone.
    const now = signInNow();
    if (now === null || now === leaving) await goSignedOut(out);
    // Nobody signed in holds no page, and whoever has signed in since, or signs
    // in next, must be able to.
    if (signInNow() === null || signInNow() !== leaving) letPageGo(false);
  };
  letPageGo(true);
  const ended = endSessions(out.provider);
  try {
    if (!(await answeredWithin(ended, SIGN_OUT_WAIT_MS)).answered) {
      letPageGo(false);
      // An answer that comes after all signs them out here too, unless somebody
      // else has signed in since. Where it has reached the page's own sign-in
      // first, the person has gone from here already: the other tabs are told.
      void ended.then(async () => {
        const now = signInNow();
        if (now === leaving) await finish();
        else if (now === null) tellOtherTabs();
      }, () => undefined);
      return false;
    }
  } catch {
    letPageGo(false);
    return false;
  }
  await finish();
  return true;
}
