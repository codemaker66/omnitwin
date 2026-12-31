import { z } from "zod";
import { formatPaperWallClock, venueWallClock } from "./sheet-paper-check.js";

// ---------------------------------------------------------------------------
// One line of an approved setup sheet, changed by the venue
//
// Once a sheet is approved the venue can still change one line of it: how
// many, or the line's note. The change is a record of its own. It belongs to
// the approved version it was made on, to the event the sheet is open for,
// and to one line, and it is laid over the approved sheet each time that is
// read. The plan, its approval and its version stay as they are.
//
// So a served sheet says two things of a changed line: the number that holds,
// in the line itself, and here what the plan shows, what was changed, by whom
// and when. Nothing is worked out again from a changed number: the chairs, the
// store list and the drawing stay as they were approved, and the sheet says so.
//
// This file is what the API serves, what a page sends, and the words that the
// page, the paper and the event's feed all use.
// ---------------------------------------------------------------------------

/** The most of anything one line can be changed to. */
export const SHEET_LINE_QUANTITY_MAX = 9_999;
/** The longest note a line can be changed to: eight pieces' notes at the planner's limit of 500. */
export const SHEET_LINE_NOTE_MAX = 4_000;
/** The longest reason. */
export const SHEET_LINE_WHY_MAX = 300;

const Quantity = z.number().int().nonnegative();
const RowKey = z.string().min(1).max(300);

/** One change, as it is told to the venue's own people. */
export const SheetLineChangeSchema = z.object({
  /** 1, 2, 3 … for one version and one event, without a gap. */
  number: z.number().int().min(1),
  rowKey: RowKey,
  /** The line's name and its place in the room, as the approved sheet names them. */
  name: z.string(),
  zone: z.string(),
  wasQuantity: Quantity,
  nowQuantity: Quantity,
  /** Present where the note was changed. Null words are no longer kept (removed with a person's details, or once the plan's own notes were). */
  note: z.object({ was: z.string().nullable(), now: z.string().nullable() }).optional(),
  why: z.string().nullable(),
  /** Whoever changed it; null when their account is gone. */
  by: z.string().nullable(),
  /** Whether that was the reader. */
  mine: z.boolean(),
  at: z.iso.datetime(),
  /** The key of the press that made it, on the reader's own changes alone: how a page whose answer was lost finds out whether it went through. */
  press: z.uuid().optional(),
});
export type SheetLineChange = z.infer<typeof SheetLineChangeSchema>;

/** One line that has been changed, as it stands. */
export const ChangedSheetLineSchema = z.object({
  rowKey: RowKey,
  /** The number the approved sheet, and so its plan, shows. */
  onPlan: Quantity,
  /** Whether its note is another than the approved one. */
  noteChanged: z.boolean(),
  /** The approved note, for the venue's own people where the note is another now. */
  approvedNote: z.string().optional(),
  /** The number of the last change of anything it says, for the venue's own people: what a page that changes it again says it has read. */
  last: z.number().int().min(1).optional(),
  /** Where its note was changed with that of another line, which it repeats (the cloths' line has the tables' note): the number of that change. */
  noteBy: z.number().int().min(1).optional(),
});
export type ChangedSheetLine = z.infer<typeof ChangedSheetLineSchema>;

/**
 * What a served sheet says of its changed lines. Added when an approved sheet
 * is served and never stored in one; absent from an unapproved sheet with
 * nothing to say, from snapshots and from older servers, and a page from
 * before it leaves it out (it then shows the numbers that hold, which stand in
 * the sheet's own rows).
 *
 * A reader from outside the venue, who may own the plan, is told which lines
 * differ from it and no more: no name, no time, nothing of what a line said.
 * One who is not let in to the event is told only that a line was changed.
 */
export const SheetLineChangesSchema = z.object({
  /** The approved version they were made on; null on a sheet that is not approved. */
  version: z.number().int().min(1).nullable(),
  /** The event they belong to, and which a change made here would belong to; null when this sheet stands for none. */
  eventId: z.uuid().nullable(),
  /** Whether this reader may change a line of this venue's sheets. */
  mayChange: z.boolean(),
  lines: z.array(ChangedSheetLineSchema),
  /** Every change of this version and event, the oldest first. Empty for a reader from outside the venue. */
  made: z.array(SheetLineChangeSchema),
  /**
   * Present where this sheet stands for no event and a line of its version was
   * changed for one: what this reader does to know the number that holds. An
   * owner who is not let in to the event asks the venue; the venue's own
   * people open the sheet from its event.
   */
  changedForEvent: z.enum(["ask_the_venue", "open_its_event"]).optional(),
  /**
   * The lines changed for this event on other plans of this room, before this
   * one was approved or while it is not: this one does not have them. Each
   * until somebody has looked at them. Only for whoever may change a line.
   */
  otherPlans: z.array(z.object({
    /** The approved version they were made on. */
    snapshotId: z.uuid(),
    /** What that plan is called. */
    name: z.string(),
    made: z.array(SheetLineChangeSchema).min(1),
  })),
});
export type SheetLineChanges = z.infer<typeof SheetLineChangesSchema>;
export type OtherPlanChanges = SheetLineChanges["otherPlans"][number];

// ------------------------------------------------------------- what is sent --

/** One change of one line, as a page sends it, with the key of its press in the Idempotency-Key header. */
export const ChangeSheetLineSchema = z.object({
  /** The approved version on the page. */
  version: z.number().int().min(1),
  /** The event the page's sheet stands for (SheetLineChanges.eventId). */
  forEvent: z.uuid(),
  rowKey: RowKey,
  /** The number of the last change of this line that the page has read; 0 when it has read none. */
  read: z.number().int().nonnegative(),
  quantity: Quantity.max(SHEET_LINE_QUANTITY_MAX),
  /** The note the line is to have; left out, the note stays as it is. */
  note: z.string().max(SHEET_LINE_NOTE_MAX).optional(),
  why: z.string().max(SHEET_LINE_WHY_MAX).optional(),
}).strict();
export type ChangeSheetLine = z.infer<typeof ChangeSheetLineSchema>;

/** Somebody has looked at the changes that another plan has and the open one has not. */
export const LookedAtLineChangesSchema = z.object({
  /** The approved version they were made on (OtherPlanChanges). */
  snapshotId: z.uuid(),
  forEvent: z.uuid(),
  /** The number of the last of them that was shown: one made since was not looked at. */
  last: z.number().int().min(1),
}).strict();
export type LookedAtLineChanges = z.infer<typeof LookedAtLineChangesSchema>;

/** Why a change was refused; nothing was written. */
export const SHEET_LINE_REFUSALS = {
  /** Somebody else changed the line after the page read it. `details`: LineChangedSince. */
  changedSince: "LINE_CHANGED_SINCE",
  /** The sheet is not approved, or its layout is closed. */
  notApproved: "SHEET_NOT_APPROVED",
  /** A newer version is approved. `details.version` names it. */
  newerVersion: "SHEET_VERSION_NOT_IN_FORCE",
  /** The approved sheet has no such line. */
  noSuchLine: "LINE_NOT_ON_SHEET",
  /** It says so already. */
  changesNothing: "LINE_SAYS_SO_ALREADY",
  /** The event is not going ahead, or no longer uses this layout. */
  eventNotServed: "LINE_EVENT_NOT_SERVED",
  /** The key of this press already made another change. */
  keyReused: "IDEMPOTENCY_KEY_REUSED",
} as const;

/** What the line says by now, with `changedSince`. */
export const LineChangedSinceSchema = z.object({
  quantity: Quantity,
  note: z.string(),
  by: z.string().nullable(),
  at: z.iso.datetime(),
  last: z.number().int().min(1),
});
export type LineChangedSince = z.infer<typeof LineChangedSinceSchema>;

export const NewerVersionSchema = z.object({ version: z.number().int().min(1) });

/** A check was pressed on a line whose note was changed after the page had read it: nothing was saved. */
export const TICK_NOTE_CHANGED_SINCE = "TICK_NOTE_CHANGED_SINCE";
export const TickNoteChangedSinceSchema = z.object({
  code: z.literal(TICK_NOTE_CHANGED_SINCE),
  details: z.object({ changedBy: z.string().nullable(), changedAt: z.iso.datetime() }),
});
export type TickNoteChangedSince = z.infer<typeof TickNoteChangedSinceSchema>;

// ------------------------------------------------------------------- words --

/** "13", or "not needed" for none. */
export function lineNumberWords(quantity: number): string {
  return quantity === 0 ? "not needed" : String(quantity);
}

/** "2 changes", "1 change". */
export function changesWords(count: number): string {
  return `${String(count)} ${count === 1 ? "change" : "changes"}`;
}

/** "Version 3, with 2 changes". */
export function versionWithChanges(version: number, count: number): string {
  return `Version ${String(version)}, with ${changesWords(count)}`;
}

/** What a sheet says of the lines that were changed on another plan for the same event. True whether or not that plan is still in use. */
export function changedOnOtherPlanWords({ name, made }: Pick<OtherPlanChanges, "name" | "made">, approved: boolean): string {
  const lines = new Set(made.map((change) => change.rowKey)).size;
  const [when, here] = approved ? [" before this one was approved", "this one"] : ["", "this draft"];
  return lines === 1
    ? `1 line was changed on “${name}”${when}. The change is not in ${here}.`
    : `${String(lines)} lines were changed on “${name}”${when}. They are not in ${here}.`;
}

/** What a sheet that stands for no event says once a line of it was changed for one, by what its reader does next. */
export const CHANGED_FOR_EVENT_WORDS: Readonly<Record<NonNullable<SheetLineChanges["changedForEvent"]>, string>> = {
  ask_the_venue: "The venue has changed a line of this sheet for its event. Ask the venue for the number that holds.",
  open_its_event: "A line of this sheet was changed for one of its events. Open the sheet from its event to see the number that holds.",
};

const LINE_SOURCE = "sheet-line:";

/** What names one line of one sheet in an event's list of changes: `hash` stands for the layout and the line, and says nothing of either. */
export function sheetLineSource(hash: string): string {
  return `${LINE_SOURCE}${hash}`;
}

/** Whether an entry of an event's list is a change of a sheet's line. */
export function isSheetLineSource(sourceId: string): boolean {
  return sourceId.startsWith(LINE_SOURCE);
}

/** Said beside whatever was made from the plan as it was approved, where lines have been changed since. `where`: what has the number that holds. */
export function madeFromPlanWords({ lines, numbers }: LinesSinceApproved, where: string): string {
  const what = numbers === 0 ? "note" : "number";
  const holds = (numbers === 0 ? lines : numbers) === 1 ? `the ${what} that holds` : `the ${what}s that hold`;
  return `Made from the plan as approved. ${lines === 1 ? "A line has" : `${String(lines)} lines have`} been changed since: ${where} has ${holds}.`;
}

/**
 * When a change was made, on the venue's clock: "09:40" when that is the day
 * `now` is, else "14 Jun 09:40". Paper gives no `now`: it is read on any day,
 * so it always carries the date.
 */
export function lineChangedWhen(at: string, timeZone: string, now: string | null): string {
  const wall = venueWallClock(at, timeZone);
  if (wall === null) return "";
  const today = now === null ? null : venueWallClock(now, timeZone);
  return today !== null && today.slice(0, 10) === wall.slice(0, 10) ? wall.slice(11) : formatPaperWallClock(wall) ?? "";
}

/** "Changed by Ailsa, 09:40." `did` is "Changed", "Changed back" or "Note changed". On paper (`now` null) nobody is "you": others read it. */
export function lineChangedBy(change: Pick<SheetLineChange, "by" | "mine" | "at">, timeZone: string, now: string | null, did = "Changed"): string {
  // An account that is gone leaves no name, and the sheet says only that it was changed.
  const who = change.mine && now !== null ? " by you" : change.by === null ? "" : ` by ${change.by}`;
  const when = lineChangedWhen(change.at, timeZone, now);
  return `${did}${who}${when === "" ? "" : `, ${when}`}.`;
}

/** What the drawing shows of a line whose number is another now. */
export function planShowsWords(onPlan: number): string {
  return `The plan shows ${String(onPlan)}.`;
}

/** Said to a reader from outside the venue, in place of who, when and what it was. */
export const LINE_CHANGED_BY_VENUE = "The venue has changed this line since the plan was approved.";
/** Said beside a number on the plan whose note a line has changed since. */
export const PLAN_NOTE_CHANGED = "This note was changed after the plan was approved. Read it at its line.";
/** Said after a note on the plan that several pieces have, once the line of one has changed it. */
export const PLAN_NOTE_SOME_CHANGED = "Not every line that had this note still has it. Read each line's own.";
/** Said where a changed note's words were removed. */
export const NOTE_WORDS_NOT_KEPT = "The note on this line was changed. Its words are no longer kept.";
/** What stays as it was approved, said wherever a changed sheet prints them. */
export const REST_AS_APPROVED = "The plan, the chairs at the tables and the store list are as approved.";

/** What a sheet that has changes calls itself: "Version 3, with 2 changes"; null where it has none to tell. */
export function changedSheetTitle(changes: SheetLineChanges | undefined): string | null {
  if (changes === undefined || changes.version === null || changes.made.length === 0) return null;
  return versionWithChanges(changes.version, changes.made.length);
}

/** A line of a sheet, or several of one name that a page prints as one. */
export interface ReadLine {
  readonly rowKeys: readonly string[];
  /** How many stand now, and how many the plan shows. */
  readonly quantity: number;
  readonly onPlan: number;
}

/**
 * What stands under a changed line, one sentence for each thing it has to
 * say, in the order it is read: what the number was and who changed it, what
 * the plan shows, and the note's change. The number that holds is the line's
 * own and is not repeated here, but where it is none. Empty for a line that
 * nobody changed.
 */
export function changedLineWords(line: ReadLine, changes: Pick<SheetLineChanges, "lines" | "made"> | undefined, timeZone: string, now: string | null): readonly string[] {
  const own = (changes?.lines ?? []).filter((changed) => line.rowKeys.includes(changed.rowKey));
  if (changes === undefined || own.length === 0) return [];
  // Several lines read as one can come to the plan's number together while each of them has another.
  const saysNow = (rowKey: string): number | undefined => changes.made.filter((change) => change.rowKey === rowKey).at(-1)?.nowQuantity;
  const differs = line.quantity !== line.onPlan || own.some((changed) => (saysNow(changed.rowKey) ?? changed.onPlan) !== changed.onPlan);
  const none = line.quantity === 0 ? ["Not needed."] : [];
  if (own.every((changed) => changed.last === undefined)) {
    return [...none, LINE_CHANGED_BY_VENUE, ...(differs ? [planShowsWords(line.onPlan)] : [])];
  }
  const made = changes.made.filter((change) => line.rowKeys.includes(change.rowKey));
  const number = made.filter((change) => change.wasQuantity !== change.nowQuantity).at(-1);
  // The note of the tables is the note of their cloths too, and its change is said on both lines.
  const note = changes.made.filter((change) => change.note !== undefined
    && (line.rowKeys.includes(change.rowKey) || own.some((changed) => changed.noteBy === change.number))).at(-1);
  const noteChanged = own.some((changed) => changed.noteChanged);
  const words: string[] = [...none];
  if (number !== undefined) {
    if (differs) {
      const was = line.quantity - number.nowQuantity + number.wasQuantity;
      words.push(`Was ${lineNumberWords(was)}.`, lineChangedBy(number, timeZone, now), planShowsWords(line.onPlan));
    } else words.push("As approved.", lineChangedBy(number, timeZone, now, "Changed back"));
  }
  if (note !== undefined) {
    words.push(lineChangedBy(note, timeZone, now, noteChanged ? "Note changed" : "Note changed back"));
    if (noteChanged && note.note?.now === null) words.push(NOTE_WORDS_NOT_KEPT);
  }
  return words;
}

/** "6ft Round Table, centre: 13, was 12.", or that its note was changed: one line of the list of changes. `place` is left out where there is none to name. */
export function lineChangeWords(change: Pick<SheetLineChange, "wasQuantity" | "nowQuantity" | "note"> & { readonly name: string; readonly place: string | null }): string {
  const what = change.place === null ? change.name : `${change.name}, ${change.place}`;
  const number = change.wasQuantity === change.nowQuantity ? null : `${lineNumberWords(change.nowQuantity)}, was ${lineNumberWords(change.wasQuantity)}.`;
  if (number === null) return `${what}: the note was changed.`;
  return `${what}: ${number}${change.note === undefined ? "" : " The note was changed too."}`;
}

/** One change of the list, whole: which line, what it was, who and when, and why where a reason was given. */
export function listedChangeWords(change: SheetLineChange, timeZone: string, now: string | null): string {
  const why = change.why === null ? "" : ` Reason: ${/[.!?…]$/u.test(change.why) ? change.why : `${change.why}.`}`;
  return `${lineChangeWords({ ...change, place: change.zone === "" ? null : change.zone })} ${lineChangedBy(change, timeZone, now)}${why}`;
}

/**
 * A line's number as it was approved: what the plan, the store list and the
 * chairs at the tables are counted from, whatever the line says now.
 */
export function approvedNumbers(changes: Pick<SheetLineChanges, "lines"> | undefined): (row: { readonly key: string; readonly qty: number }) => number {
  const onPlan = new Map((changes?.lines ?? []).map((line) => [line.rowKey, line.onPlan]));
  return (row) => onPlan.get(row.key) ?? row.qty;
}

/** How many lines of a sheet read otherwise than they were approved, and how many of those in their number. */
export const LinesSinceApprovedSchema = z.object({ lines: z.number().int().nonnegative(), numbers: z.number().int().nonnegative() });
export type LinesSinceApproved = z.infer<typeof LinesSinceApprovedSchema>;

/**
 * Counts the lines that somebody at the venue has changed and that read
 * otherwise now than they were approved: another number, or another note of
 * their own. A line changed back is none of them, and a note repeated from
 * another line is that line's change.
 */
export function linesSinceApproved(sheet: {
  readonly phases: readonly { readonly zones: readonly { readonly rows: readonly { readonly key: string; readonly qty: number }[] }[] }[];
  readonly lineChanges?: Pick<SheetLineChanges, "lines"> | undefined;
}): LinesSinceApproved {
  const approved = approvedNumbers(sheet.lineChanges);
  const noted = new Set((sheet.lineChanges?.lines ?? []).filter((line) => line.noteChanged && line.noteBy === undefined).map((line) => line.rowKey));
  const rows = sheet.phases.flatMap((phase) => phase.zones.flatMap((zone) => zone.rows));
  const numbers = rows.filter((row) => approved(row) !== row.qty);
  return { lines: rows.filter((row) => numbers.includes(row) || noted.has(row.key)).length, numbers: numbers.length };
}
