/**
 * The planner's kit: the guest list model and the rules every other part of
 * the kit relies on. A guest is a name, a party, a table and a seat, and
 * nothing else. The list lives in the planner's own browser and is never sent
 * anywhere, so nothing here talks to a server.
 *
 * Schemas are strict objects: a record carrying any other field is refused.
 * No message or thrown value here carries a guest's text.
 */

import { z } from "zod";

// ---------------------------------------------------------------------------
// Limits
// ---------------------------------------------------------------------------

export const GUEST_NAME_MAX = 80;
export const PARTY_MAX = 60;
export const GUESTS_MAX = 600;
export const TABLES_MAX = 80;

export const SEATS_MIN = 1;
/** Maximum seats for a round dining table (matches Trades Hall 6ft round truth). */
export const ROUND_SEATS_MAX = 12;
/** Maximum seats for long banquet / joined trestle and top tables. */
export const SEATS_MAX = 24;
export const SEATS_DEFAULT = 10;

/**
 * The version of the list's stored shape. Every list this version keeps
 * carries it, so a later version of the kit can tell an earlier list from its
 * own, and this one a later (`keptByLaterKit`).
 *
 * Version 2 added a guest's portrait id and a table's shape and plan link.
 * The version-1 kit refuses those fields, so a list that can carry them is
 * kept as version 2: a tab left open on version 1 then leaves it alone instead
 * of writing over it as a value it cannot read. A version-1 list is read here
 * as it stands and is kept as version 2 from its next save.
 */
export const LIST_VERSION = 2;
/** The stored version of the kit before portraits, shapes and plan links. */
const EARLIER_LIST_VERSION = 1;

/** A list is removed this many days after its event date. */
export const KEEP_DAYS_AFTER_EVENT = 30;
/** With no event date, a list is removed this many days after its last change. */
export const KEEP_DAYS_AFTER_CHANGE = 90;

const TABLE_NUMBER_MAX = 999;
const TABLE_NAME_MAX = 60;
const TITLE_MAX = 120;
const MS_PER_DAY = 86_400_000;

// ---------------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------------

export const TABLE_SHAPES = ["round", "rectangular", "top-table"] as const;
export const TableShapeSchema = z.enum(TABLE_SHAPES);
export type TableShape = z.infer<typeof TableShapeSchema>;

/** Upper seat limit for a table shape: round tables hold up to 12; long and one-sided hold up to 24. */
export function maxSeatsForShape(shape: TableShape | undefined): number {
  return shape === "round" ? ROUND_SEATS_MAX : SEATS_MAX;
}

/** Visual shape for a kit table: an explicit shape wins; otherwise round for ROUND_SEATS_MAX seats or fewer, rectangular above. */
export function effectiveTableShape(table: Pick<KitTable, "shape" | "seats">): TableShape {
  return table.shape ?? (table.seats > ROUND_SEATS_MAX ? "rectangular" : "round");
}

export const GuestSchema = z.strictObject({
  id: z.uuid(),
  name: z.string().min(1).max(GUEST_NAME_MAX),
  party: z.string().max(PARTY_MAX),
  tableId: z.uuid().nullable(),
  seat: z.number().int().min(SEATS_MIN).max(SEATS_MAX).nullable(),
  /** Optional local portrait id stored in the separate device photo store; never holds pixels or filenames. */
  photoId: z.uuid().nullable().optional(),
});

export const KitTableSchema = z.strictObject({
  id: z.uuid(),
  number: z.number().int().min(1).max(TABLE_NUMBER_MAX),
  name: z.string().max(TABLE_NAME_MAX),
  seats: z.number().int().min(SEATS_MIN).max(SEATS_MAX),
  /** Visual table geometry for seating rings and paper diagrams. Defaults to "round" when omitted. */
  shape: TableShapeSchema.optional(),
  /** Optional link to the placed dining table UUID in the room plan. */
  planTableId: z.uuid().nullable().optional(),
});

/** "YYYY-MM-DD" that names a real calendar day (2027-02-30 is refused). */
const CalendarDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const ms = Date.parse(`${value}T00:00:00.000Z`);
    return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value;
  });

export const GuestListSchema = z.strictObject({
  // An earlier list reads as this version's: every field version 2 added is optional.
  version: z.union([z.literal(EARLIER_LIST_VERSION), z.literal(LIST_VERSION)]).transform((): typeof LIST_VERSION => LIST_VERSION),
  planId: z.uuid(),
  title: z.string().max(TITLE_MAX),
  eventDate: CalendarDateSchema.nullable(),
  sortBy: z.enum(["last-word", "first-word"]),
  guests: z.array(GuestSchema).max(GUESTS_MAX),
  tables: z.array(KitTableSchema).max(TABLES_MAX),
  paperVersion: z.number().int().min(0),
  changedSincePrint: z.boolean(),
  printedAt: z.iso.datetime().nullable(),
  updatedAt: z.iso.datetime(),
  /**
   * How many saves made the stored copy. The device store counts it; with
   * `updatedAt` it tells one stored copy from another, so two tabs never have
   * to compare their clocks. A list kept before this field existed reads as 0.
   * It is not the paper's version.
   */
  revision: z.number().int().min(0).default(0),
});

// ---------------------------------------------------------------------------
// What a person typed or pasted
// ---------------------------------------------------------------------------

/**
 * A zero-width space, a word joiner and a byte order mark: nobody can see them,
 * and two names that differ only by one would sort and search apart. The
 * joiners and direction marks that some scripts are written with are kept.
 */
const UNSEEN = /[\u200B\u2060\uFEFF]/gu;
const WHITESPACE_RUN = /\s+/gu;

/** One line of text as the kit keeps it: nothing unseen in it, whitespace runs to one space, trimmed. */
export function oneLine(text: string): string {
  return text.replace(UNSEEN, "").replace(WHITESPACE_RUN, " ").trim();
}

/** The first `max` characters of `text`, counted as the schemas count them (code points), never half of one. */
export function firstChars(text: string, max: number): string {
  if (text.length <= max) return text;
  return Array.from(text).slice(0, max).join("");
}

export type Guest = z.infer<typeof GuestSchema>;
export type KitTable = z.infer<typeof KitTableSchema>;
export type GuestList = z.infer<typeof GuestListSchema>;

// ---------------------------------------------------------------------------
// Functions
// ---------------------------------------------------------------------------

export function emptyGuestList(planId: string, nowIso: string): GuestList {
  return {
    version: LIST_VERSION,
    planId,
    title: "",
    eventDate: null,
    sortBy: "last-word",
    guests: [],
    tables: [],
    paperVersion: 0,
    changedSincePrint: false,
    printedAt: null,
    updatedAt: nowIso,
    revision: 0,
  };
}

/**
 * Whether a stored value was kept by a later version of the kit: it carries a
 * `version` above this one's. This version cannot read such a list. A tab left
 * open across a release still runs this code, so it must never write over that
 * list, or erase it for being unreadable.
 */
export function keptByLaterKit(value: unknown): boolean {
  if (typeof value !== "object" || value === null || !("version" in value)) return false;
  const version: unknown = value.version;
  return typeof version === "number" && version > LIST_VERSION;
}

/**
 * A print that turns out to have been made from an older copy of the list:
 * another tab had changed it, and that tab's list, `theirs`, is the one kept.
 * The print is still recorded on it. The version is the larger of theirs and
 * the number the stale sheet carried, so no later sheet is given that number;
 * the print's moment is this print's; and the list is marked changed since
 * that print, because what was printed is not this list. The stale sheet
 * itself can share its number with a sheet the other tab printed in the
 * meantime: that is why the page says not to use it.
 * (`markPrinted`, for a print of the list as it stands, is in `paper.ts`.)
 */
export function printedFromOlderCopy(theirs: GuestList, printedVersion: number, printedAtIso: string): GuestList {
  return {
    ...theirs,
    paperVersion: Math.max(theirs.paperVersion, printedVersion),
    printedAt: printedAtIso,
    changedSincePrint: true,
  };
}

/**
 * Put right any guest whose seating cannot stand: the table is gone, the table
 * is held with no seat, the seat is beyond the table's seats, or the seat is
 * already held by an earlier guest in list order. Such a guest goes back to
 * "to seat" (no table, no seat) and is counted; repair never invents a seat.
 * A seat on a guest with no table is cleared without being counted, as that
 * guest was never seated. After repair, every guest has both a table and a
 * seat, or neither. Guests are never reordered; the input is not changed.
 */
export function repairGuestList(
  list: GuestList,
): { readonly list: GuestList; readonly unseated: number } {
  const seatsByTable = new Map<string, number>();
  for (const table of list.tables) {
    if (!seatsByTable.has(table.id)) seatsByTable.set(table.id, table.seats);
  }

  const taken = new Set<string>();
  let unseated = 0;

  const guests = list.guests.map((guest): Guest => {
    if (guest.tableId === null) {
      return guest.seat === null ? guest : { ...guest, seat: null };
    }
    const seats = seatsByTable.get(guest.tableId);
    if (seats === undefined) {
      unseated += 1;
      return { ...guest, tableId: null, seat: null };
    }
    if (guest.seat === null) {
      unseated += 1;
      return { ...guest, tableId: null };
    }
    const key = `${guest.tableId}:${String(guest.seat)}`;
    if (guest.seat > seats || taken.has(key)) {
      unseated += 1;
      return { ...guest, tableId: null, seat: null };
    }
    taken.add(key);
    return guest;
  });

  return { list: { ...list, guests }, unseated };
}

/**
 * The calendar day (UTC, "YYYY-MM-DD") on which the list is removed, and which
 * rule set it: 30 days after the event date, or, with no date, 90 days after
 * the last change. A sweep removes the list from the start of that day
 * (00:00 UTC), and a sweep runs when Venviewer opens in the browser, so the
 * page says "on or after" that day.
 */
export function deleteAfter(
  list: GuestList,
): { readonly dateIso: string; readonly rule: "event" | "change" } {
  if (list.eventDate !== null) {
    return {
      dateIso: new Date(removedFromAfterEvent(list.eventDate)).toISOString().slice(0, 10),
      rule: "event",
    };
  }
  const start = Date.parse(list.updatedAt);
  return {
    dateIso: new Date(start + KEEP_DAYS_AFTER_CHANGE * MS_PER_DAY).toISOString().slice(0, 10),
    rule: "change",
  };
}

/** The moment a list dated `eventDate` is removed: 00:00 UTC, 30 days after the event. */
function removedFromAfterEvent(eventDate: string): number {
  return Date.parse(`${eventDate}T00:00:00.000Z`) + KEEP_DAYS_AFTER_EVENT * MS_PER_DAY;
}

/**
 * The moment a stored value that cannot be read as a list is removed: 90 days
 * after it was last stored. Its event date and last change cannot be read, so
 * the longer of the two periods is counted from the one time that can. Not a
 * number when that time cannot be read either: such a value is never removed.
 */
export function removedFromWhenUnreadable(storedAtIso: string): number {
  return Date.parse(storedAtIso) + KEEP_DAYS_AFTER_CHANGE * MS_PER_DAY;
}

/**
 * Whether an event date is refused: a list with that date would be removed at
 * once, because its removal day (30 days after the event, from 00:00 UTC, as
 * the sweep counts it) is today or earlier. A year typed wrong, or as two
 * digits (a date field holds "27" as year 0027), is refused rather than let
 * the next opening of the page remove the whole list. A value that cannot be
 * read as a date is refused too.
 */
export function eventDateRefused(eventDate: string, nowMs: number): boolean {
  return !(nowMs < removedFromAfterEvent(eventDate));
}

/** The earliest event date accepted at `nowMs` ("YYYY-MM-DD", UTC): 29 days before today. */
export function earliestEventDate(nowMs: number): string {
  const today = Math.floor(nowMs / MS_PER_DAY) * MS_PER_DAY;
  return new Date(today - (KEEP_DAYS_AFTER_EVENT - 1) * MS_PER_DAY).toISOString().slice(0, 10);
}
