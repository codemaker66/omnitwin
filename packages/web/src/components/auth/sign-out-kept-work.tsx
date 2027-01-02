import { useCallback, useRef, useState, type ReactElement } from "react";
import { createPortal } from "react-dom";
import { ConfirmModal } from "../shared/ConfirmModal.js";
import { answeredWithin, DEVICE_WAIT_BEFORE_SENDING_MS } from "../../lib/device-answer.js";
import { correctedNowMs } from "../../lib/clock-offset.js";
import { deviceKeepsEventDayWork } from "../../lib/event-day-kept.js";
import { listPendingEventDayOps } from "../../lib/event-day-offline-queue.js";
import { tappedWhen, waitsForItsSheet } from "../../lib/kept-ticks.js";
import { doneWhen, isTheirs } from "../../lib/kept-work.js";
import { isLeftForItsSheet, listPendingProgress, sheetOf, type QueuedProgressOp } from "../../lib/progress-sync-queue.js";
import { countRefusedOf } from "../../lib/refused-work.js";
import { recallShownScope } from "../../lib/sheet-scope-memory.js";
import { loadOptional } from "../../route-error-boundary.js";

// ---------------------------------------------------------------------------
// Work done with no connection waits on this device under the name of the
// person who did it, and is sent only while they are signed in here
// (lib/kept-work.ts). Whoever signs out with some of it still waiting is told
// how much, and that it goes when they sign in here again, and can have it
// tried once more now. A check on a setup sheet may not go: what became of its
// row since, only the server knows, and it is not asked here. One that is known
// to wait for its author's word is counted apart, with the way to its sheet.
// Nothing here holds the sign-out up: a device that does not say in a second
// what it holds is not waited for, and Sign out stays there while a try is on
// its way.
// ---------------------------------------------------------------------------

/** How long one more try is waited for before what is left is counted. */
export const KEPT_WORK_TRY_MS = 15_000;

interface KeptCount {
  /** Those that go when this person signs in here again. */
  readonly changes: number;
  /** Checks and clearings on setup sheets that may go then. */
  readonly checks: number;
  /** Those that do not, and are answered on their sheets; the last one first. */
  readonly onTheirSheets: readonly QueuedProgressOp[];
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
  const theirs = ticks.filter((op) => isTheirs(op, person));
  const onTheirSheets = theirs.filter((op) => waitsForItsSheet(op, {
    left: isLeftForItsSheet(op), place: recallShownScope(op.configId, op.eventId ?? null)?.scope, nowMs: correctedNowMs(),
  })).sort((a, b) => tappedWhen(b).localeCompare(tappedWhen(a)));
  return { changes: ops.filter((op) => isTheirs(op, person)).length, checks: theirs.length - onTheirSheets.length, onTheirSheets };
}

const mayGo = ({ changes, checks }: KeptCount): boolean => changes + checks > 0;
const nothingLeft = (kept: KeptCount): boolean => !mayGo(kept) && kept.onTheirSheets.length === 0;

/** What waits, a paragraph for each kind. */
function stillWaits({ changes, checks, onTheirSheets: { length: asked } }: KeptCount): string {
  return [
    changes === 0 ? null : changes === 1
      ? "One change you made on this device has not been sent. It stays here under your name, and is sent when you sign in here again."
      : `${String(changes)} changes you made on this device have not been sent. They stay here under your name, and are sent when you sign in here again.`,
    checks === 0 ? null : checks === 1
      ? "One change you made to a setup sheet has not been sent. It stays here under your name. When you sign in here again it is sent, unless its row has changed since, its sheet is for another event or it is over twelve hours old. If so, its sheet shows where it stands."
      : `${String(checks)} changes you made to setup sheets have not been sent. They stay here under your name. When you sign in here again each is sent, unless its row has changed since, its sheet is for another event or it is over twelve hours old. If so, its sheet shows where it stands.`,
    asked === 0 ? null : asked === 1
      ? "One change you made to a setup sheet waits on this device for your word: it is not sent by itself. Open its sheet to save it or remove it."
      : `${String(asked)} changes you made to setup sheets wait on this device for your word: they are not sent by themselves. Open each sheet to save them or remove them.`,
  ].filter((line) => line !== null).join("\n\n");
}

/** The way to each sheet that waits for their word. The device keeps neither
 *  the sheet's name nor its event's: it says the row and when it was pressed. */
function sheetsToOpen(asked: readonly QueuedProgressOp[]): readonly { readonly to: string; readonly label: string }[] {
  return asked.filter((op, index) => asked.findIndex((other) => sheetOf(other) === sheetOf(op)) === index).map((last) => {
    const more = asked.filter((op) => sheetOf(op) === sheetOf(last)).length - 1;
    const when = doneWhen(tappedWhen(last), correctedNowMs(), "Europe/London");
    return {
      to: sheetOf(last),
      label: `Open the sheet with “${last.rowKey.split("|")[2] ?? last.rowKey}”, ${last.desiredChecked ? "checked" : "cleared"} ${when}${more === 0 ? "" : `, and ${String(more)} more`}`,
    };
  });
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
 *  from sight. `onOpen` goes to a page of the site, still signed in. */
export function useSignOutKeptWork(person: string | null, onStay: () => void, onOpen: (address: string) => void): {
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
      if (kept === null || nothingLeft(kept)) signOut();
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
        const aside = !nothingLeft(kept) ? null
          : await answeredWithin(countRefusedOf(now.person).catch(() => 0), DEVICE_WAIT_BEFORE_SENDING_MS);
        const refused = aside?.answered === true ? aside.value : 0;
        setAsking((current) => (current === null ? null : { ...current, kept, trying: false, tried: true, refused }));
      });
  };
  // Somebody else's sign-in has taken the page: the question was not theirs.
  if (asking === null || asking.person !== person) return { askFirst, question: null };
  const noneWaits = nothingLeft(asking.kept);
  // One that waits for their word alone is not tried: it would stay as it is.
  const canTry = mayGo(asking.kept);
  const question = createPortal(
    // A dialog of its own once none waits, or none that a try can send: it
    // takes the keyboard from the button that has gone, and a screen reader
    // reads it as it opens.
    <ConfirmModal
      key={noneWaits ? "none" : canTry ? "waiting" : "their word"}
      title={noneWaits ? "Sign out?" : "Sign out with work not sent yet?"}
      message={noneWaits ? nothingWaits(asking.refused) : stillWaits(asking.kept)}
      errorMessage={asking.tried && !noneWaits
        ? `Not everything could be sent just now. Nothing is lost: ${canTry ? "try again, or sign out and sign in here later" : "what is left stays here until you open its sheet"}.` : null}
      ways={sheetsToOpen(asking.kept.onTheirSheets).map(({ to, label }) => ({ key: to, label, onPress: () => { setAsking(null); onOpen(to); } }))}
      confirmLabel="Sign out"
      confirmColor="var(--vv-forest)"
      cancelLabel="Stay signed in"
      alternative={!canTry ? undefined : { label: asking.trying ? "Sending…" : "Try sending now", busy: asking.trying, onPress: () => { tryNow(asking); } }}
      onCancel={stay}
      onConfirm={() => { setAsking(null); asking.signOut(); }}
    />,
    document.body,
  );
  return { askFirst, question };
}
