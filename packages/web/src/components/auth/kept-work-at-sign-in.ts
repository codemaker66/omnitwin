import { useEffect, useRef } from "react";
import { deviceKeepsEventDayWork } from "../../lib/event-day-kept.js";
import type { KeptKind } from "../../lib/send-kept-work.js";
import { loadOptional } from "../../route-error-boundary.js";
import { useAuthStore } from "../../stores/auth-store.js";

// ---------------------------------------------------------------------------
// What a person left on this device goes when they sign in here, whichever
// staff page that lands them on. Each page sends its own by itself, and only
// while it is open: the event-day board its tasks and issues, the Day Board
// its facts, the steps on requests and every sheet's checks, the setup sheet
// every sheet's checks too. A
// hallkeeper lands on the Day Board, and a task of theirs would wait there
// unseen. So the staff shell and the setup sheet try the rest once, as the
// person becomes known, and what was pressed on a night with it, whichever page
// that is: a manager who closed one lands on the dashboard. What the server
// does not take stays for the page it belongs to, which tells its author what
// became of it.
// ---------------------------------------------------------------------------

const BOARD: readonly KeptKind[] = ["task_status", "issue_create"];
const DAY_BOARD: readonly KeptKind[] = ["observation_record", "request_step", "check"];
const NOTHING: readonly KeptKind[] = [];
/** The setup sheet sends the checks of every sheet as it opens. */
export const SENT_BY_THE_SHEET: readonly KeptKind[] = ["check"];

/** What the staff page at an address sends by itself as it opens. */
export function sentByStaffPage(pathname: string): readonly KeptKind[] {
  if (pathname.startsWith("/ops/events/")) return BOARD;
  // The header's Hallkeeper link is on its way to the Day Board.
  return /^\/hallkeeper(?:\/today)?\/?$/u.test(pathname) ? DAY_BOARD : NOTHING;
}

/** Tries once, for each person who becomes known here, to send what waits on
 *  this device under their name. What the open page sends by itself
 *  (`sentHere`) is left to it, so that nothing goes twice. */
export function useKeptWorkAtSignIn(sentHere: readonly KeptKind[]): void {
  const person = useAuthStore((state) => state.user?.id ?? null);
  const triedFor = useRef<string | null>(null);
  useEffect(() => {
    if (triedFor.current === person) return;
    triedFor.current = person;
    // A browser that keeps nothing between visits has nothing waiting.
    if (person === null || !deviceKeepsEventDayWork()) return;
    // The code that sends is read only then: every staff page loads this file.
    // Where it does not load, the page stays as it is, with what the person has
    // begun to write: what waits still waits.
    void loadOptional(() => import("../../lib/send-kept-work.js")).then((code) => code.sendKeptWork(person, sentHere)).catch(() => undefined);
  }, [person, sentHere]);
}
