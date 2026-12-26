import { whoseWork } from "./kept-work.js";
import type { QueuedProgressOp } from "./progress-sync-queue.js";

// ---------------------------------------------------------------------------
// kept-ticks — what becomes of the sheet's ticks that wait on this device
//
// A tick has no time of its own on the server: the row's check is stamped as
// it arrives, a check of a checked row writes nothing, and a clearing deletes
// whoever's check stands there. So a tick that waited must be judged here
// before it goes, against the check the server holds now:
//
//   - A clearing tapped BEFORE the row was last checked would undo somebody's
//     later work. It is not sent; its author is told.
//   - A tick tapped more than twelve hours ago may be of another day's set.
//     It is not sent by itself; its author is asked on the sheet.
//   - A clearing tapped within a few minutes of the check may be before or
//     after it, since two clocks are compared. Its author is asked too, unless
//     the check is the very one the sheet showed when it was cleared.
//
// Everything here is pure: the sheet (pages/HallkeeperPage.tsx) and the
// question before sign-out (lib/send-kept-work.ts) read one judgement.
// ---------------------------------------------------------------------------

/** A tick older than this is asked about, never sent by itself. */
export const ASK_AFTER_MS = 12 * 60 * 60 * 1000;
/** Two clocks this close cannot say which of two things came first. */
export const CLOCKS_APART_MS = 5 * 60 * 1000;
/** A check made here is known by when its answer came, until the sheet is read
 *  again: this close to the server's own time for it, it is the same check. */
const ANSWER_CAME_WITHIN_MS = 10 * 1000;

export type TickVerdict =
  /** The sheet says so already: the tick adds nothing. */
  | "same"
  /** It goes. */
  | "send"
  /** Its author is asked first. */
  | "ask"
  /** The row was checked after it was cleared here: it never goes. */
  | "overtaken";

/** When a tick was tapped, by the best clock its row has. */
export function tappedWhen(op: QueuedProgressOp): string {
  return op.tappedAt ?? op.queuedAt;
}

/** Whether the check the server holds is the one that was on the sheet when it
 *  was cleared here, so nobody has touched the row since. */
function clearsThatCheck(op: QueuedProgressOp, checkedAt: string): boolean {
  if (op.against === undefined) return false;
  if (op.against === checkedAt) return true;
  const theirs = Date.parse(checkedAt);
  return Math.abs(Date.parse(op.against) - theirs) <= ANSWER_CAME_WITHIN_MS && theirs < Date.parse(tappedWhen(op));
}

/** What becomes of a kept tick. `checkedAt` is the server's time of the row's
 *  check, or undefined when the row is not checked there. */
export function judgeKeptTick(op: QueuedProgressOp, checkedAt: string | undefined, nowMs: number): TickVerdict {
  if (op.desiredChecked === (checkedAt !== undefined)) return "same";
  const tapped = Date.parse(tappedWhen(op));
  if (checkedAt !== undefined && !clearsThatCheck(op, checkedAt)) {
    const after = Date.parse(checkedAt) - tapped;
    if (after > CLOCKS_APART_MS) return "overtaken";
    if (after >= -CLOCKS_APART_MS) return "ask";
  }
  return nowMs - tapped > ASK_AFTER_MS ? "ask" : "send";
}

/** The ticks that wait on this device, as the open sheet tells them to the
 *  person signed in. */
export interface KeptTicks {
  /** Theirs, on this sheet, and on their way: drawn, and counted. */
  readonly mine: readonly QueuedProgressOp[];
  /** Theirs, on this sheet, and asked about: neither drawn nor counted. */
  readonly asks: readonly QueuedProgressOp[];
  /** Theirs, on another sheet, and asked about there. */
  readonly asksElsewhere: readonly QueuedProgressOp[];
  /** Another person's, on this sheet. */
  readonly colleagues: readonly QueuedProgressOp[];
  /** On this sheet, with nobody's name. */
  readonly nobodys: readonly QueuedProgressOp[];
  /** Another person's or nobody's, on another sheet of this person's venue. */
  readonly otherSheets: readonly QueuedProgressOp[];
  /** Whether work of another venue waits. */
  readonly anotherVenue: boolean;
  /** Not theirs, on this sheet, and said by the sheet already: they add
   *  nothing, and go without a word. */
  readonly said: readonly QueuedProgressOp[];
}

/** Sorts the device's ticks for the person signed in. */
export function sortKeptTicks(ops: readonly QueuedProgressOp[], here: {
  readonly personId: string | null;
  /** The venue the person signed in works at. */
  readonly venueId: string | null;
  readonly onSheet: (op: QueuedProgressOp) => boolean;
  /** Whether that sheet is open to them: its work is then theirs to read. */
  readonly open: boolean;
  /** The server's checks of this sheet, or null while they are not known. */
  readonly checkedAt: Readonly<Record<string, string>> | null;
  /** Whether a sync found that a tick of another sheet has to be asked about. */
  readonly askedElsewhere: (op: QueuedProgressOp) => boolean;
  readonly nowMs: number;
}): KeptTicks {
  const sorted = {
    mine: [] as QueuedProgressOp[], asks: [] as QueuedProgressOp[], asksElsewhere: [] as QueuedProgressOp[],
    colleagues: [] as QueuedProgressOp[], nobodys: [] as QueuedProgressOp[], otherSheets: [] as QueuedProgressOp[],
    anotherVenue: false, said: [] as QueuedProgressOp[],
  };
  if (here.personId === null) return sorted;
  for (const op of ops) {
    const thisSheet = here.onSheet(op);
    const whose = whoseWork(op, here.personId, (thisSheet && here.open) || (op.venueId !== undefined && op.venueId === here.venueId));
    if (whose === "mine") {
      if (!thisSheet) {
        if (here.askedElsewhere(op)) sorted.asksElsewhere.push(op);
      } else if (here.checkedAt !== null && judgeKeptTick(op, here.checkedAt[op.rowKey], here.nowMs) === "ask") sorted.asks.push(op);
      else sorted.mine.push(op);
    } else if (whose === "elsewhere") {
      // From before ticks kept their venue: told only where the sheet is open.
      if (op.venueId !== undefined) sorted.anotherVenue = true;
    } else if (!thisSheet) sorted.otherSheets.push(op);
    else if (here.checkedAt !== null && judgeKeptTick(op, here.checkedAt[op.rowKey], here.nowMs) === "same") sorted.said.push(op);
    else if (whose === "nobody") sorted.nobodys.push(op);
    else sorted.colleagues.push(op);
  }
  return sorted;
}
