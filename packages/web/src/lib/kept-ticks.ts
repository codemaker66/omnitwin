import { tickStandsFor } from "@omnitwin/types";
import { z } from "zod";
import { whoseWork } from "./kept-work.js";
import type { QueuedProgressOp } from "./progress-sync-queue.js";

// ---------------------------------------------------------------------------
// kept-ticks — what becomes of the sheet's ticks that wait on this device
//
// The server keeps a row's check at the moment it was pressed, however long it
// waited. A check of a checked row writes nothing there, and a clearing deletes
// whoever's check stands. So a tick that waited must be judged here before it
// goes, against the check the server holds now:
//
//   - A clearing goes by itself only where the check is the very one the sheet
//     showed when it was cleared. Tapped BEFORE the row was last checked, it
//     would undo somebody's later work: it is not sent, and its author is told.
//     Tapped after it, or too near it for two clocks to say, it is of a check
//     that its sheet never showed: its author is asked on the sheet.
//   - A clearing that takes back its author's own check while that waits here
//     too has nothing to say to the server: both are settled and nothing is
//     sent, unless that check had reached it and its answer had not come back.
//   - A tick tapped more than twelve hours ago may be of another day's set.
//     It is not sent by itself; its author is asked.
//   - A check of a row that has one already adds nothing, unless that one was
//     given to another number of the row's pieces: it left the row open. Given
//     earlier, it gives way: this check is what sets the row.
//   - Given after this check was pressed, or after the sheet it was made on
//     was read, it stands. The plan changed before one of the two, and the
//     older number may be this one's: it is not sent, and its author is told.
//
// What the reading of the sheet cannot say, the server does when the tick
// arrives: that somebody cleared the row after a check was pressed, or checked
// it after a clearing was (@omnitwin/types TICK_CLEARED_SINCE,
// TICK_CHECKED_SINCE). Such a tick stays here, also one that never waited, and
// its author says whether the row is set (WhyItStays).
//
// Before all that comes whose room it was. A tick pressed for one event is held
// against that event's checks and no other's: where the sheet it was made on
// has gone over to another, it is neither sent nor taken as said there, and its
// author is asked (isForAnotherEvent).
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
  /** It takes back what waited here alone: the server never had it. */
  | "nothing"
  /** It goes. */
  | "send"
  /** Its author is asked first. */
  | "ask"
  /** The row was checked after it was cleared here, or at another number after
   *  this check was pressed or the sheet it was made on was read: it never goes. */
  | "overtaken";

/** When a tick was tapped, by the best clock its row has. */
export function tappedWhen(op: QueuedProgressOp): string {
  return op.tappedAt ?? op.queuedAt;
}

const EventIdSchema = z.uuid();

/**
 * The event a tick was pressed for: the one its sheet's checks counted on then.
 * Null where that was none, and for a sheet opened with no event, whose ticks
 * count wherever the server keeps that sheet's when they arrive.
 *
 * A tick from before ticks kept it is taken to be for the event in its address,
 * the one the sheet was opened for.
 */
export function eventOfPress(op: QueuedProgressOp): string | null {
  if (typeof op.eventId !== "string") return null;
  const event = op.countsOn === undefined ? op.eventId : op.countsOn;
  // A link can carry any text there, which the server passes by.
  return event !== null && EventIdSchema.safeParse(event).success ? event : null;
}

/** Whether a tick was pressed for another event than the one the server keeps
 *  its sheet's checks for now: `place`, null for none, or undefined while it is
 *  not known (an API older than ticks per event does not say). */
export function isForAnotherEvent(op: QueuedProgressOp, place: string | null | undefined): boolean {
  const event = eventOfPress(op);
  return event !== null && place !== undefined && place !== event;
}

/** Whether the check the server holds is the one that was on the sheet when it
 *  was cleared here, so nobody has touched the row since. */
function clearsThatCheck(op: QueuedProgressOp, checkedAt: string): boolean {
  if (op.against === undefined) return false;
  if (op.against === checkedAt) return true;
  const theirs = Date.parse(checkedAt);
  return Math.abs(Date.parse(op.against) - theirs) <= ANSWER_CAME_WITHIN_MS && theirs < Date.parse(tappedWhen(op));
}

/** Whether a check is of another number of the row's pieces than the one the
 *  server holds, which then left the row open. */
function isOfAnotherNumber(op: QueuedProgressOp, quantity: number | undefined): boolean {
  return op.quantity !== undefined && !tickStandsFor(quantity, op.quantity);
}

/** Whether the row's check was given after this one was pressed, or after the
 *  sheet this one was made on was read, so that nobody here can say which of
 *  two numbers is the plan's. */
function givenSince(op: QueuedProgressOp, checkedAt: string): boolean {
  const given = Date.parse(checkedAt);
  return given >= Date.parse(tappedWhen(op)) || (op.sheetReadAt !== undefined && given > Date.parse(op.sheetReadAt));
}

/** What becomes of a kept tick. `checkedAt` is the server's time of the row's
 *  check, or undefined when the row is not checked there; `quantity` the number
 *  of pieces that check was given to, where it carries one. */
export function judgeKeptTick(op: QueuedProgressOp, checkedAt: string | undefined, nowMs: number, quantity?: number): TickVerdict {
  // The server keeps a check at its press: at another moment, it is somebody else's.
  const own = checkedAt !== undefined && op.undoes?.includes(checkedAt) === true;
  if (!op.desiredChecked && op.undoes !== undefined && !own) return "nothing";
  const another = op.desiredChecked && checkedAt !== undefined && isOfAnotherNumber(op, quantity);
  if (another && givenSince(op, checkedAt)) return "overtaken";
  if (!another && op.desiredChecked === (checkedAt !== undefined)) return "same";
  const tapped = Date.parse(tappedWhen(op));
  if (checkedAt !== undefined && !op.desiredChecked && !own && !clearsThatCheck(op, checkedAt)) {
    return Date.parse(checkedAt) - tapped > CLOCKS_APART_MS ? "overtaken" : "ask";
  }
  return nowMs - tapped > ASK_AFTER_MS ? "ask" : "send";
}

/** Why a sync left a tick on the device: for its own sheet to tell its author. */
export type WhyItStays =
  /** It is old, or a clearing of another check than the one its sheet showed. */
  | { readonly why: "asked" }
  /** It can never go, and the page that sent it names no single tick. */
  | { readonly why: "refused" }
  /** It was pressed for an event that its sheet's checks count on no longer. */
  | { readonly why: "event" }
  /** Somebody cleared the row after it was pressed (null: their account is gone). */
  | { readonly why: "cleared"; readonly by: string | null; readonly at: string }
  /** Somebody changed the row's note, and the sheet it was pressed on did not have it yet. */
  | { readonly why: "note"; readonly by: string | null; readonly at: string };

/**
 * Whether a kept tick is known to wait for its author on its sheet, with no
 * sheet open and the server not asked: a try left it there (`left`), this
 * device last showed its sheet with another event's checks (`place`), or it is
 * too old, also where the row still is as its sheet showed it. False says only
 * that it may go: what became of the row since, nobody here can tell.
 */
export function waitsForItsSheet(op: QueuedProgressOp, known: {
  readonly left: boolean;
  readonly place: string | null | undefined;
  readonly nowMs: number;
}): boolean {
  // One from before ticks kept their event goes from its own open sheet alone.
  return known.left || op.eventId === undefined || isForAnotherEvent(op, known.place) || judgeKeptTick(op, op.against, known.nowMs) === "ask";
}

/** Whether a kept tick of this person's own is drawn on the sheet: it is there
 *  already, or on its way with nothing against it. */
export function isDrawn(verdict: TickVerdict, stays: WhyItStays | undefined): boolean {
  return verdict === "same" || (verdict === "send" && stays?.why !== "cleared" && stays?.why !== "note" && stays?.why !== "asked");
}

/** A check of this person's that waited, and who cleared its row after it. */
export interface ClearedSince {
  readonly op: QueuedProgressOp;
  readonly by: string | null;
  readonly at: string;
}

/** A check of this person's, and who changed its row's note before it had been read. */
export type NotedSince = ClearedSince;

/** The ticks that wait on this device, as the open sheet tells them to the
 *  person signed in. */
export interface KeptTicks {
  /** Theirs, on this sheet, and on their way: drawn, and counted. */
  readonly mine: readonly QueuedProgressOp[];
  /** Theirs, on this sheet, and asked about: neither drawn nor counted. */
  readonly asks: readonly QueuedProgressOp[];
  /** Theirs, on this sheet, and pressed for an event that its checks count on
   *  no longer: neither drawn nor counted. */
  readonly strays: readonly QueuedProgressOp[];
  /** Theirs, on this sheet, and refused because the row was cleared after
   *  them: neither drawn nor counted. */
  readonly cleared: readonly ClearedSince[];
  /** Theirs, on this sheet, and refused because the row's note was changed
   *  and they had not read it: neither drawn nor counted. */
  readonly noted: readonly NotedSince[];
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
  /** The number of pieces each was given to, where it carries one. */
  readonly quantities?: Readonly<Record<string, number>>;
  /** The event those checks are of, null for none; undefined while it is not known. */
  readonly place?: string | null | undefined;
  /** Why a sync left a tick here, if one did. */
  readonly stays: (op: QueuedProgressOp) => WhyItStays | undefined;
  readonly nowMs: number;
}): KeptTicks {
  const sorted = {
    mine: [] as QueuedProgressOp[], asks: [] as QueuedProgressOp[], strays: [] as QueuedProgressOp[], cleared: [] as ClearedSince[], noted: [] as NotedSince[], asksElsewhere: [] as QueuedProgressOp[],
    colleagues: [] as QueuedProgressOp[], nobodys: [] as QueuedProgressOp[], otherSheets: [] as QueuedProgressOp[],
    anotherVenue: false, said: [] as QueuedProgressOp[],
  };
  if (here.personId === null) return sorted;
  // Another event's checks have nothing to say of a tick.
  const verdict = (op: QueuedProgressOp): TickVerdict | null =>
    here.checkedAt === null || isForAnotherEvent(op, here.place) ? null : judgeKeptTick(op, here.checkedAt[op.rowKey], here.nowMs, here.quantities?.[op.rowKey]);
  for (const op of ops) {
    const thisSheet = here.onSheet(op);
    const whose = whoseWork(op, here.personId, (thisSheet && here.open) || (op.venueId !== undefined && op.venueId === here.venueId));
    if (whose === "mine") {
      const stays = here.stays(op);
      if (!thisSheet) {
        if (stays !== undefined) sorted.asksElsewhere.push(op);
      } else if (isForAnotherEvent(op, here.place)) sorted.strays.push(op);
      else if (verdict(op) === "ask" || (stays?.why === "asked" && verdict(op) !== "same")) sorted.asks.push(op);
      else if (stays?.why === "cleared" && verdict(op) !== "same") sorted.cleared.push({ op, by: stays.by, at: stays.at });
      else if (stays?.why === "note" && verdict(op) !== "same") sorted.noted.push({ op, by: stays.by, at: stays.at });
      // Nothing of it waits to be sent: the next sync settles it.
      else if (verdict(op) !== "nothing") sorted.mine.push(op);
    } else if (whose === "elsewhere") {
      // From before ticks kept their venue: told only where the sheet is open.
      if (op.venueId !== undefined) sorted.anotherVenue = true;
    } else if (!thisSheet) sorted.otherSheets.push(op);
    else if (verdict(op) === "same" || verdict(op) === "nothing") sorted.said.push(op);
    else if (whose === "nobody") sorted.nobodys.push(op);
    else sorted.colleagues.push(op);
  }
  return sorted;
}
