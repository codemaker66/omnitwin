/**
 * The planner's kit: what is printed. These functions turn a guest list into
 * the lines the paper page shows (the table plan A to Z, each table's guests,
 * covers, place cards) and nothing more; the page renders their output and
 * decides nothing itself.
 *
 * A guest is seated when the guest holds a seat at a table that is in the list.
 * A guest whose table is not in the list counts as not seated, never an error.
 * None of these functions throws, and none puts a guest's text anywhere but in
 * the value it returns.
 */

import { nameAndAfter } from "./after-a-name.js";
import { effectiveTableShape, type Guest, type GuestList, type KitTable, type TableShape } from "./model.js";
import { guestInitials } from "./table-ring-layout.js";

export type Sheet = "table-plan" | "by-table" | "place-cards" | "covers" | "host-guide";

type SortBy = GuestList["sortBy"];

const LOCALE = "en-GB";
/** Orders accents and case together, as a reader expects. */
const BASE_ORDER = new Intl.Collator(LOCALE, { sensitivity: "base" });
/** Breaks a tie: accents and case count. */
const FULL_ORDER = new Intl.Collator(LOCALE);

const NOT_A_LETTER = "#";

// ---------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------

function wordsOf(name: string): readonly string[] {
  return name.split(/\s+/).filter((word) => word !== "");
}

/**
 * A name already written surname first, "Fraser, Ailsa Jean": exactly one
 * comma, with words on both sides of it (a space after the comma or not). Its
 * two parts' words, or null when the name is not written that way.
 */
function surnameFirst(name: string): { readonly surname: readonly string[]; readonly given: readonly string[] } | null {
  const parts = name.split(",");
  if (parts.length !== 2) return null;
  const surname = wordsOf(parts[0] ?? "");
  const given = wordsOf(parts[1] ?? "");
  if (surname.length === 0 || given.length === 0) return null;
  return { surname, given };
}

/**
 * The text a name is ordered by. For "last-word" the last word comes first and
 * the rest follow ("Ailsa Jean Fraser" is "Fraser Ailsa Jean"); a one-word name
 * is its own key. A name written "Fraser, Ailsa Jean" is already surname first
 * ("Fraser Ailsa Jean"); any other name with a comma (two or more, or one at an
 * end) is ordered as written. What follows a surname ("OBE", "(plus one)") is
 * looked past, and comes last. For "first-word" the name is ordered as written.
 */
export function sortKey(name: string, sortBy: SortBy): string {
  if (sortBy === "first-word") return wordsOf(name).join(" ");
  const { name: own, after } = nameAndAfter(name);
  const written = surnameFirst(own);
  if (written !== null) return [...written.surname, ...written.given, ...after].join(" ");
  if (own.includes(",")) return wordsOf(name).join(" ");
  const words = wordsOf(own);
  const last = words[words.length - 1];
  if (last === undefined) return "";
  return [last, ...words.slice(0, -1), ...after].join(" ");
}

/**
 * The name as the table plan prints it: "Fraser, Ailsa Jean" for "last-word",
 * whether it was written "Ailsa Jean Fraser" or "Fraser, Ailsa Jean"; a
 * one-word name as it is, and any other name with a comma as written. What
 * follows a surname stays last: "Smith, Ian OBE". For "first-word", the name as
 * written.
 */
export function planLabel(name: string, sortBy: SortBy): string {
  if (sortBy === "first-word") return name;
  const { name: own, after } = nameAndAfter(name);
  const written = surnameFirst(own);
  if (written !== null) return `${written.surname.join(" ")}, ${[...written.given, ...after].join(" ")}`;
  if (own.includes(",")) return name;
  const words = wordsOf(own);
  const last = words[words.length - 1];
  if (last === undefined) return name;
  if (words.length === 1) return [last, ...after].join(" ");
  return `${last}, ${[...words.slice(0, -1), ...after].join(" ")}`;
}

/** The upper-cased first letter of a key, accents folded; `#` when it is not a letter. */
export function letterOf(key: string): string {
  const folded = key.normalize("NFD").replace(/\p{M}/gu, "");
  const first = Array.from(folded)[0];
  if (first === undefined || !/^\p{L}$/u.test(first)) return NOT_A_LETTER;
  return Array.from(first.toUpperCase())[0] ?? NOT_A_LETTER;
}

function byLetterOrder([a]: readonly [string, unknown], [b]: readonly [string, unknown]): number {
  if (a === NOT_A_LETTER) return b === NOT_A_LETTER ? 0 : -1;
  if (b === NOT_A_LETTER) return 1;
  // L and L with a stroke are equal in the base order: the full order puts the plain letter first.
  return BASE_ORDER.compare(a, b) || FULL_ORDER.compare(a, b);
}

/**
 * The A to Z, as the table plan and the list page both show it: entries in
 * order of their sort key (accents and case together, ties broken by label),
 * grouped under the letter of each key, one group a letter. `#` comes first,
 * then the letters in a reader's order. A letter that the order puts with
 * another (L with a stroke beside L, O with a slash beside O) keeps a group of
 * its own, after the plain letter's, so a letter is never split round
 * another's names.
 */
export function groupAZ<T extends { readonly key: string; readonly label: string }>(
  entries: readonly T[],
): readonly { readonly letter: string; readonly entries: readonly T[] }[] {
  const sorted = [...entries].sort((a, b) => BASE_ORDER.compare(a.key, b.key) || FULL_ORDER.compare(a.label, b.label));
  const byLetter = new Map<string, T[]>();
  for (const entry of sorted) {
    const letter = letterOf(entry.key);
    const group = byLetter.get(letter);
    if (group === undefined) byLetter.set(letter, [entry]);
    else group.push(entry);
  }
  return [...byLetter.entries()].sort(byLetterOrder).map(([letter, group]) => ({ letter, entries: group }));
}

// ---------------------------------------------------------------------------
// Who is seated where
// ---------------------------------------------------------------------------

export interface SeatedGuest {
  readonly guest: Guest;
  readonly table: KitTable;
  readonly seat: number;
}

/**
 * The guests who hold a seat at a table that is in the list, in list order,
 * with that table and seat. The other sheets and the downloadable list read
 * seating only through this, so they always agree.
 */
export function seatedGuests(list: GuestList): readonly SeatedGuest[] {
  const tables = new Map<string, KitTable>();
  for (const table of list.tables) {
    if (!tables.has(table.id)) tables.set(table.id, table);
  }
  const seated: SeatedGuest[] = [];
  for (const guest of list.guests) {
    if (guest.tableId === null || guest.seat === null) continue;
    const table = tables.get(guest.tableId);
    if (table === undefined) continue;
    seated.push({ guest, table, seat: guest.seat });
  }
  return seated;
}

function byTableNumber(a: KitTable, b: KitTable): number {
  return a.number - b.number;
}

// ---------------------------------------------------------------------------
// The sheets
// ---------------------------------------------------------------------------

export function tablePlanAZ(list: GuestList): {
  readonly groups: readonly {
    readonly letter: string;
    readonly entries: readonly { readonly label: string; readonly table: number }[];
  }[];
  readonly notSeated: number;
} {
  const seated = seatedGuests(list);
  const entries = seated.map(({ guest, table }) => ({
    key: sortKey(guest.name, list.sortBy),
    label: planLabel(guest.name, list.sortBy),
    table: table.number,
  }));
  const groups = groupAZ(entries).map(({ letter, entries: group }) => ({
    letter,
    entries: group.map(({ label, table }) => ({ label, table })),
  }));
  return { groups, notSeated: list.guests.length - seated.length };
}

export function byTable(list: GuestList): readonly {
  readonly number: number;
  readonly name: string;
  readonly seats: number;
  readonly guests: readonly { readonly seat: number; readonly name: string }[];
}[] {
  const seatedAt = new Map<string, { seat: number; name: string }[]>();
  for (const { guest, table, seat } of seatedGuests(list)) {
    const at = seatedAt.get(table.id) ?? [];
    at.push({ seat, name: guest.name });
    seatedAt.set(table.id, at);
  }
  return [...list.tables].sort(byTableNumber).map((table) => ({
    number: table.number,
    name: table.name,
    seats: table.seats,
    guests: [...(seatedAt.get(table.id) ?? [])].sort((a, b) => a.seat - b.seat),
  }));
}

export interface HostGuideGuest {
  readonly id: string;
  readonly seat: number;
  readonly name: string;
  readonly initials: string;
  readonly party: string;
  readonly photoId: string | null;
}

export interface HostGuideTable {
  readonly id: string;
  readonly number: number;
  readonly name: string;
  readonly shape: TableShape;
  readonly seats: number;
  readonly guests: readonly HostGuideGuest[];
}

/**
 * Private host and front-of-house table guide: each table's shape, seat count,
 * and seated guests with their initials, party and optional local portrait id.
 * Never exposed on caterer or public sheets.
 */
export function hostGuide(list: GuestList): readonly HostGuideTable[] {
  const seatedAt = new Map<string, HostGuideGuest[]>();
  for (const { guest, table, seat } of seatedGuests(list)) {
    const at = seatedAt.get(table.id) ?? [];
    at.push({
      id: guest.id,
      seat,
      name: guest.name,
      initials: guestInitials(guest.name),
      party: guest.party,
      photoId: guest.photoId ?? null,
    });
    seatedAt.set(table.id, at);
  }
  return [...list.tables].sort(byTableNumber).map((table) => ({
    id: table.id,
    number: table.number,
    name: table.name,
    shape: effectiveTableShape(table),
    seats: table.seats,
    guests: [...(seatedAt.get(table.id) ?? [])].sort((a, b) => a.seat - b.seat),
  }));
}

export function covers(list: GuestList): {
  readonly tables: readonly { readonly number: number; readonly covers: number }[];
  readonly total: number;
} {
  const counts = new Map<string, number>();
  const seated = seatedGuests(list);
  for (const { table } of seated) {
    counts.set(table.id, (counts.get(table.id) ?? 0) + 1);
  }
  return {
    tables: [...list.tables]
      .sort(byTableNumber)
      .map((table) => ({ number: table.number, covers: counts.get(table.id) ?? 0 })),
    total: seated.length,
  };
}

/**
 * One card for each seated guest, by table then seat. Each carries the size step its name is set at
 * (`cardNameStep`), worked out here from the name's length: the page writes the step on the card and never
 * builds an attribute from a name.
 */
export function placeCards(list: GuestList): readonly { readonly name: string; readonly table: number; readonly step: 1 | 2 | 3 }[] {
  return [...seatedGuests(list)]
    .sort((a, b) => a.table.number - b.table.number || a.seat - b.seat)
    .map(({ guest, table }) => ({ name: guest.name, table: table.number, step: cardNameStep(guest.name) }));
}

/** The longest name, in characters, a place card sets at its first size; and at its second. */
const CARD_FIRST_SIZE_MAX = 40;
const CARD_SECOND_SIZE_MAX = 60;

/**
 * The size a place card sets a name at, as a step: 1, 2 or 3, each smaller than the one before, by the
 * name's length in characters (code points, as the name limit counts them). The page's stylesheet gives
 * each step its size. Measured in Chromium with the page's own face on a printed A4 card, the card less its
 * margin: the first size (20 pt) holds every name up to 40 characters, capitals included; the second
 * (16 pt) up to 60; the third (14 pt) any name up to the 80 a name may have, unbroken capitals included.
 */
export function cardNameStep(name: string): 1 | 2 | 3 {
  const length = Array.from(name).length;
  if (length <= CARD_FIRST_SIZE_MAX) return 1;
  if (length <= CARD_SECOND_SIZE_MAX) return 2;
  return 3;
}

// ---------------------------------------------------------------------------
// Printing
// ---------------------------------------------------------------------------

/**
 * Record a print. The print time is set every time. The paper's version goes up
 * by one when the list changed since the last print, and on a first print (so
 * the first sheet is always version 1); printing again unchanged keeps it.
 * `updatedAt` is not set here. A print changes the stored list (its version
 * and print time), so the page state stamps `updatedAt` as for any change, and
 * the 90 days of a list with no date count from the last change, a print
 * included. A print takes no undo step.
 */
export function markPrinted(list: GuestList, nowIso: string): GuestList {
  const next = list.changedSincePrint || list.paperVersion === 0 ? list.paperVersion + 1 : list.paperVersion;
  return { ...list, paperVersion: next, changedSincePrint: false, printedAt: nowIso };
}
