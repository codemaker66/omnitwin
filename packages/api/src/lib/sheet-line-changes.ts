import { createHash } from "node:crypto";
import {
  PAPER_MARK_UNREADABLE,
  SHEET_PAPER_FINGERPRINT_LENGTH,
  type HallkeeperSheetV2,
  type ManifestRowV2,
  type OtherPlanChanges,
  type SheetLineChange,
  type SheetLineChanges,
  type SheetPaperCheckResult,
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
  /**
   * Which note the line has after this change: 0 the approved sheet's, else
   * the number of the change that brought it. That is another line's where
   * this one was put back to repeating it.
   */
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

/** How a line stands. */
export interface LineState {
  readonly quantity: number;
  /** Null once the words of a changed note are no longer kept. */
  readonly note: string | null;
  /** Whether that is another note than the approved one. */
  readonly noteChanged: boolean;
  /** Which note its own changes left it with, as that is kept with each: 0 the approved sheet's. */
  readonly noteFrom: number;
  /** The number of the change of another line whose note it repeats; 0 where it repeats none that was changed. */
  readonly noteBy: number;
  /** The number of the last change of anything it says; 0 before any. */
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

// ------------------------------------------------------------ a line's note --
//
// The cloths' line repeats the note of the tables they go on
// (services/manifest-generator-v2.ts), so it repeats the one that stands: as
// long as the cloths have no note of their own, the tables' new words take the
// place of the old ones there too. Somebody can give them one, and take it
// back: once their line says again what it would by repeating, it repeats.
// What the sheet does not say
// is which tables a cloth goes on. It is read from what it does say: the same
// part of the room, and the approved words on both lines. Where another line
// there still carries the old words, they stay beside the new ones: a note can
// be about somebody's health, and two notes are better than one too few.
//
// Tables that had no note and are given one share no words with any cloth, so
// theirs do not get it.
// ---------------------------------------------------------------------------

/** How the generator joins the notes of a line's pieces. */
const NOTE_SEPARATOR = " · ";

/** One note of a line; the number of the change that brought it once its words are no longer kept. */
type NotePiece = string | number;

/** Each of a note's pieces once: a planner can write the separator into one, and the same words into two. */
function notePieces(note: string): string[] {
  return [...new Set(note.split(NOTE_SEPARATOR).map((piece) => piece.trim()).filter((piece) => piece !== ""))];
}

/** Whether two notes are the same to whoever reads them. */
function sameWords(one: string, other: string): boolean {
  const words = (note: string): string => note.replace(/\s+/gu, " ").trim();
  return words(one) === words(other);
}

/** Whether a change of a line's note left it with words of its own, and not with the approved sheet's or another line's. */
function gaveOwnWords(made: readonly LineChangeRecord[], { rowKey, noteFrom }: Pick<LineChangeRecord, "rowKey" | "noteFrom">): boolean {
  return noteFrom !== 0 && made.some((change) => change.number === noteFrom && change.rowKey === rowKey);
}

/** The note a line's own last change of it left it with, or undefined where nobody has changed its own. */
function ownNote(made: readonly LineChangeRecord[], rowKey: string): LineChangeRecord | undefined {
  return made.filter((change) => change.rowKey === rowKey && change.noteChanged).at(-1);
}

/** What an accessory's line says while its note is only the repeated one, after these changes. */
function repeatedPieces(approved: readonly string[], lines: readonly ManifestRowV2[], made: readonly LineChangeRecord[]): readonly NotePiece[] {
  const now = lines.map((row): { readonly was: readonly NotePiece[]; readonly changed: boolean; readonly says: readonly NotePiece[] } => {
    const change = ownNote(made, row.key);
    const approvedStands = change === undefined || change.noteFrom === 0;
    return {
      was: notePieces(row.notes),
      changed: !approvedStands,
      says: approvedStands ? notePieces(row.notes) : change.note === null ? [change.noteFrom] : notePieces(change.note),
    };
  });
  const carried = new Set(now.flatMap((line) => line.says));
  const pieces = approved.flatMap((piece): readonly NotePiece[] => {
    const changed = now.filter((line) => line.changed && line.was.includes(piece));
    return [...(changed.length === 0 || carried.has(piece) ? [piece] : []), ...changed.flatMap((line) => line.says)];
  });
  return [...new Set(pieces)];
}

interface NoteNow {
  readonly note: string | null;
  /** Names the note, to be held against what the line said at another moment. */
  readonly which: string;
  /** The last change that gave the line another note than it had, its own or that of a line whose note it repeats. */
  readonly by: LineChangeRecord | null;
  /** The change of another line that it repeats. */
  readonly repeats: LineChangeRecord | null;
}

/** A line's note after these changes. `sheet` is the approved one; null where it cannot be read, and then only the line's own changes are known. */
function noteNow(sheet: HallkeeperSheetV2 | null, made: readonly LineChangeRecord[], rowKey: string): NoteNow {
  const placed = sheet === null ? undefined : lineOf(sheet, rowKey);
  const approved = placed?.row.notes ?? "";
  const named = (pieces: readonly NotePiece[]): string => JSON.stringify(pieces);
  const approvedPieces = notePieces(approved);
  // The lines whose notes it repeats: none, but for an accessory's.
  const lines = sheet === null || placed?.row.isAccessory !== true || approvedPieces.length === 0
    ? []
    : rowsOf(sheet).filter((other) => other.zone === placed.zone && !other.row.isAccessory).map((other) => other.row);
  let pieces: readonly NotePiece[] = approvedPieces;
  let repeats: LineChangeRecord | null = null;
  let own: LineChangeRecord | null = null;
  let by: LineChangeRecord | null = null;
  for (const [index, change] of made.entries()) {
    if (!change.noteChanged) continue;
    if (change.rowKey === rowKey) {
      own = gaveOwnWords(made, change) ? change : null;
      by = change;
      continue;
    }
    if (lines.length === 0) continue;
    // Followed also while the line has words of its own: they can be taken back.
    const after = repeatedPieces(approvedPieces, lines, made.slice(0, index + 1));
    if (named(after) === named(pieces)) continue;
    pieces = after;
    repeats = change;
    if (own === null) by = change;
  }
  if (own !== null) return { note: own.note, which: named(own.note === null ? [own.noteFrom] : notePieces(own.note)), by, repeats: null };
  // The approved sheet's own words, as they are kept there now.
  if (named(pieces) === named(approvedPieces)) return { note: approved, which: named(approvedPieces), by, repeats };
  const words = pieces.filter((piece) => typeof piece === "string");
  return { note: words.length === 0 && pieces.length > 0 ? null : words.join(NOTE_SEPARATOR), which: named(pieces), by, repeats };
}

/** A line of the approved sheet as these changes leave it, its note as the sheet is served with it. */
export function lineStateOf(sheet: HallkeeperSheetV2, row: Pick<ManifestRowV2, "key" | "qty" | "notes">, made: readonly LineChangeRecord[]): LineState {
  const last = made.filter((change) => change.rowKey === row.key).at(-1);
  const { note, by, repeats } = noteNow(sheet, made, row.key);
  return {
    quantity: last?.nowQuantity ?? row.qty,
    note,
    noteChanged: note !== row.notes,
    noteFrom: last?.noteFrom ?? 0,
    noteBy: repeats?.number ?? 0,
    last: Math.max(last?.number ?? 0, by?.number ?? 0),
  };
}

/**
 * Which note a change leaves its line with: the one it would have if nobody
 * had changed its own, when it says the same as that; an earlier change's when
 * that brought the same words; else its own. The first is the approved sheet's
 * for most lines. For one that repeats others it is theirs, and the line goes
 * on repeating them: cloths that were given a note by mistake, and put back,
 * have the tables' next one. Written with the change, because the words can be
 * removed later.
 *
 * The approved words written on a line that has repeated others since are that
 * line's own from then on: a copy printed in between said the others, and its
 * mark (below) has to be another one.
 */
export function noteFromOf(sheet: HallkeeperSheetV2, made: readonly LineChangeRecord[], rowKey: string, note: string, number: number): number {
  const without = noteNow(sheet, made.filter((change) => change.rowKey !== rowKey), rowKey);
  if (without.note !== null && sameWords(without.note, note)) return without.repeats?.number ?? 0;
  return made.find((change) => change.rowKey === rowKey && change.note === note && gaveOwnWords(made, change))?.noteFrom ?? number;
}

// ---------------------------------------------------------- what a page gets --

/** The sheet with the numbers and notes that hold in its rows. Everything else of it stays as it was approved. */
function withStates(sheet: HallkeeperSheetV2, states: ReadonlyMap<string, LineState>): HallkeeperSheetV2 {
  const asItStands = (row: ManifestRowV2): ManifestRowV2 => {
    const state = states.get(row.key);
    return state === undefined ? row : { ...row, qty: state.quantity, notes: state.note ?? "" };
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
    const before = placed === undefined ? null : lineStateOf(sheet, placed.row, made.slice(0, index)).note;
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

/** A change on another plan's sheet, and whether somebody has looked at it since. */
export interface OtherPlanRecord extends LineChangeRecord { readonly lookedAt: Date | null }

/**
 * What another plan of the room has, for the same event, that a sheet approved
 * at `approvedAt` does not (null: it is not approved yet). A change made after
 * that is of a plan in use beside this one, and nothing is said of it. `sheet`
 * is the other plan's own approved one, for the names of its lines.
 */
export function changesOnOtherPlan(sheet: HallkeeperSheetV2, made: readonly OtherPlanRecord[], approvedAt: Date | null, userId: string | null): readonly SheetLineChange[] {
  const differ = differingLines(made);
  const missed = new Set(made
    .filter((change) => change.lookedAt === null && differ.has(change.rowKey) && (approvedAt === null || change.at.getTime() < approvedAt.getTime()))
    .map((change) => change.number));
  return changesTold(sheet, made, userId).filter((change) => missed.has(change.number));
}

/**
 * The sheet as it is served: the approved one with these changes laid over
 * it, and what this reader is told of them. `version` is the approved version
 * read; null for a sheet that is not approved, which has no changes of its own
 * and can only say what another plan has.
 */
export function layChangesOver(
  sheet: HallkeeperSheetV2,
  { version, eventId, made, changedForAnEvent, otherPlans = [], reader }: {
    readonly version: number | null;
    readonly eventId: string | null;
    readonly made: readonly LineChangeRecord[];
    /** Where this sheet stands for no event: whether a line of it was changed for one. */
    readonly changedForAnEvent: boolean;
    readonly otherPlans?: readonly OtherPlanChanges[];
    readonly reader: LineChangesReader;
  },
): HallkeeperSheetV2 {
  const states = new Map<string, LineState>();
  for (const { row } of rowsOf(sheet)) {
    const state = lineStateOf(sheet, row, made);
    if (state.last > 0) states.set(row.key, state);
  }
  const laid = states.size === 0 ? sheet : withStates(sheet, states);
  const lines = rowsOf(sheet).flatMap(({ row }) => {
    const state = states.get(row.key);
    return state === undefined ? [] : [{ row, state }];
  });

  if (reader.kind === "outside") {
    // Which lines differ from the plan they may own, and nothing of who, when or what a line said before.
    const differ = lines.filter(({ row, state }) => state.quantity !== row.qty || state.noteChanged);
    if (differ.length === 0 && !changedForAnEvent) return laid;
    return {
      ...laid,
      lineChanges: {
        version, eventId: null, mayChange: false, made: [], otherPlans: [],
        ...(changedForAnEvent ? { changedForEvent: "ask_the_venue" } : {}),
        lines: differ.map(({ row, state }) => ({ rowKey: row.key, onPlan: row.qty, noteChanged: state.noteChanged })),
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
      noteChanged: state.noteChanged,
      ...(state.noteChanged ? { approvedNote: row.notes } : {}),
      last: state.last,
      ...(state.noteBy === 0 ? {} : { noteBy: state.noteBy }),
    })),
    made: changesTold(sheet, made, reader.userId),
    ...(changedForAnEvent ? { changedForEvent: "open_its_event" } : {}),
    otherPlans: [...otherPlans],
  };
  // An unapproved sheet with nothing to say of another plan says nothing.
  return version === null && otherPlans.length === 0 ? laid : { ...laid, lineChanges: told };
}

// ----------------------------------------------------------- checks and notes --

/** The changes a sheet's checks are held against. `sheet` is the approved one they were made on, which says whose note a line repeats; null where it cannot be read. */
export interface ChangesHeld {
  readonly sheet: HallkeeperSheetV2 | null;
  readonly made: readonly LineChangeRecord[];
}

/** The change that gave a line the note it has now, or null before any. For cloths that repeat their tables' note that is the tables' change. */
export function noteChangeOf({ sheet, made }: ChangesHeld, rowKey: string): LineChangeRecord | null {
  return noteNow(sheet, made, rowKey).by;
}

/**
 * Whether a check was given to the note its line has now. A check says what
 * number it was given to, and tickStandsFor asks that; it says when it was
 * given, and that answers for the note. One given to the note that is back
 * again stands again, as one given to a number does.
 */
export function givenToThisNote({ sheet, made }: ChangesHeld, rowKey: string, checkedAt: Date): boolean {
  const then = made.filter((change) => change.at.getTime() <= checkedAt.getTime());
  return noteNow(sheet, then, rowKey).which === noteNow(sheet, made, rowKey).which;
}

/** The last change that gave a line another note than it had after `read` changes, or null when it has the same. */
export function noteChangeSince({ sheet, made }: ChangesHeld, rowKey: string, read: number): LineChangeRecord | null {
  const now = noteNow(sheet, made, rowKey);
  return noteNow(sheet, made.filter((change) => change.number <= read), rowKey).which === now.which ? null : now.by;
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
// whose words are removed later is still the note on the copy. A line that
// repeats the note of another has none of its own to mark: the other's says it.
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
    now.set(change.rowKey, [change.rowKey, change.nowQuantity, gaveOwnWords(made, change) ? change.noteFrom : 0]);
  }
  return [...now.values()]
    .filter(([rowKey, quantity, noteFrom]) => quantity !== approved.get(rowKey) || noteFrom !== 0)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

/** The lines that stand otherwise than they were approved. */
export function differingLines(made: readonly LineChangeRecord[]): ReadonlySet<string> {
  return new Set(differing(made).map(([rowKey]) => rowKey));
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
 * one does, it does not show it, and nor would another print made the same way:
 * whoever holds it asks the venue. A mark that cannot be read says neither: the
 * copy is right for certain only where no line was ever changed.
 */
export function linesOnCopy(
  mark: string | undefined,
  copy: Omit<PrintedFor, "eventId">,
  events: readonly (LineChangesMade & { readonly served: boolean })[],
): NonNullable<Extract<SheetPaperCheckResult, { readonly lines?: unknown }>["lines"]> | null {
  if (mark === PAPER_MARK_UNREADABLE) return events.some((event) => event.made.length > 0) ? "may_have_changed" : "as_printed";
  if (mark === undefined) {
    const served = events.filter((event) => event.served);
    if (served.every((event) => differingLines(event.made).size === 0)) return "as_printed";
    return served.length === 1 ? "changed_for_its_event" : "changed_for_one_of_its_events";
  }
  let earlier = false;
  for (const { eventId, made } of events) {
    const at = { ...copy, eventId };
    if (printedLinesMark(at, made) === mark) return "as_printed";
    earlier ||= made.some((_, count) => printedLinesMark(at, made.slice(0, count)) === mark);
  }
  return earlier ? "changed" : null;
}
