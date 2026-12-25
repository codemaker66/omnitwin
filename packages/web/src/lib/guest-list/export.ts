/**
 * The planner's kit: the downloadable list, a CSV a spreadsheet opens. It is
 * built here, in the browser, and handed to the planner as a file; nothing is
 * sent anywhere.
 *
 * Every cell is quoted. A cell that a spreadsheet could read as a formula gets
 * a leading apostrophe, so a guest's name can never run as one.
 */

import { firstChars, oneLine, type GuestList } from "./model.js";
import { seatedGuests } from "./paper.js";

const BYTE_ORDER_MARK = "\uFEFF";
const LINE_END = "\r\n";
const HEADER = ["Name", "Party", "Table", "Seat"] as const;
/** What a spreadsheet could read as a formula, or a name that already stands behind apostrophes like one put in front of it. */
const FORMULA_START = /^'*[=+\-@\t\r]/;
/** The longest event name a file's name takes, in characters. */
const FILE_TITLE_MAX = 60;
/** What a file's name cannot hold on Windows, macOS or Linux, and control characters. */
const NOT_IN_A_FILE_NAME = /[\p{Cc}<>:"/\\|?*]+/gu;

/** Whether `cells` is the heading row `toCsv` writes. */
export function isExportHeading(cells: readonly string[]): boolean {
  return cells.length === HEADER.length && HEADER.every((heading, at) => cells[at] === heading);
}

/** A cell as it was before `toCsv` put an apostrophe in front of what a spreadsheet could read as a formula. */
export function unguarded(cell: string): string {
  return cell.startsWith("'") && FORMULA_START.test(cell.slice(1)) ? cell.slice(1) : cell;
}

/** The downloaded file's name: the event and its day, so two events' lists are told apart in a folder. */
export function exportFileName(title: string, eventDate: string | null): string {
  const event = firstChars(oneLine(title.replace(NOT_IN_A_FILE_NAME, " ")), FILE_TITLE_MAX).trim();
  return `${["Guest list", event, eventDate ?? ""].filter((part) => part !== "").join(" - ")}.csv`;
}

function cell(text: string): string {
  const safe = FORMULA_START.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
}

function line(cells: readonly string[]): string {
  return cells.map(cell).join(",") + LINE_END;
}

/**
 * One line a guest, in list order: name, party, table number, seat. A guest
 * with no seat has the table and seat cells empty. Begins with a UTF-8 byte
 * order mark so a spreadsheet reads accents correctly.
 */
export function toCsv(list: GuestList): string {
  const seating = new Map(seatedGuests(list).map((seated) => [seated.guest, seated]));
  const rows = list.guests.map((guest) => {
    const seated = seating.get(guest);
    return line([
      guest.name,
      guest.party,
      seated === undefined ? "" : String(seated.table.number),
      seated === undefined ? "" : String(seated.seat),
    ]);
  });
  return BYTE_ORDER_MARK + line(HEADER) + rows.join("");
}
