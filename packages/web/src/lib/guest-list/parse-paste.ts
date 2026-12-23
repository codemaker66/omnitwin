/**
 * The planner's kit: reading a pasted guest list.
 *
 * The planner pastes from a spreadsheet, a CSV or a plain list of names. This
 * module splits the text into cells, guesses which columns are the name, a
 * second name and the party, and then (once the planner has confirmed the
 * columns) takes names and parties only. Nothing else in the paste is kept,
 * and nothing here talks to a server.
 *
 * No function here throws, and none puts pasted text in a message: what it
 * could not take is reported as counts.
 */

import { isExportHeading, unguarded } from "./export.js";
import { firstChars, GUEST_NAME_MAX, GUESTS_MAX, oneLine, PARTY_MAX } from "./model.js";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ParsedPaste {
  /** Cleaned cells, one array a row, the header row removed. */
  readonly rows: readonly (readonly string[])[];
  /** The widest row, counting the header; trailing empty cells do not count. */
  readonly columnCount: number;
  readonly hadHeader: boolean;
  /**
   * The line read as the heading, as it was pasted: its own tabs, commas and
   * quotes. A cell written over two lines is in it whole. Null with no heading.
   */
  readonly headingLine: string | null;
  /**
   * The reader's guess at the column holding the name. Null when every heading
   * is one that is known not to be a name (a diet, an email address): nothing
   * is taken until the planner has chosen.
   */
  readonly nameColumn: number | null;
  /** A separate surname column, when one was found. */
  readonly secondNameColumn: number | null;
  readonly partyColumn: number | null;
  /**
   * What the commas were read as, where the text alone does not settle it: its
   * lines have commas, but not the same number of them. They "divide" the
   * columns, or are "in-names", one name a line. Null where there is nothing to
   * ask: tabs, the same commas on every line, or none.
   */
  readonly commas: "divide" | "in-names" | null;
  /**
   * The rows (by their place in `rows`) that commas divide into more cells than
   * the heading has: a comma inside a name has moved the rest of the row one
   * column along, so what stands under the name and the party may be wrong.
   */
  readonly longRows: readonly number[];
  /** A list downloaded from this page, known by its whole heading row: its table and seat columns are read too. */
  readonly ownFile: boolean;
}

/** A guest a paste holds; with a table's number and a seat only from a list downloaded from this page. */
export interface TakenGuest {
  readonly name: string;
  readonly party: string;
  readonly table?: number;
  readonly seat?: number;
}

export interface Taken {
  readonly guests: readonly TakenGuest[];
  /** How many columns of the paste were not taken. */
  readonly droppedColumns: number;
  /** The first guest taken from a row with more commas than the heading (see `ParsedPaste.longRows`), if there is one. */
  readonly fromLongRow?: TakenGuest;
  readonly skipped: {
    /** The name was empty after cleaning. */
    readonly blank: number;
    /** The name was over the name limit; it is refused, never cut. */
    readonly tooLong: number;
    /** The row would pass the room left on the list. */
    readonly overLimit: number;
  };
}

export interface ColumnPick {
  /** Null while no column has been chosen for the name: nothing is taken. */
  readonly nameColumn: number | null;
  readonly secondNameColumn: number | null;
  /** Join the two name columns as "second first" instead of "first second". */
  readonly secondFirst: boolean;
  readonly partyColumn: number | null;
}

// ---------------------------------------------------------------------------
// Cleaning
// ---------------------------------------------------------------------------

/** Control characters (tabs and line ends have already become spaces). */
const CONTROL_CHARACTERS = /\p{Cc}/gu;

/** NFC, on one line with nothing unseen in it, control characters out. */
function cleanCell(raw: string): string {
  return oneLine(oneLine(raw.normalize("NFC")).replace(CONTROL_CHARACTERS, ""));
}

/** True when the name is over the name limit, counted in characters (code points), not UTF-16 units. */
function overNameLimit(name: string): boolean {
  return name.length > GUEST_NAME_MAX && Array.from(name).length > GUEST_NAME_MAX;
}

// ---------------------------------------------------------------------------
// Splitting
// ---------------------------------------------------------------------------

/** How a quote that opens a cell fared: it closes at `close`, or it is plain text. */
type QuoteReading =
  | { readonly kind: "closes"; readonly close: number }
  /** Plain text. Another opening quote before `until` would read the same, so it need not be scanned. */
  | { readonly kind: "plain"; readonly until: number };

/**
 * Where a quoted cell opening at `open` ends. A quote inside it closes the
 * cell only when the delimiter, a line end or the end of the text follows;
 * "" is one quote. Any other quote (as in `"Granny" Fraser`) shows the
 * opening quote was never a CSV quote, so the cell is plain text, as lenient
 * CSV readers treat it. The same goes when no quote follows at all.
 */
function readOpeningQuote(text: string, open: number, delimiter: string): QuoteReading {
  let at = open + 1;
  for (;;) {
    const quote = text.indexOf('"', at);
    if (quote === -1) return { kind: "plain", until: Number.POSITIVE_INFINITY };
    const next = text[quote + 1];
    if (next === '"') {
      at = quote + 2;
      continue;
    }
    if (next === undefined || next === delimiter || next === "\n" || next === "\r") return { kind: "closes", close: quote };
    return { kind: "plain", until: quote };
  }
}

/** One line of the paste: its raw cells, and the line itself as it was pasted. */
interface PastedRow {
  readonly cells: readonly string[];
  readonly line: string;
}

/**
 * Splits text into records of raw cells. A quoted cell (a quote at the very
 * start of a cell) runs to its closing quote and may hold the delimiter and
 * line ends; "" inside it is one quote. A cell-start quote that is not a CSV
 * quote (see `readOpeningQuote`) is plain text. Line ends are \n, \r\n or \r.
 */
function splitRecords(text: string, delimiter: string): PastedRow[] {
  const records: PastedRow[] = [];
  let cells: string[] = [];
  /** Where the record being read begins. */
  let from = 0;
  let cell = "";
  let atCellStart = true;
  // An opening quote before this position has been found to be plain text;
  // skipping the scan for the ones inside that stretch keeps reading linear.
  let plainUntil = -1;
  let i = 0;

  while (i < text.length) {
    const c = text.charAt(i);
    if (c === '"' && atCellStart && i >= plainUntil) {
      const reading = readOpeningQuote(text, i, delimiter);
      if (reading.kind === "closes") {
        cell = text.slice(i + 1, reading.close).replaceAll('""', '"');
        atCellStart = false;
        i = reading.close + 1;
        continue;
      }
      plainUntil = reading.until;
    }
    if (c === delimiter) {
      cells.push(cell);
      cell = "";
      atCellStart = true;
      i += 1;
    } else if (c === "\n" || c === "\r") {
      cells.push(cell);
      records.push({ cells, line: text.slice(from, i) });
      cells = [];
      cell = "";
      atCellStart = true;
      i += c === "\r" && text.charAt(i + 1) === "\n" ? 2 : 1;
      from = i;
    } else {
      cell += c;
      atCellStart = false;
      i += 1;
    }
  }
  if (cell !== "" || cells.length > 0) {
    cells.push(cell);
    records.push({ cells, line: text.slice(from) });
  }
  return records;
}

function isBlankRecord({ cells }: PastedRow): boolean {
  return cells.every((cell) => cleanCell(cell) === "");
}

/** Drops cells off the end of a row while they are empty. */
function trimTrailingEmpty(cells: readonly string[]): string[] {
  let end = cells.length;
  while (end > 0 && cells[end - 1] === "") end -= 1;
  return cells.slice(0, end);
}

/** A quoted cell written over two or more lines: only a quoted cell can hold a line end once the text is split. */
function runsOverLines({ cells }: PastedRow): boolean {
  return cells.some((cell) => /[\n\r]/u.test(cell));
}

/**
 * Any tab in the text means tab-separated. Otherwise it is comma-separated
 * when every non-blank line has the same number (one or more) of commas
 * outside quotes, and when the first line, split at its commas, is a heading
 * row (by `isHeaderRow`, as below): a row with its last field missing (`Jo Hall`
 * under `Name,Diet`) must not turn every other guest's diet into part of a
 * name. Otherwise it is one name a line, unless `commasDivide` says the commas
 * divide the columns.
 *
 * One name a line is read as it was written, quotes and all, so a nickname
 * keeps its own; but where a quoted cell runs over two lines, the paste is a
 * spreadsheet's column, and its quoted cells are read whole.
 *
 * `written` is true when the text is two cells a line, every line with a
 * comma followed by a space between them ("Fraser, Ailsa"): the way a list is
 * written by hand. A spreadsheet's export puts no space after its comma.
 */
function readCells(
  pasted: string,
  commasDivide: boolean | undefined,
): { readonly rows: string[][]; readonly cellCounts: readonly number[]; readonly firstLine: string; readonly written: boolean; readonly commas: ParsedPaste["commas"] } {
  // A file's own mark at its start would stand before the first cell's quote, which would then be read as text.
  const text = pasted.startsWith("\uFEFF") ? pasted.slice(1) : pasted;
  let records: PastedRow[];
  let written = false;
  let commas: ParsedPaste["commas"] = null;
  if (text.includes("\t")) {
    records = splitRecords(text, "\t");
  } else {
    const byComma = splitRecords(text, ",").filter((r) => !isBlankRecord(r));
    const first = byComma[0]?.cells ?? [];
    const width = first.length;
    if (width >= 2 && byComma.every((r) => r.cells.length === width)) {
      records = byComma;
      written = width === 2 && byComma.every((r) => r.cells[1]?.startsWith(" ") === true);
    } else if (byComma.some((r) => r.cells.length >= 2)) {
      const headed = width >= 2 && isHeaderRow(first.map(cleanCell));
      commas = commasDivide ?? headed ? "divide" : "in-names";
      records = commas === "divide" ? byComma : linesOf(text);
    } else {
      records = byComma.some(runsOverLines) ? byComma : linesOf(text);
    }
  }
  const filled = records.filter((r) => !isBlankRecord(r));
  // Counted before the empty cells at a row's end go: "Smith, Ian," has one more than "Name,Party".
  return {
    rows: filled.map((r) => trimTrailingEmpty(r.cells.map(cleanCell))),
    cellCounts: filled.map((r) => r.cells.length),
    firstLine: filled[0]?.line ?? "",
    written,
    commas,
  };
}

function linesOf(text: string): PastedRow[] {
  return text.split(/\r\n|\n|\r/).map((line) => ({ cells: [line], line }));
}

// ---------------------------------------------------------------------------
// Header and column guesses
// ---------------------------------------------------------------------------

// Cells are cleaned before they are tested: single spaces, trimmed.
/** A surname heading: "surname", "last name", "family name", "last names", "surname(s)". */
const SURNAME_HEADING = /^(?:sur|last|family)\s*names?(?:\(s\))?$/i;
/** A name heading: "name", "names", "name(s)", "guest name", "forename", "given name", "full names", and the surname ones. */
const NAME_HEADING = /^(?:(?:guest|first|fore|christian|given|last|sur|family|full)\s*)?names?(?:\(s\))?$/i;
/** "guest" or "guests" on its own: the name column of a one-column sheet. */
const GUEST_HEADING = /^guests?$/i;
/** A party heading: "household", "party", "group", "family", or two of them as "party/household". */
const PARTY_HEADING = /^(?:household|party|group|family)(?:\s*\/\s*(?:household|party|group|family))?$/i;
/** Headings that only a header row carries: no guest is named like this, and no such column holds a name. */
const HEADER_ONLY_HEADING = new RegExp(
  `^(?:${[
    "(?:table|seat)(?:\\s*(?:no\\.?|number))?",
    "rsvp|response",
    "e-?mails?(?:\\s*address(?:es)?)?",
    "(?:tele)?phone(?:\\s*(?:no\\.?|number))?|tel\\.?|mobile(?:\\s*(?:phone|no\\.?|number))?",
    "diets?|dietary(?:\\s*(?:requirements?|needs?|notes?|information|info))?|allerg(?:y|ies)|allergens?",
    "(?:meal|menu)(?:\\s*(?:choices?|options?|selections?))?",
    "(?:postal\\s*|home\\s*)?address|post\\s*code",
    "notes?|comments?|title",
  ].join("|")})$`,
  "i",
);
/** A heading that is as often an answer, and never the names. */
const ATTENDING = /^attending$/i;
/**
 * Words that head a column and are also ordinary answers in one: a reply of
 * "Attending", a party of "Family", a kind of guest, a meal, an allergy. Beside
 * something that is no heading they do not make the first row one: that would
 * drop the first guest of a sheet copied without its heading row.
 */
const HEADING_OR_ANSWER = /^(?:attending|guests?|family|party|group|household|meal|menu|allerg(?:y|ies)|allergens?)$/i;

function isHeaderCell(cell: string): boolean {
  return NAME_HEADING.test(cell) || GUEST_HEADING.test(cell) || PARTY_HEADING.test(cell) || HEADER_ONLY_HEADING.test(cell);
}

/**
 * Whether a row of clean cells is the heading: it holds a word that only heads
 * a column, or nothing but words that can, or "Guest" where the names stand
 * first.
 */
function isHeaderRow(row: readonly string[]): boolean {
  const filled = row.filter((cell) => cell !== "");
  const [firstCell = ""] = filled;
  return filled.some((cell) => isHeaderCell(cell) && !HEADING_OR_ANSWER.test(cell))
    || (filled.length > 0 && filled.every((cell) => isHeaderCell(cell) || HEADING_OR_ANSWER.test(cell)))
    || GUEST_HEADING.test(firstCell);
}

function findColumn(header: readonly string[], test: (cell: string, at: number) => boolean): number | null {
  const at = header.findIndex(test);
  return at === -1 ? null : at;
}

interface Guess {
  readonly nameColumn: number | null;
  readonly secondNameColumn: number | null;
  readonly partyColumn: number | null;
}

const NO_HEADER_GUESS: Guess = { nameColumn: 0, secondNameColumn: null, partyColumn: null };

/** "Fraser, Ailsa": the name is column 2, then column 1, so "Ailsa Fraser" is added. */
const SURNAME_FIRST_GUESS: Guess = { nameColumn: 1, secondNameColumn: 0, partyColumn: null };

/**
 * One name word: letters of any script (with their marks), and hyphens or
 * apostrophes, straight or curly, only between letters. No digit, "@", full
 * stop or other punctuation, so an email address, a telephone number or a
 * number is never taken for a name. The two hyphens that look like "-" are
 * written as escapes (U+2010 hyphen, U+2011 non-breaking hyphen): they are
 * matched here, never drawn, and are told apart only that way.
 */
const NAME_WORD = /^\p{L}\p{M}*(?:[-\u2010\u2011'’]?\p{L}\p{M}*)*$/u;

/** Two cells, each one name word: a surname and a first name, as a list written by hand has them. */
function isTwoSingleWords(row: readonly string[]): boolean {
  return row.length === 2 && row.every((cell) => NAME_WORD.test(cell));
}

/**
 * The columns by their headings. With no name heading it knows, the reader
 * passes over every heading it knows is something else (a diet, a party) and
 * takes the first it does not know, such as "Attendee", then the first column
 * with no heading at all. When neither is there, no column is chosen.
 */
function guessColumns(headings: readonly string[], columnCount: number): Guess {
  const header = Array.from({ length: columnCount }, (_, at) => headings[at] ?? "");
  const notAName = (cell: string): boolean => HEADER_ONLY_HEADING.test(cell) || ATTENDING.test(cell) || PARTY_HEADING.test(cell);
  const nameColumn =
    findColumn(header, (cell) => (NAME_HEADING.test(cell) && !SURNAME_HEADING.test(cell)) || GUEST_HEADING.test(cell)) ??
    findColumn(header, (cell) => NAME_HEADING.test(cell)) ??
    findColumn(header, (cell) => cell !== "" && !notAName(cell)) ??
    findColumn(header, (cell) => cell === "") ??
    // A one-column sheet headed "Family" or "Party" is its list of names.
    (header.length === 1 && header.some((cell) => PARTY_HEADING.test(cell)) ? 0 : null);
  const secondNameColumn = findColumn(header, (cell, at) => at !== nameColumn && SURNAME_HEADING.test(cell));
  const partyColumn = findColumn(
    header,
    (cell, at) => at !== nameColumn && at !== secondNameColumn && PARTY_HEADING.test(cell),
  );
  return { nameColumn, secondNameColumn, partyColumn };
}

// ---------------------------------------------------------------------------
// parsePaste
// ---------------------------------------------------------------------------

/**
 * Reads pasted text into cells, drops a header row if there is one, and
 * guesses the name, second-name and party columns from that header. Without a
 * header the guess is the first column alone, except for a list written
 * surname first by hand: no tab, every line two single words with a comma and
 * a space between them ("Fraser, Ailsa"), read as column 2 then column 1. The
 * page shows the first guest as it will be added, whatever the guess.
 *
 * The first row is a header when its cells say so (see `isHeaderRow`), and the
 * page says which line that was. `opts.header` overrules that test: true takes
 * the first row as the header, false takes it as a guest. `opts.commasDivide`
 * settles what commas mean where the text does not (see `ParsedPaste.commas`);
 * it is not looked at anywhere else.
 */
export function parsePaste(text: string, opts?: { readonly header?: boolean; readonly commasDivide?: boolean }): ParsedPaste {
  const { rows: all, cellCounts, firstLine, written, commas } = readCells(text, opts?.commasDivide);
  const columnCount = all.reduce((widest, row) => Math.max(widest, row.length), 0);
  const first = all[0];
  const isHeader = opts?.header ?? (first !== undefined && isHeaderRow(first));
  const header = isHeader && first !== undefined ? first : null;
  const rows = header === null ? all : all.slice(1);
  const [headingCells = 0, ...rowCells] = cellCounts;
  const longRows = header !== null && commas === "divide" ? rowCells.flatMap((cells, at) => (cells > headingCells ? [at] : [])) : [];
  let guess: Guess;
  if (header !== null) guess = guessColumns(header, columnCount);
  else if (written && rows.every(isTwoSingleWords)) guess = SURNAME_FIRST_GUESS;
  else guess = NO_HEADER_GUESS;
  return { rows, columnCount, hadHeader: header !== null, headingLine: header === null ? null : firstLine, commas, longRows, ownFile: header !== null && isExportHeading(header), ...guess };
}

// ---------------------------------------------------------------------------
// takeNames
// ---------------------------------------------------------------------------

function cellAt(row: readonly string[], column: number | null): string {
  if (column === null || !Number.isInteger(column) || column < 0) return "";
  return row[column] ?? "";
}

/** How many of the picked columns are real columns of this paste, each counted once. */
function takenColumnCount(columnCount: number, pick: ColumnPick): number {
  const used = new Set<number>();
  for (const column of [pick.nameColumn, pick.secondNameColumn, pick.partyColumn]) {
    if (column !== null && Number.isInteger(column) && column >= 0 && column < columnCount) used.add(column);
  }
  return used.size;
}

/** The page's own file, with its columns as the page wrote them: anything else the planner picks makes it a sheet like any other. */
function readsOwnFile(parsed: ParsedPaste, pick: ColumnPick): boolean {
  return parsed.ownFile && pick.nameColumn === 0 && pick.secondNameColumn === null && pick.partyColumn === 1;
}

/** A guest's table number and seat from the page's own file, or neither where either is missing. */
function placeIn(row: readonly string[]): { readonly table?: number; readonly seat?: number } {
  const table = cellAt(row, 2);
  const seat = cellAt(row, 3);
  return /^\d+$/u.test(table) && /^\d+$/u.test(seat) ? { table: Number(table), seat: Number(seat) } : {};
}

/**
 * Takes names and parties from the picked columns, nothing else: but for a
 * list downloaded from this page, whose tables and seats come too, so that it
 * can stand in for a list this browser did not keep. A name over
 * the limit is refused and counted, never cut; a party label over its limit
 * is cut and the guest kept. Rows past `roomLeft` (never more than the list
 * limit) are counted, not taken. With no column chosen for the name nothing is
 * taken, and no row is counted as left out.
 */
export function takeNames(parsed: ParsedPaste, pick: ColumnPick, roomLeft: number): Taken {
  if (pick.nameColumn === null) {
    return {
      guests: [],
      droppedColumns: Math.max(0, parsed.columnCount - takenColumnCount(parsed.columnCount, pick)),
      skipped: { blank: 0, tooLong: 0, overLimit: 0 },
    };
  }
  const room = Number.isNaN(roomLeft) ? 0 : Math.max(0, Math.min(Math.floor(roomLeft), GUESTS_MAX));
  const secondColumn = pick.secondNameColumn === pick.nameColumn ? null : pick.secondNameColumn;
  const own = readsOwnFile(parsed, pick);
  const longRows = new Set(parsed.longRows);
  const guests: TakenGuest[] = [];
  let fromLongRow: TakenGuest | undefined;
  let blank = 0;
  let tooLong = 0;
  let overLimit = 0;

  for (const [at, row] of parsed.rows.entries()) {
    const cell = cellAt(row, pick.nameColumn);
    const first = own ? unguarded(cell) : cell;
    const second = cellAt(row, secondColumn);
    const parts = pick.secondFirst ? [second, first] : [first, second];
    const name = parts.filter((part) => part !== "").join(" ");
    if (name === "") {
      blank += 1;
    } else if (overNameLimit(name)) {
      tooLong += 1;
    } else if (guests.length >= room) {
      overLimit += 1;
    } else {
      const party = cellAt(row, pick.partyColumn);
      const guest: TakenGuest = { name, party: firstChars(own ? unguarded(party) : party, PARTY_MAX), ...(own ? placeIn(row) : {}) };
      guests.push(guest);
      if (longRows.has(at)) fromLongRow ??= guest;
    }
  }

  return {
    guests,
    droppedColumns: own ? 0 : Math.max(0, parsed.columnCount - takenColumnCount(parsed.columnCount, { ...pick, secondNameColumn: secondColumn })),
    ...(fromLongRow === undefined ? {} : { fromLongRow }),
    skipped: { blank, tooLong, overLimit },
  };
}
