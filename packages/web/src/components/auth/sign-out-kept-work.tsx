import { useCallback, useRef, useState, type ReactElement } from "react";
import { createPortal } from "react-dom";
import { ConfirmModal } from "../shared/ConfirmModal.js";
import { answeredWithin, DEVICE_WAIT_BEFORE_SENDING_MS } from "../../lib/device-answer.js";
import { deviceKeepsEventDayWork } from "../../lib/event-day-kept.js";
import { listPendingEventDayOps } from "../../lib/event-day-offline-queue.js";
import { isTheirs } from "../../lib/kept-work.js";
import { listPendingProgress } from "../../lib/progress-sync-queue.js";
import { countRefusedOf } from "../../lib/refused-work.js";
import { loadOptional } from "../../route-error-boundary.js";

// ---------------------------------------------------------------------------
// Work done with no connection waits on this device under the name of the
// person who did it, and is sent only while they are signed in here
// (lib/kept-work.ts). Whoever signs out with some of it still waiting is told
// how much, and that it goes when they sign in here again, and can have it
// tried once more now. Nothing here holds the sign-out up: a device that does
// not say in a second what it holds is not waited for, and Sign out stays
// there while a try is on its way.
// ---------------------------------------------------------------------------

/** How long one more try is waited for before what is left is counted. */
export const KEPT_WORK_TRY_MS = 15_000;

interface KeptCount {
  readonly changes: number;
  /** Whether checks on a setup sheet are among them: an old one is asked about. */
  readonly checks: boolean;
}

interface Asking {
  readonly person: string;
  readonly signOut: () => void;
  readonly kept: KeptCount;
  readonly trying: boolean;
  /** A try has ended, and these are what it could not send. */
  readonly tried: boolean;
  /** Once nothing waits after a try: how many of theirs the server refused
   *  for good, now or before, and a page keeps set aside here. */
  readonly refused: number;
}

async function keptWorkOf(person: string): Promise<KeptCount> {
  const [ops, ticks] = await Promise.all([listPendingEventDayOps(), listPendingProgress()]);
  const checks = ticks.filter((op) => isTheirs(op, person)).length;
  return { changes: ops.filter((op) => isTheirs(op, person)).length + checks, checks: checks > 0 };
}

function stillWaits({ changes, checks }: KeptCount): string {
  const waits = changes === 1
    ? "One change you made on this device has not been sent. It stays here under your name, and is sent when you sign in here again."
    : `${String(changes)} changes you made on this device have not been sent. They stay here under your name, and are sent when you sign in here again.`;
  return checks ? `${waits} A check on a setup sheet that is over twelve hours old by then is asked about on its sheet first.` : waits;
}

function nothingWaits(refused: number): string {
  const nothing = "Nothing you did on this device is waiting to be sent.";
  if (refused === 0) return nothing;
  return refused === 1
    ? `${nothing} One change of yours was not recorded. It is named on the page you made it on, to copy or discard.`
    : `${nothing} ${String(refused)} changes of yours were not recorded. They are named on the pages you made them on, to copy or discard.`;
}

/** `askFirst` signs out at once when nothing of this person's waits on the
 *  device, or once they choose to go; `question` is the dialog to show
 *  meanwhile. Staying, focus goes back to the control signed out from, as the
 *  dialog hands it back; `onStay` gives it a place when that control has gone
 *  from sight. */
export function useSignOutKeptWork(person: string | null, onStay: () => void): {
  readonly askFirst: (signOut: () => void) => void;
  readonly question: ReactElement | null;
} {
  const [asking, setAsking] = useState<Asking | null>(null);
  const counting = useRef(false);
  const askFirst = useCallback((signOut: () => void): void => {
    // A browser that keeps nothing between visits has nothing waiting.
    if (person === null || !deviceKeepsEventDayWork()) {
      signOut();
      return;
    }
    if (counting.current) return;
    counting.current = true;
    void answeredWithin(keptWorkOf(person).catch(() => null), DEVICE_WAIT_BEFORE_SENDING_MS).then((device) => {
      counting.current = false;
      const kept = device.answered ? device.value : null;
      if (kept === null || kept.changes === 0) signOut();
      else setAsking({ person, signOut, kept, trying: false, tried: false, refused: 0 });
    });
  }, [person]);
  const stay = (): void => {
    setAsking(null);
    // Once the dialog has gone and handed focus back.
    requestAnimationFrame(() => {
      const active = document.activeElement;
      if (active === null || active === document.body || active.closest("[hidden]") !== null) onStay();
    });
  };
  const tryNow = (now: Asking): void => {
    if (now.trying) return;
    setAsking({ ...now, trying: true, tried: false });
    // The code that sends is read only when it is asked for: every staff page
    // loads this file.
    const tried = loadOptional(() => import("../../lib/send-kept-work.js")).then((code) => code.sendKeptWork(now.person)).catch(() => undefined);
    void answeredWithin(tried, KEPT_WORK_TRY_MS)
      .then(() => answeredWithin(keptWorkOf(now.person).catch(() => now.kept), DEVICE_WAIT_BEFORE_SENDING_MS))
      .then(async (device) => {
        const kept = device.answered ? device.value : now.kept;
        // An empty queue is not all sent: a refused change is set aside, and
        // only then leaves the queue. So the queue is read first.
        const aside = kept.changes > 0 ? null
          : await answeredWithin(countRefusedOf(now.person).catch(() => 0), DEVICE_WAIT_BEFORE_SENDING_MS);
        const refused = aside?.answered === true ? aside.value : 0;
        setAsking((current) => (current === null ? null : { ...current, kept, trying: false, tried: true, refused }));
      });
  };
  // Somebody else's sign-in has taken the page: the question was not theirs.
  if (asking === null || asking.person !== person) return { askFirst, question: null };
  const noneWaits = asking.kept.changes === 0;
  const question = createPortal(
    // A dialog of its own once none waits: it takes the keyboard from the
    // button that has gone, and a screen reader reads it as it opens.
    <ConfirmModal
      key={noneWaits ? "none" : "waiting"}
      title={noneWaits ? "Sign out?" : "Sign out with work not sent yet?"}
      message={noneWaits ? nothingWaits(asking.refused) : stillWaits(asking.kept)}
      errorMessage={asking.tried && !noneWaits
        ? "Not everything could be sent just now. Nothing is lost: try again, or sign out and sign in here later." : null}
      confirmLabel="Sign out"
      confirmColor="var(--vv-forest)"
      cancelLabel="Stay signed in"
      alternative={noneWaits ? undefined : { label: asking.trying ? "Sending…" : "Try sending now", busy: asking.trying, onPress: () => { tryNow(asking); } }}
      onCancel={stay}
      onConfirm={() => { setAsking(null); asking.signOut(); }}
    />,
    document.body,
  );
  return { askFirst, question };
}
