import { createHash } from "node:crypto";
import {
  PAPER_MARK_UNREADABLE,
  SHEET_PAPER_FINGERPRINT_LENGTH,
  type HallkeeperSheetV2,
  type ManifestRowV2,
  type SheetLineChange,
  type SheetLineChanges,
} from "@omnitwin/types";

// ---------------------------------------------------------------------------
// The lines of an approved sheet that the venue changed, laid over it
//
// A change is a record of its own (sheet_line_changes, migration 0132). The
// approved sheet is read as it was frozen, and what has been changed since,
// for the event it is read for, is laid over it here: the rows then carry the
// number and the note that hold, and `lineChanges` says what the plan shows,
// what was changed, by whom and when (@omnitwin/types sheet-line-changes.ts).
//
// Everything here is pure: the rows come from services/sheet-line-changes.ts,
// and nothing here is ever given to createSnapshot, so no change reaches what
// a version freezes, its hash or its number.
// ---------------------------------------------------------------------------

/** One change as it is on record. */
export interface LineChangeRecord {
  readonly number: number;
  readonly rowKey: string;
  readonly wasQuantity: number;
  readonly nowQuantity: number;
  readonly noteChanged: boolean;
  /** Null where the note was not changed, and once its words are removed. */
  readonly note: string | null;
  /** Which note the line has after this change: 0 the approved sheet's, else the number of the change that brought it. */
  readonly noteFrom: number;
  readonly why: string | null;
  readonly by: string | null;
  readonly byId: string;
  readonly at: Date;
  readonly pressKey: string;
}

/** The changes of one approved version for one event, in their order. */
export interface LineChangesMade {
  readonly eventId: string;
  readonly made: readonly LineChangeRecord[];
}

/** Who reads the sheet: one of the venue's own people, or somebody from outside it, who is told less. */
export type LineChangesReader =
  | { readonly kind: "venue"; readonly userId: string | null; readonly mayChange: boolean }
  | { readonly kind: "outside" };

/** The venue's own paper and counts, read for nobody in particular. */
export const FOR_THE_VENUE: LineChangesReader = { kind: "venue", userId: null, mayChange: false };

/** How a changed line stands. */
export interface LineState {
  readonly quantity: number;
  /** Null once the words of a changed note are no longer kept. */
  readonly note: string | null;
  readonly noteFrom: number;
  /** The number of its last change; 0 before any. */
  readonly last: number;
}

interface PlacedRow { readonly row: ManifestRowV2; readonly zone: string }

function rowsOf(sheet: HallkeeperSheetV2): readonly PlacedRow[] {
  return sheet.phases.flatMap((phase) => phase.zones.flatMap((zone) => zone.rows.map((row) => ({ row, zone: zone.zone }))));
}

/** A sheet's line by its key, with its place in the room; undefined when the sheet has none. */
export function lineOf(sheet: HallkeeperSheetV2, rowKey: string): PlacedRow | undefined {
  return rowsOf(sheet).find((placed) => placed.row.key === rowKey);
}

/** A line as these changes leave it. `approved` is its row in the approved sheet. */
export function lineStateOf(approved: Pick<ManifestRowV2, "key" | "qty" | "notes">, made: readonly LineChangeRecord[]): LineState {
  let state: LineState = { quantity: approved.qty, note: approved.notes, noteFrom: 0, last: 0 };
  for (const change of made) {
    if (change.rowKey !== approved.key) continue;
    state = {
      quantity: change.nowQuantity,
      // Changed back to the approved note, it is the approved sheet's own words that stand, as they are kept there now.
      note: !change.noteChanged ? state.note : change.noteFrom === 0 ? approved.notes : change.note,
      noteFrom: change.noteFrom,
      last: change.number,
    };
  }
  return state;
}

/**
 * Which note a change leaves its line with: the approved sheet's when it says
 * the same, an earlier change's when that brought the same words, else its
 * own. Written with the change, because the words can be removed later.
 */
export function noteFromOf(approvedNote: string, made: readonly LineChangeRecord[], rowKey: string, note: string, number: number): number {
  if (note === approvedNote) return 0;
  return made.find((change) => change.rowKey === rowKey && change.noteChanged && change.note === note)?.noteFrom ?? number;
}

// ---------------------------------------------------------- what a page gets --

/**
 * Notes of the approved sheet that no line has any more, because the only
 * lines of their own that carried them have another note now.
 */
function notesGone(sheet: HallkeeperSheetV2, states: ReadonlyMap<string, LineState>): ReadonlySet<string> {
  const gone = new Set<string>();
  for (const { row } of rowsOf(sheet)) {
    const state = states.get(row.key);
    if (state !== undefined && state.noteFrom !== 0) for (const part of row.notes.split(NOTE_SEPARATOR)) gone.add(part.trim());
  }
  if (gone.size === 0) return gone;
  for (const { row } of rowsOf(sheet)) {
    if (row.isAccessory) continue;
    const state = states.get(row.key);
    const note = state === undefined ? row.notes : state.note ?? "";
    for (const part of note.split(NOTE_SEPARATOR)) gone.delete(part.trim());
  }
  gone.delete("");
  return gone;
}

const NOTE_SEPARATOR = " · ";

/** The sheet with the numbers and notes that hold in its rows. Everything else of it stays as it was approved. */
function withStates(sheet: HallkeeperSheetV2, states: ReadonlyMap<string, LineState>): HallkeeperSheetV2 {
  const gone = notesGone(sheet, states);
  const asItStands = (row: ManifestRowV2): ManifestRowV2 => {
    const state = states.get(row.key);
    if (state !== undefined) return { ...row, qty: state.quantity, notes: state.note ?? "" };
    // A table's linen repeats the table's note. Once that note is another, the
    // old words go from the linen too, so that no two lines contradict each
    // other; a note that any other line of its own still carries stays.
    if (!row.isAccessory || gone.size === 0 || row.notes === "") return row;
    const kept = row.notes.split(NOTE_SEPARATOR).filter((part) => !gone.has(part.trim())).join(NOTE_SEPARATOR);
    return kept === row.notes ? row : { ...row, notes: kept };
  };
  return {
    ...sheet,
    phases: sheet.phases.map((phase) => ({ ...phase, zones: phase.zones.map((zone) => ({ ...zone, rows: zone.rows.map(asItStands) })) })),
  };
}

/** The changes as the venue's own people are told them. `sheet` is the approved sheet they were made on. */
export function changesTold(sheet: HallkeeperSheetV2, made: readonly LineChangeRecord[], userId: string | null): SheetLineChange[] {
  return made.map((change, index) => {
    const placed = lineOf(sheet, change.rowKey);
    const before = placed === undefined ? null : lineStateOf(placed.row, made.slice(0, index)).note;
    const mine = userId !== null && change.byId === userId;
    return {
      number: change.number,
      rowKey: change.rowKey,
      name: placed?.row.name ?? change.rowKey.split("|")[2] ?? change.rowKey,
      zone: placed?.zone ?? "",
      wasQuantity: change.wasQuantity,
      nowQuantity: change.nowQuantity,
      ...(change.noteChanged ? { note: { was: before, now: change.noteFrom === 0 ? placed?.row.notes ?? null : change.note } } : {}),
      why: change.why,
      by: change.by,
      mine,
      at: change.at.toISOString(),
      ...(mine ? { press: change.pressKey } : {}),
    };
  });
}

/** An earlier version's changes that the sheet read here does not have. */
export interface ChangesLeftBehind {
  readonly version: number;
  /** That version's own sheet, for the names of its lines. */
  readonly sheet: HallkeeperSheetV2;
  readonly made: readonly LineChangeRecord[];
}

/**
 * The sheet as it is served: the approved one with these changes laid over
 * it, and what this reader is told of them. `version` is the approved version
 * read; null for a sheet that is not approved, which has no changes of its own
 * and can only say what the version before it had.
 */
export function layChangesOver(
  sheet: HallkeeperSheetV2,
  { version, eventId, made, earlier, reader }: {
    readonly version: number | null;
    readonly eventId: string | null;
    readonly made: readonly LineChangeRecord[];
    readonly earlier: ChangesLeftBehind | null;
    readonly reader: LineChangesReader;
  },
): HallkeeperSheetV2 {
  const states = new Map<string, LineState>();
  for (const { row } of rowsOf(sheet)) {
    const state = lineStateOf(row, made);
    if (state.last > 0) states.set(row.key, state);
  }
  const laid = states.size === 0 ? sheet : withStates(sheet, states);
  const lines = rowsOf(sheet).flatMap(({ row }) => {
    const state = states.get(row.key);
    return state === undefined ? [] : [{ row, state }];
  });

  if (reader.kind === "outside") {
    // Which lines differ from the plan they may own, and nothing of who, when or what a line said before.
    const differ = lines.filter(({ row, state }) => state.quantity !== row.qty || state.noteFrom !== 0);
    if (differ.length === 0) return laid;
    return {
      ...laid,
      lineChanges: {
        version, eventId: null, mayChange: false, made: [], earlier: null,
        lines: differ.map(({ row, state }) => ({ rowKey: row.key, onPlan: row.qty, noteChanged: state.noteFrom !== 0 })),
      },
    };
  }

  const told: SheetLineChanges = {
    version,
    eventId,
    mayChange: reader.mayChange,
    lines: lines.map(({ row, state }) => ({
      rowKey: row.key,
      onPlan: row.qty,
      noteChanged: state.noteFrom !== 0,
      ...(state.noteFrom === 0 ? {} : { approvedNote: row.notes }),
      last: state.last,
    })),
    made: changesTold(sheet, made, reader.userId),
    earlier: earlier === null || earlier.made.length === 0
      ? null
      : { version: earlier.version, made: changesTold(earlier.sheet, earlier.made, reader.userId) },
  };
  // An unapproved sheet with nothing to say of an earlier version says nothing.
  return version === null && told.earlier === null ? laid : { ...laid, lineChanges: told };
}

// ----------------------------------------------------------- checks and notes --

/** Which of a line's notes stood after the first `read` changes of its sheet: 0 the approved one. */
export function noteAfter(made: readonly LineChangeRecord[], rowKey: string, read: number): number {
  return made.filter((change) => change.rowKey === rowKey && change.number <= read).at(-1)?.noteFrom ?? 0;
}

/** Which of a line's notes stood at a moment. */
function noteAt(made: readonly LineChangeRecord[], rowKey: string, at: Date): number {
  return made.filter((change) => change.rowKey === rowKey && change.at.getTime() <= at.getTime()).at(-1)?.noteFrom ?? 0;
}

/**
 * Whether a check was given to the note its line has now. A check says what
 * number it was given to, and tickStandsFor asks that; it says when it was
 * given, and that answers for the note. One given to the note that is back
 * again stands again, as one given to a number does.
 */
export function givenToThisNote(made: readonly LineChangeRecord[], rowKey: string, checkedAt: Date): boolean {
  return noteAt(made, rowKey, checkedAt) === noteAfter(made, rowKey, Number.MAX_SAFE_INTEGER);
}

/** The last change that gave a line another note than it had after `read` changes, or null when it has the same. */
export function noteChangeSince(made: readonly LineChangeRecord[], rowKey: string, read: number): LineChangeRecord | null {
  if (noteAfter(made, rowKey, read) === noteAfter(made, rowKey, Number.MAX_SAFE_INTEGER)) return null;
  return made.filter((change) => change.rowKey === rowKey && change.noteChanged).at(-1) ?? null;
}

// ------------------------------------------------------------- printed copies --
// What an approved copy's link says of its lines.
//
// The link carries, in `l`, a mark of the event the copy was printed for and
// of how its changed lines stood: 16 hex characters of a SHA-256 digest under
// this file's own prefix, as the hours' mark is made
// (services/sheet-paper-check.ts). The layout's id is in the digest, and the
// link carries neither it nor the event, so nobody can work out from a copy
// which line was changed, or to what.
//
// It marks how the lines stand and not how they came to: a line that was
// changed and changed back is again the line that was printed. A note is
// marked by which one it is (note_from), never by its words, so that a note
// whose words are removed later is still the note on the copy.
//
// The derivation is fixed for good: a copy printed today must still be
// answered.
// ---------------------------------------------------------------------------

const PRINTED_LINES_PREFIX = "venviewer:sheet-paper:lines:v1:";

/** Where a mark is made: one version of one layout's sheet, for one event. */
export interface PrintedFor {
  readonly configId: string;
  readonly snapshotId: string;
  readonly eventId: string;
}

/** The lines that differ from the approved sheet after these changes. Worked out from the changes alone: the first change of a line says what the approved sheet said. */
function differing(made: readonly LineChangeRecord[]): readonly (readonly [string, number, number])[] {
  const approved = new Map<string, number>();
  const now = new Map<string, readonly [string, number, number]>();
  for (const change of made) {
    if (!approved.has(change.rowKey)) approved.set(change.rowKey, change.wasQuantity);
    now.set(change.rowKey, [change.rowKey, change.nowQuantity, change.noteFrom]);
  }
  return [...now.values()]
    .filter(([rowKey, quantity, noteFrom]) => quantity !== approved.get(rowKey) || noteFrom !== 0)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

/** Whether any line stands otherwise than it was approved. */
export function anyLineDiffers(made: readonly LineChangeRecord[]): boolean {
  return differing(made).length > 0;
}

/** The mark an approved copy's link carries for its lines, with these changes on it. */
export function printedLinesMark(copy: PrintedFor, made: readonly LineChangeRecord[]): string {
  return createHash("sha256")
    .update(`${PRINTED_LINES_PREFIX}${copy.configId.toLowerCase()}:${copy.snapshotId.toLowerCase()}:${copy.eventId.toLowerCase()}:${JSON.stringify(differing(made))}`, "utf8")
    .digest("hex")
    .slice(0, SHEET_PAPER_FINGERPRINT_LENGTH);
}

/**
 * What can be said of the lines of a copy of the version in force.
 *
 * `events` holds each event the sheet is or was read for, with its changes,
 * and whether the layout still serves it. A copy that carries a mark is one
 * event's, as it stood after some number of its changes: the last, and it is
 * right; an earlier one, and a line has changed since. A mark that is none of
 * these was altered, or is of an event that never had a change: nothing is
 * said.
 *
 * A copy without a mark was printed for no event, or by a release before
 * marks, so without any change on it. Where no line differs it is right. Where
 * one does, it is known to be old only if the layout serves one event. A mark
 * that cannot be read says neither: the copy is right for certain only where
 * no line was ever changed.
 */
export function linesOnCopy(
  mark: string | undefined,
  copy: Omit<PrintedFor, "eventId">,
  events: readonly (LineChangesMade & { readonly served: boolean })[],
): "as_printed" | "changed" | "may_have_changed" | null {
  if (mark === PAPER_MARK_UNREADABLE) return events.some((event) => event.made.length > 0) ? "may_have_changed" : "as_printed";
  if (mark === undefined) {
    const served = events.filter((event) => event.served);
    const differ = served.filter((event) => anyLineDiffers(event.made));
    if (differ.length === 0) return "as_printed";
    return served.length === 1 ? "changed" : "may_have_changed";
  }
  let earlier = false;
  for (const { eventId, made } of events) {
    const at = { ...copy, eventId };
    if (printedLinesMark(at, made) === mark) return "as_printed";
    earlier ||= made.some((_, count) => printedLinesMark(at, made.slice(0, count)) === mark);
  }
  return earlier ? "changed" : null;
}
