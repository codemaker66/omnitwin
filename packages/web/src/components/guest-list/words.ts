/**
 * The planner's kit: the page's words that carry numbers and dates. Counts are
 * put into fixed sentences here so every part of the page says them the same
 * way. Nothing here takes a guest's name.
 */

import type { Taken } from "../../lib/guest-list/parse-paste.js";
import {
  deleteAfter,
  GUEST_NAME_MAX,
  GUESTS_MAX,
  KEEP_DAYS_AFTER_CHANGE,
  KEEP_DAYS_AFTER_EVENT,
  type GuestList,
} from "../../lib/guest-list/model.js";
import type { KitNotice } from "../../stores/guest-list-store.js";

/** "1 guest", "2 guests". */
export function counted(n: number, one: string, many: string): string {
  return `${String(n)} ${n === 1 ? one : many}`;
}

// Calendar days ("YYYY-MM-DD") are UTC days, as the model keeps them.
const CALENDAR_DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const SHORT_DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const WEEKDAY = new Intl.DateTimeFormat("en-GB", { weekday: "long", timeZone: "UTC" });
// A moment (the print) is told in the planner's own time.
const DAY_MONTH = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long" });

function utcDay(dateIso: string): number {
  return Date.parse(`${dateIso}T00:00:00.000Z`);
}

/** "12 July 2027". */
export function calendarDay(dateIso: string): string {
  return CALENDAR_DAY.format(utcDay(dateIso));
}

/** "12 Jun 2027". */
export function shortDay(dateIso: string): string {
  return SHORT_DAY.format(utcDay(dateIso));
}

/** "Saturday". */
export function weekday(dateIso: string): string {
  return WEEKDAY.format(utcDay(dateIso));
}

/** "Printed 10 November". */
export function printedOn(momentIso: string): string {
  return `Printed ${DAY_MONTH.format(Date.parse(momentIso))}`;
}

/** "172 of 180 guests have a seat." */
export function seatedSentence(seated: number, guests: number): string {
  const verb = seated === 1 || guests === 1 ? "has" : "have";
  return `${String(seated)} of ${counted(guests, "guest", "guests")} ${verb} a seat.`;
}

/** "8 are still to seat." */
export function toSeatSentence(toSeat: number): string {
  return `${String(toSeat)} ${toSeat === 1 ? "is" : "are"} still to seat.`;
}

/**
 * Where the names are kept, and when they are removed. Removal is done by
 * this browser, when Venviewer next opens in it on or after the removal day
 * (any page of it: the boot sweep, or a guest list page as it opens), so the
 * line says that, and does not give the day as the moment the names go.
 */
export function keepingLine(list: GuestList): string {
  const { dateIso, rule } = deleteAfter(list);
  const why = rule === "event"
    ? `${String(KEEP_DAYS_AFTER_EVENT)} days after the event`
    : `${String(KEEP_DAYS_AFTER_CHANGE)} days after your last change`;
  return `These names are kept only in this browser, on this device. None of them is sent to Venviewer. They are removed ${why}: on or after ${calendarDay(dateIso)}, the next time Venviewer opens in this browser.`;
}

/** Beside the date field, when a date is refused because the list would be removed at once. */
export const DATE_REFUSED =
  `That date would remove this list straight away: a list is removed ${String(KEEP_DAYS_AFTER_EVENT)} days after its event. Check the year.`;

/** This browser cannot keep a list (it has no storage for one), or refused to write it. */
export const NOT_KEPT =
  "This browser is not keeping the list. It will be gone when you close this tab. Download it before you leave.";

/** The same, where a copy this browser took earlier is still stored: with any name removed since still in it. */
export const NOT_KEPT_CHANGES =
  "This browser is not keeping your latest changes. They will be gone when you close this tab, and an earlier copy of this list stays in this browser. Download the list before you leave.";

/** The paper page, when the list kept here could not be read: no sheet is shown, as none of it is known. */
export const NOTHING_TO_PRINT =
  "The list kept here for this plan could not be opened just now, so there is nothing to print yet.";
export const STILL_NOT_OPENED = "Tried again just now. It still could not be opened.";

/** A press of Print was still waiting when the planner went to another sheet. */
export const OTHER_SHEET =
  "You moved to another sheet before the print was ready, so nothing was printed. Press Print to print this one.";

/** On the paper: guests who are on the list and on no sheet. */
export function noTableWords(guests: number, covers: boolean): string {
  return covers
    ? `${String(guests)} more ${guests === 1 ? "guest" : "guests"} on the list ${guests === 1 ? "has" : "have"} no table yet. ${guests === 1 ? "That guest is" : "They are"} not counted here.`
    : `${counted(guests, "guest", "guests")} on the list ${guests === 1 ? "has" : "have"} no table yet, so ${guests === 1 ? "that guest is" : "they are"} not on this sheet.`;
}

/** Beside the button that ends the question asked as the tab closes. The browser never says whether a file was saved. */
export const FILE_ASKED = "Check that the file has been saved. This tab asks before it closes until you say so.";

/** The tables form was open, with a number typed, while the tables changed: another tab's list was taken up, or Undo pressed. */
export function tablesChangedWords(tables: number): string {
  return `The tables were changed while this form was open, so your number was not used. There ${tables === 1 ? "is" : "are"} ${counted(tables, "table", "tables")} now.`;
}

/**
 * Which question stands before a delete: the first, or one asked anew, as the
 * list was no longer the one the question before it was about. "changed":
 * another tab's list was taken up. "kept-over": a change made here was kept
 * over another tab's list.
 */
export type DeleteAsked = "first" | "changed" | "kept-over";

/** The question before a delete. */
export function deleteQuestion(guests: number, asked: DeleteAsked): string {
  if (asked === "first") {
    return guests > 0
      ? `Delete the ${counted(guests, "name", "names")} from this browser? Undo cannot bring them back.`
      : "Delete this list from this browser? Undo cannot bring it back.";
  }
  const now = asked === "changed" ? " now" : "";
  const head = asked === "changed"
    ? "This list was changed in another tab, so nothing was deleted."
    : "This list was also changed in another tab. This tab's version was kept, and nothing was deleted.";
  return guests > 0
    ? `${head} Delete the ${counted(guests, "name", "names")} it has${now}? Undo cannot bring ${guests === 1 ? "it" : "them"} back.`
    : `${head} It has no names${now}. Delete it? Undo cannot bring it back.`;
}

/** A delete that was not tried, as the list kept here could not be compared with the one the question was about. */
export const DELETE_HELD: Readonly<Record<"busy" | "not-seen", string>> = {
  busy: "Another tab is busy with this list, so nothing was deleted. Try again in a moment.",
  "not-seen": "Nothing was deleted: the list kept in this browser could not be checked against the one shown here. Try again in a moment, or reload the page.",
};

/** What Undo took back, in counts: the list before the press, and the list after it. Never a name. */
export function undoneWords(before: GuestList, after: GuestList): string {
  const parts: string[] = [];
  const added = after.guests.length - before.guests.length;
  if (added < 0) parts.push(`${counted(-added, "guest is", "guests are")} off the list again`);
  if (added > 0) parts.push(`${counted(added, "guest is", "guests are")} back on the list`);
  const tables = after.tables.length - before.tables.length;
  if (tables < 0) parts.push(`${counted(-tables, "table is", "tables are")} gone again`);
  if (tables > 0) parts.push(`${counted(tables, "table is", "tables are")} back`);

  const was = new Map(before.guests.map((guest) => [guest.id, guest]));
  const both = after.guests.flatMap((guest) => {
    const old = was.get(guest.id);
    return old === undefined ? [] : [{ old, guest }];
  });
  const moved = both.filter(({ old, guest }) => old.tableId !== guest.tableId || old.seat !== guest.seat);
  const seated = moved.filter(({ guest }) => guest.tableId !== null).length;
  const unseated = moved.length - seated;
  if (seated > 0) parts.push(`${counted(seated, "guest has their seat", "guests have their seats")} again`);
  if (unseated > 0) parts.push(`${counted(unseated, "guest is", "guests are")} to seat again`);
  const renamed = both.filter(({ old, guest }) => old.name !== guest.name || old.party !== guest.party).length;
  if (renamed > 0) parts.push(`${counted(renamed, "guest's name and party are", "guests' names and parties are")} as they were`);
  const pictured = both.filter(({ old, guest }) => (old.photoId ?? null) !== (guest.photoId ?? null)).length;
  if (pictured > 0) parts.push(`${counted(pictured, "portrait is", "portraits are")} as ${pictured === 1 ? "it was" : "they were"}`);
  if (before.title !== after.title) parts.push("the event's name is as it was");
  if (before.eventDate !== after.eventDate) parts.push("the date is as it was");
  if (parts.length === 0) parts.push("the tables are as they were");
  const last = parts.pop() ?? "";
  return `Undone: ${parts.length === 0 ? last : `${parts.join(", ")}, and ${last}`}.`;
}

/** A list may be kept here, but the read of it failed just now: the page has not seen it and does not touch it. */
export const NOT_OPENED =
  "The list kept here for this plan could not be opened just now. Reload the page to try again. Anything added here is not being kept.";

/** The paper before its first print: one wording on both pages. */
export const NOT_YET_PRINTED = "Not yet printed";

/** A save found a copy kept by another tab that this tab had not loaded, and kept this tab's over it. */
export const OTHER_TAB = "This list was also changed in another tab. This tab's version was kept.";

/**
 * The list this tab held is no longer stored, so the tab took an empty one
 * rather than write the names back. The page cannot know which of the two
 * causes it was, so it names both.
 */
export const REMOVED_ELSEWHERE =
  "This list is no longer kept in this browser. It was deleted in another tab, or this browser's stored data was cleared.";

/**
 * A save here found the list it held deleted in another tab, and a list started there since: that
 * list was taken up in place of the deleted one, and the change this save carried was not kept.
 */
export const REPLACED_ELSEWHERE =
  "This list was deleted in another tab, and the list started there since is shown here instead. Your last change here was not kept.";

/** The list was deleted in this tab, and a list another tab stored afterwards has been taken up. */
export const ADDED_AFTER_DELETE = "This list was changed in another tab after it was deleted here. It is kept in this browser again.";

/** The sweep this page ran as it opened removed the list, which was past its removal day. */
export const REMOVED_BY_RULE =
  `This list was removed from this browser: a list is removed ${String(KEEP_DAYS_AFTER_EVENT)} days after its event, or ${String(KEEP_DAYS_AFTER_CHANGE)} days after its last change.`;

/**
 * A print's save found another tab's list and gave way to it: the sheet
 * printed was of the copy before. It may carry the same version number as a
 * sheet the other tab printed, so the words say not to use it.
 */
export const PRINT_OF_OLDER_COPY =
  "That printout was made from an older copy of this list, which was changed in another tab. Do not use that printout: print it again.";

/**
 * The same word, after a dialog of the Print button during whose press the browser's own Print
 * command printed too. The sheet from the dialog is of the list as kept; the one the word may be
 * about is the other, so the words name it and the sheet just printed is not doubted.
 */
export const BROWSER_PRINT_OF_OLDER_COPY =
  "A printout made with the browser's own Print during this print may be from an older copy of this list. Do not use it: print it again.";

/**
 * A delete asked for in this tab was refused by the device, or could not be seen to have taken.
 * The page still shows the list, so the words do not say again that it is kept.
 */
export const NOT_DELETED = "This list could not be deleted from this browser just now. Try again.";

/**
 * Another tab is at work on this list and has not finished: the change made here waits, and is
 * tried again for as long as a kit page is open. Once the kit's pages have gone, nothing tries
 * again: the change stays in this tab's memory until a kit page is back, and the browser is asked
 * before the tab is closed or reloaded over it. Opening another plan's list drops the change, and
 * this plan says so when it is next opened. So the words say to stay.
 */
export const OTHER_TAB_BUSY =
  "Another tab is busy with this list, so your last change is not kept yet. It is tried again while this page is open. Stay on this page until it is kept.";

/**
 * The same, when the Print button was stopped by it too: the planner's own change waits on the
 * busy tab, no print's record waits with it, and no save is on its way. One sentence says the
 * consequence and the next step. Once the change is kept, `PRINT_HELD` takes its place: unless a
 * press of this plan is going then (it is about to print), or that save went over another tab's
 * copy (the words that this tab's version was kept are said then).
 */
export const OTHER_TAB_BUSY_PRINT_HELD =
  "Another tab is busy with this list, so your last change is not kept yet and nothing was printed. Stay on this page until it is kept, then press Print again.";

/**
 * The Print button stopped before the dialog, and nothing of its press is left waiting: another
 * tab was busy with this list or changed it under each record the press made, or a delete asked
 * for in this tab was still going. No sheet went out; the next press prints.
 */
export const PRINT_HELD = "Another tab is busy with this list, so nothing was printed. Press Print again in a moment.";

/** The page left this list with a change waiting while another tab was busy with it: that change was dropped. */
export const LAST_CHANGE_NOT_KEPT =
  "The last change made to this list before you left it was not kept: another tab was busy with the list.";

/** The words of a notice from the page's state. Each is a fixed sentence, or a count in one. */
export function noticeWords(notice: Exclude<KitNotice, null>): string {
  switch (notice.kind) {
    case "repaired":
      return `${counted(notice.unseated, "guest was", "guests were")} sent back to seat, because their table or seat was no longer there.`;
    case "other-tab":
      return OTHER_TAB;
    case "removed-elsewhere":
      return REMOVED_ELSEWHERE;
    case "replaced-elsewhere":
      return REPLACED_ELSEWHERE;
    case "added-after-delete":
      return ADDED_AFTER_DELETE;
    case "removed-by-rule":
      return REMOVED_BY_RULE;
    case "print-of-older-copy":
      return notice.byBrowserPrint === true ? BROWSER_PRINT_OF_OLDER_COPY : PRINT_OF_OLDER_COPY;
    case "not-deleted":
      return NOT_DELETED;
    case "other-tab-busy":
      return notice.printHeld === true ? OTHER_TAB_BUSY_PRINT_HELD : OTHER_TAB_BUSY;
    case "print-held":
      return PRINT_HELD;
    case "last-change-not-kept":
      return LAST_CHANGE_NOT_KEPT;
  }
}

/** "180 names found. Only names and parties are taken. 1 other column is left on your computer." */
export function foundWords(found: number, droppedColumns: number, withSeats = false): string {
  if (found === 0) return "No names were found in what was pasted.";
  if (withSeats) return `${counted(found, "name", "names")} found, in a list downloaded from this page. Their tables and seats are taken too.`;
  const head = `${counted(found, "name", "names")} found. Only names and parties are taken.`;
  if (droppedColumns === 0) return head;
  return `${head} ${counted(droppedColumns, "other column is", "other columns are")} left on your computer.`;
}

/** The reader itself took the first line for the heading, so whoever is on it is not added. The line is shown beside the tick that changes it. */
export const HEADING_READ = "The first line was read as the heading, so it is not added.";

/** Under a heading, `lines` lines have more commas than it has: a comma inside a name moves the rest of its line one column along. */
export function longLinesWords(lines: number): string {
  return `${counted(lines, "line has", "lines have")} more commas than the heading, so ${lines === 1 ? "its name or party" : "their names or parties"} may be wrong. If a comma is inside a name, write that name without it in the box above.`;
}

/** A guest's Edit was saved, and the list's own value of what they typed had changed since they began. */
export const EDITED_GUEST_CHANGED = "This guest was changed while you were typing, so nothing was saved. Choose which to keep.";

/** The guest being edited has gone from the list (removed in another tab, or by Undo), with something typed. */
export const EDITED_GUEST_GONE = "The guest you were editing is no longer on this list, so what you typed was not saved.";

/** In place of the count while no column is chosen for the names. */
export const CHOOSE_NAMES = "None of these columns looks like names. Choose the one that holds them.";

/** After the text changed so much that the planner's own answers about its columns no longer hold. */
export const COLUMNS_READ_AGAIN = "The columns were read again, so your own choices are gone. Check them below.";

/** "3 rows were left out: 1 name over 80 characters, 2 beyond the 600 a list can hold.", or null. */
export function leftOutWords(skipped: Taken["skipped"]): string | null {
  const parts: string[] = [];
  if (skipped.tooLong > 0) {
    parts.push(counted(skipped.tooLong, `name over ${String(GUEST_NAME_MAX)} characters`, `names over ${String(GUEST_NAME_MAX)} characters`));
  }
  if (skipped.overLimit > 0) parts.push(`${String(skipped.overLimit)} beyond the ${String(GUESTS_MAX)} a list can hold`);
  if (skipped.blank > 0) parts.push(`${String(skipped.blank)} with no name`);
  const total = skipped.tooLong + skipped.overLimit + skipped.blank;
  if (total === 0) return null;
  return `${counted(total, "row was", "rows were")} left out: ${parts.join(", ")}.`;
}

/** After a table change: how many guests it sent back to seat. */
export function sentBackWords(sentBack: number): string {
  return `${counted(sentBack, "guest is", "guests are")} now to seat.`;
}
