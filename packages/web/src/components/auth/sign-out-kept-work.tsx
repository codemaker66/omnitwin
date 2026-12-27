import { useCallback, useRef, useState, type ReactElement } from "react";
import { createPortal } from "react-dom";
import { ConfirmModal } from "../shared/ConfirmModal.js";
import { answeredWithin, DEVICE_WAIT_BEFORE_SENDING_MS } from "../../lib/device-answer.js";
import { deviceKeepsEventDayWork } from "../../lib/event-day-kept.js";
import { listPendingEventDayOps } from "../../lib/event-day-offline-queue.js";
import { isTheirs } from "../../lib/kept-work.js";
import { nightWorkOf, nightWorkOnThisPage } from "../../lib/night-kept.js";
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
//
// What was pressed on a night is counted with it (lib/night-kept.ts). A device
// that is full may not have kept some of that: it is on this page only, and the
// question says that it goes with the page. So does one that the venue would
// not take: nothing waits then, and it is asked about all the same.
// ---------------------------------------------------------------------------

/** How long one more try is waited for before what is left is counted. */
export const KEPT_WORK_TRY_MS = 15_000;

interface KeptCount {
  readonly changes: number;
  /** Whether checks on a setup sheet are among them: an old one is asked about. */
  readonly checks: boolean;
  /** How many of them this device could not keep: they go when the page goes. */
  readonly onlyHere: number;
  /** How many beside them the venue would not take on a night and this device could not keep: they wait for nothing, and go when the page goes. */
  readonly refusedHere: number;
  /** Whether the device has said what it holds: without that, only what this page holds is known. */
  readonly heard: boolean;
}

/** Whether a sign-out leaves something unsent, or takes something for good. */
function isAskedAbout({ changes, refusedHere }: KeptCount): boolean {
  return changes + refusedHere > 0;
}

interface Asking {
  readonly person: string;
  readonly signOut: () => void;
  readonly kept: KeptCount;
  readonly trying: boolean;
  /** A try has ended, and these are what it could not send. */
  readonly tried: boolean;
  /** Once nothing waits after a try: how many of theirs the server refused
   *  for good, now or before, and this device keeps set aside. */
  readonly refused: number;
}

async function keptWorkOf(person: string): Promise<KeptCount> {
  const [ops, ticks, nights] = await Promise.all([listPendingEventDayOps(), listPendingProgress(), nightWorkOf(person)]);
  const checks = ticks.filter((op) => isTheirs(op, person)).length;
  return {
    changes: ops.filter((op) => isTheirs(op, person)).length + checks + nights.waiting, checks: checks > 0,
    onlyHere: nights.onlyHere.waiting, refusedHere: nights.onlyHere.refused, heard: true,
  };
}

/** What a sign-out would take, where the device has not said what it holds. */
function onThisPage(person: string): KeptCount {
  const { waiting, refused } = nightWorkOnThisPage(person);
  return { changes: waiting, checks: false, onlyHere: waiting, refusedHere: refused, heard: false };
}

/** How many changes of theirs the server refused for good, or the venue would not take on a night, that this device keeps. */
async function refusedOf(person: string): Promise<number> {
  const [setAside, nights] = await Promise.all([countRefusedOf(person), nightWorkOf(person)]);
  return setAside + nights.refused - nights.onlyHere.refused;
}

/** What a sign-out takes for good: `which` says how many, with its verb. */
function goesWithThePage(which: string, count: number): string {
  return `${which} on this page only: this device could not keep ${count === 1 ? "it, and it is" : "them, and they are"} lost when you sign out.`;
}

/** The refused ones that a sign-out takes; `more` where others that were refused have just been named. */
function refusedGoes(count: number, more: boolean): string {
  const besides = more ? " more" : "";
  return count === 1
    ? `${goesWithThePage(`One${besides} change of yours that was not recorded is`, count)} It can be read on the Day Board first: open the line about the night.`
    : `${goesWithThePage(`${String(count)}${besides} changes of yours that were not recorded are`, count)} They can be read on the Day Board first: open the line about the night.`;
}

function stillWaits({ changes, checks, onlyHere, refusedHere, heard }: KeptCount): string {
  const said = [changes === 1 ? "One change you made on this device has not been sent." : `${String(changes)} changes you made on this device have not been sent.`];
  if (onlyHere > 0) {
    const which = onlyHere < changes ? `${String(onlyHere)} of them ${onlyHere === 1 ? "is" : "are"}` : onlyHere === 1 ? "It is" : "They are";
    said.push(goesWithThePage(which, onlyHere));
  }
  if (onlyHere === 0) said.push(changes === 1 ? "It stays here under your name, and is sent when you sign in here again." : "They stay here under your name, and are sent when you sign in here again.");
  else if (onlyHere < changes) said.push("The rest stays here under your name, and is sent when you sign in here again.");
  if (checks) said.push("A check on a setup sheet that is over twelve hours old by then is asked about on its sheet first.");
  if (refusedHere > 0) said.push(refusedGoes(refusedHere, false));
  if (!heard) said.push("This device does not say whether anything else you did on it is waiting to be sent.");
  return said.join(" ");
}

/** After a try that did not send everything: what helps. Waiting helps what waits, and not what the venue has refused. */
function notAllSent({ onlyHere, refusedHere }: KeptCount): string {
  if (refusedHere > 0) return "Not everything could be sent just now. Try again, or stay signed in and read on the Day Board what was not recorded.";
  return onlyHere > 0
    ? "Not everything could be sent just now. Try again, or stay signed in until nothing waits."
    : "Not everything could be sent just now. Nothing is lost: try again, or sign out and sign in here later.";
}

function nothingWaits(refused: number, { refusedHere, heard }: KeptCount): string {
  const said = [heard ? "Nothing you did on this device is waiting to be sent." : "This device does not say whether anything you did on it is waiting to be sent."];
  if (refused > 0) {
    said.push(refused === 1
      ? "One change of yours was not recorded. It is named on the page you made it on, with what you can do about it."
      : `${String(refused)} changes of yours were not recorded. They are named on the pages you made them on, with what you can do about them.`);
  }
  if (refusedHere > 0) said.push(refusedGoes(refusedHere, refused > 0));
  return said.join(" ");
}

/** `askFirst` signs out at once when nothing of this person's waits on the
 *  device or would be lost with this page, or once they choose to go;
 *  `question` is the dialog to show meanwhile. Staying, focus goes back to the
 *  control signed out from, as the dialog hands it back; `onStay` gives it a
 *  place when that control has gone from sight. */
export function useSignOutKeptWork(person: string | null, onStay: () => void): {
  readonly askFirst: (signOut: () => void) => void;
  readonly question: ReactElement | null;
} {
  const [asking, setAsking] = useState<Asking | null>(null);
  const counting = useRef(false);
  const askFirst = useCallback((signOut: () => void): void => {
    // A browser that keeps nothing between visits has nothing but what this page itself holds.
    if (person === null || (!deviceKeepsEventDayWork() && !isAskedAbout(onThisPage(person)))) {
      signOut();
      return;
    }
    if (counting.current) return;
    counting.current = true;
    void answeredWithin(keptWorkOf(person).catch(() => null), DEVICE_WAIT_BEFORE_SENDING_MS).then((device) => {
      counting.current = false;
      const kept = (device.answered ? device.value : null) ?? onThisPage(person);
      if (!isAskedAbout(kept)) signOut();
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
          : await answeredWithin(refusedOf(now.person).catch(() => 0), DEVICE_WAIT_BEFORE_SENDING_MS);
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
      message={noneWaits ? nothingWaits(asking.refused, asking.kept) : stillWaits(asking.kept)}
      errorMessage={!asking.tried || noneWaits ? null : notAllSent(asking.kept)}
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
