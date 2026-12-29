import {
  LineChangedSinceSchema,
  SHEET_LINE_QUANTITY_MAX,
  SHEET_LINE_REFUSALS,
  lineNumberWords,
  type ChangeSheetLine,
  type LineChangedSince,
  type ManifestRowV2,
  type SheetLineChanges,
} from "@omnitwin/types";
import { ApiError } from "../../api/client.js";
import { newOperationId } from "../../lib/operation-id.js";

// ---------------------------------------------------------------------------
// One line of the approved sheet, being changed on this page: what was typed,
// and where its press stands. The form (ChangeLine.tsx) shows it, the page
// around the sheet (pages/HallkeeperPage.tsx) sends it and says what came of
// it. What is typed is never kept on the device to be sent later: a change
// made when nobody is looking any more could be of a line that says something
// else by then. It stays on the page until a press lets it go
// (useLineWork.ts), and is held against the sheet as that reads then.
// ---------------------------------------------------------------------------

/** What is typed for a line. */
export interface LineDraft {
  readonly quantity: string;
  /** The note as typed, and as it stood when it was opened; null until the person asks for it. */
  readonly note: { readonly text: string; readonly from: string } | null;
  readonly why: string;
}

/** Where the press stands. */
export type LineState =
  | { readonly kind: "writing" }
  | { readonly kind: "going" }
  /** Nothing was changed, and why. */
  | {
    readonly kind: "refused";
    readonly words: string;
    /** What the line says since a colleague changed it: the next press answers that. */
    readonly since: LineChangedSince | null;
    /** The sheet on this page is not the one in force: it has to be read again before anything can be changed. */
    readonly readAgain: boolean;
  }
  /** Nobody can tell from here whether it was changed. */
  | { readonly kind: "unheard"; readonly words: string };

export interface LineWork {
  /** The line's name, for words about it once it is on the sheet no more. */
  readonly name: string;
  /** The number that stood in the field when the form was opened. */
  readonly opened: string;
  /** What was read of the line before this was typed: the version of the sheet, and the last change of the line. */
  readonly read: { readonly version: number | null; readonly last: number };
  readonly draft: LineDraft;
  readonly state: LineState;
  /** The key of the press, and what it was of: the same words sent again go under the same key, other words under a new one. */
  readonly key: string;
  readonly sentAs: string | null;
  /** What stood in the form when it was pressed (typedOf). */
  readonly pressedAs: string | null;
  /** Pressed with something wrong in it: the field then says what. */
  readonly tried: boolean;
}

/** A line and its place on the sheet, as the page lists it. */
export type SheetLine = ManifestRowV2 & { readonly zone: string };

/** One press on "Change to 13". */
export interface LinePress {
  readonly key: string;
  readonly change: ChangeSheetLine;
  /** A press before this one has no answer yet: of the same words, or of others that were typed over since. */
  readonly askedAgain: boolean;
}

/** What came of it. */
export type LineAnswer =
  /** It is on record. `shown`: the sheet on the page says so. */
  | { readonly kind: "made"; readonly shown: boolean }
  | Extract<LineState, { readonly kind: "refused" | "unheard" }>;

/** Work on a line just opened: its number is in the field, selected. */
export function openedWork(line: Pick<SheetLine, "key" | "name" | "qty">, changes: SheetLineChanges): LineWork {
  const opened = String(line.qty);
  return {
    name: line.name, opened,
    read: { version: changes.version, last: lastChangeOf(line.key, changes) },
    draft: { quantity: opened, note: null, why: "" }, state: { kind: "writing" }, key: newOperationId(), sentAs: null, pressedAs: null, tried: false,
  };
}

const inWords = (text: string): string => text.replace(/\s+/gu, " ").trim();

/** What a person has put into a form, to be compared: a field emptied and left holds nothing of theirs. */
function typedOf({ opened, draft }: Pick<LineWork, "opened" | "draft">): string {
  const note = draft.note === null || inWords(draft.note.text) === inWords(draft.note.from) ? null : inWords(draft.note.text);
  const quantity = draft.quantity.trim();
  return JSON.stringify([quantity === "" ? opened : quantity, note, draft.why.trim()]);
}

/** Whether it would be missed: something is in the form that the line did not say when it was opened, or nobody knows yet what came of its press. */
export function isWritten(work: LineWork): boolean {
  return work.state.kind === "going" || work.state.kind === "unheard" || typedOf(work) !== JSON.stringify([work.opened, null, ""]);
}

/** Once a press whose answer was lost is found on the sheet: what was typed after it, which is a change of its own; null where nothing was. */
export function typedAfter(work: LineWork, line: SheetLine, changes: SheetLineChanges): LineWork | null {
  const anew: LineWork = { ...openedWork(line, changes), draft: work.draft };
  return work.state.kind === "going" || typedOf(work) === work.pressedAs || !isWritten(anew) ? null : anew;
}

/** What a line says of the words that wait for it while its form is closed. */
export function waitingWords({ state }: Pick<LineWork, "state">): string {
  if (state.kind === "refused") return "Your change was not made. Press Change to read why: what you typed is still there.";
  if (state.kind === "unheard") return "Nobody can tell yet whether this line was changed. Press Change to read what to do.";
  return "What you typed is not sent. It is still here when you press Change again.";
}

/** The same, said where the line itself is not in view. */
export function waitingElsewhereWords({ name, state }: Pick<LineWork, "name" | "state">): string {
  if (state.kind === "refused") return `Your change to “${name}” was not made: why is said at the line.`;
  if (state.kind === "unheard") return `Nobody can tell yet whether “${name}” was changed: what to do is said at the line.`;
  return `What you typed for “${name}” is not sent. It is still at the line.`;
}

/** What waits for a line that cannot be changed on this sheet any more, with what was typed, before it is let go. */
export function strandedWords({ name, opened, state, draft }: Pick<LineWork, "name" | "opened" | "state" | "draft">, cause: "no such line" | "not from here"): string {
  const because = cause === "no such line" ? "this version of the sheet has no such line" : "no line of this sheet can be changed from here now";
  const [quantity, why] = [draft.quantity.trim(), draft.why.trim()];
  const note = draft.note === null || inWords(draft.note.text) === inWords(draft.note.from) ? null : inWords(draft.note.text);
  const typed = [
    ...(quantity === "" || quantity === opened ? [] : [quantity]),
    ...(note === null ? [] : [note === "" ? "no note" : `the note “${note}”`]),
    ...(why === "" ? [] : [`the reason “${why}”`]),
  ];
  return `${state.kind === "unheard" ? `No answer came back to your change to “${name}”, and` : `What you typed for “${name}” is not sent:`} ${because}.`
    + (typed.length === 0 ? "" : ` You had typed ${typed.join(", ")}.`);
}

/** The number of a line's last change that the page has, 0 for none. */
export function lastChangeOf(rowKey: string, changes: SheetLineChanges | undefined): number {
  return changes?.lines.find((changed) => changed.rowKey === rowKey)?.last ?? 0;
}

/** The line as it was last told to the person: as the sheet on the page has it, or as a colleague left it since. */
export function toldLine(work: Pick<LineWork, "state">, line: Pick<SheetLine, "qty" | "notes">): Pick<SheetLine, "qty" | "notes"> {
  const since = work.state.kind === "refused" ? work.state.since : null;
  return since === null ? line : { qty: since.quantity, notes: since.note };
}

/** The number as typed, or null where it is none that a line can have. */
export function typedQuantity(text: string): number | null {
  const typed = text.trim();
  if (!/^\d{1,5}$/u.test(typed)) return null;
  const quantity = Number(typed);
  return quantity <= SHEET_LINE_QUANTITY_MAX ? quantity : null;
}

/** The note as typed, where the person changed it and it is another than the line's; undefined otherwise. */
export function typedNote(draft: LineDraft, line: Pick<SheetLine, "notes">): string | undefined {
  if (draft.note === null) return undefined;
  const typed = inWords(draft.note.text);
  return typed === inWords(draft.note.from) || typed === inWords(line.notes) ? undefined : draft.note.text.trim();
}

/** What is wrong with a draft, or null when it can be sent. */
export function draftFault(draft: LineDraft, line: Pick<SheetLine, "qty" | "notes">): string | null {
  const quantity = typedQuantity(draft.quantity);
  if (quantity === null) return `Write a whole number, from 0 to ${SHEET_LINE_QUANTITY_MAX.toLocaleString("en-GB")}.`;
  if (quantity === line.qty && typedNote(draft, line) === undefined) return `The line says ${lineNumberWords(line.qty)} already. Write the number it should say.`;
  return null;
}

/** What the button does, in its own words: "Change to 13". */
export function pressWords(draft: LineDraft, line: Pick<SheetLine, "qty" | "notes">): string {
  const quantity = typedQuantity(draft.quantity);
  const note = typedNote(draft, line) !== undefined;
  if (quantity === null || quantity === line.qty) return note ? "Change the note" : "Change the number";
  return `Change to ${lineNumberWords(quantity)}${note ? " and the note" : ""}`;
}

/** The change as it is sent: of the line as this page has it, or as a colleague's change since has it, which the form has told. */
export function changeOf(work: LineWork, line: SheetLine, changes: SheetLineChanges): ChangeSheetLine | null {
  const quantity = typedQuantity(work.draft.quantity);
  if (quantity === null || changes.version === null || changes.eventId === null) return null;
  const since = work.state.kind === "refused" ? work.state.since?.last ?? 0 : 0;
  const note = typedNote(work.draft, toldLine(work, line));
  const why = work.draft.why.trim();
  return {
    version: changes.version,
    forEvent: changes.eventId,
    rowKey: line.key,
    read: Math.max(lastChangeOf(line.key, changes), since),
    quantity,
    ...(note === undefined ? {} : { note }),
    ...(why === "" ? {} : { why }),
  };
}

/** The work once its press has gone: the same words under the same key. */
export function sentWork(work: LineWork, change: ChangeSheetLine): LineWork {
  const sentAs = JSON.stringify([change.quantity, change.note ?? null, change.why ?? null]);
  return { ...work, tried: true, state: { kind: "going" }, sentAs, pressedAs: typedOf(work), key: work.sentAs === null || work.sentAs === sentAs ? work.key : newOperationId() };
}

/** Said when the device knows that it has no connection: nothing was sent. */
export const NO_CONNECTION: LineAnswer = {
  kind: "refused", since: null, readAgain: false,
  words: "There is no connection, so nothing was changed. What you typed is still here. Press again once the connection is back.",
};
const SIGNED_OUT = "Your sign-in has expired, so nothing was changed. Sign in again in another tab, then press again. What you typed is still here.";
const NOT_YOURS_TO_CHANGE = "Your account cannot change a line of this sheet. Nothing was changed. Ask whoever approves layouts at the venue.";
/** Its answer was lost, and the sheet read since does not have it. */
export const NOT_ON_THE_SHEET: LineAnswer = {
  kind: "unheard",
  words: "No answer came back, and the sheet as it is now does not have your change. Press again to send it: the same change is never made twice.",
};
/** Its answer was lost, and the sheet could not be read either. */
export const NOBODY_CAN_TELL: LineAnswer = {
  kind: "unheard",
  words: "No answer came back, so nobody can tell from here whether the line was changed. What you typed is still here. Press again once the connection is back: the same change is never made twice.",
};

/**
 * A press after one whose answer was lost, not sent this time or turned away
 * before anybody looked at it: why, and that the first time is still not
 * known. `why` is the device's own word for no connection, or the refusal.
 */
export function stillUnheard(why: "offline" | ApiError): LineAnswer {
  const unheard = (reason: string, next: string): LineAnswer => ({
    kind: "unheard", words: `${reason}, so nobody can tell from here whether the line was changed the first time. ${next}`,
  });
  const NEVER_TWICE = "the same change is never made twice.";
  if (why === "offline") return unheard("There is no connection, and this press was not sent", `What you typed is still here. Press again once the connection is back: ${NEVER_TWICE}`);
  if (why.status === 401) return unheard("Your sign-in has expired", `Sign in again in another tab, then press again: ${NEVER_TWICE}`);
  if (why.status === 403) return unheard("Your account cannot change a line of this sheet now", "Load the page again to see, or ask whoever approves layouts at the venue.");
  return unheard("The server did not take it this time", `What you typed is still here. Press again in a moment: ${NEVER_TWICE}`);
}

/** Whether a sheet has the change that a press asked for. */
export function changedUnder(key: string, changes: SheetLineChanges | undefined): boolean {
  return changes !== undefined && [...changes.made, ...(changes.earlier?.made ?? [])].some((change) => change.press === key);
}

/** The refusals that are about the sheet on this page and not about the change: it has to be read again. */
const ABOUT_THE_SHEET: readonly string[] = [
  SHEET_LINE_REFUSALS.notApproved, SHEET_LINE_REFUSALS.newerVersion, SHEET_LINE_REFUSALS.noSuchLine, SHEET_LINE_REFUSALS.eventNotServed, SHEET_LINE_REFUSALS.keyReused,
];
/** Refusals whose own words say all that is to be said. */
const SAYS_ITSELF: readonly string[] = [...ABOUT_THE_SHEET, SHEET_LINE_REFUSALS.changesNothing, "RETRY"];

/**
 * What a change since says to somebody about to make another. It can be their
 * own, whose answer was lost before they typed again: so it is said what this
 * press did, and never that nothing of theirs was changed. `pressed`: it
 * answers a press, and was not only read on the sheet.
 */
function changedSinceWords(since: LineChangedSince, change: Pick<ChangeSheetLine, "quantity" | "note"> | null, notesRead: string | null, when: string, pressed: boolean): string {
  const noteNow = notesRead === null || since.note === notesRead ? "" : since.note === "" ? " Its note was taken off." : ` Its note says: “${since.note}”`;
  const theSame = change !== null && since.quantity === change.quantity && change.note === undefined;
  return `${since.by ?? "Somebody"} changed this line ${when}, after you had read it. It says ${lineNumberWords(since.quantity)} now.${noteNow} `
    + (theSame ? "That is the number you typed, so there is nothing left to change."
      : pressed ? "This press changed nothing. Press again if your change is still right." : "Press only if your change is still right.");
}

/** Why a change was refused, in words for whoever pressed. `when` writes a time as the page writes it: "at 09:40". */
export function refusalOf(error: unknown, press: LinePress, line: Pick<SheetLine, "notes">, when: (iso: string) => string): LineAnswer {
  const refused = (words: string, more: Partial<Pick<Extract<LineState, { kind: "refused" }>, "since" | "readAgain">> = {}): LineAnswer =>
    ({ kind: "refused", words, since: null, readAgain: false, ...more });
  if (!(error instanceof ApiError)) return refused("Nothing was changed. Press again.");
  if (error.status === 401) return refused(SIGNED_OUT);
  if (error.status === 403) return refused(NOT_YOURS_TO_CHANGE);
  if (error.code === SHEET_LINE_REFUSALS.changedSince) {
    const since = LineChangedSinceSchema.safeParse(error.details);
    if (since.success) return refused(changedSinceWords(since.data, press.change, line.notes, when(since.data.at), true), { since: since.data });
  }
  if (SAYS_ITSELF.includes(error.code) && error.message !== "") return refused(error.message, { readAgain: ABOUT_THE_SHEET.includes(error.code) });
  // An API that does not have this yet, or has it otherwise: the page and the server are of two releases.
  if (error.status === 404 || error.status === 400) return refused("The server could not take this change, so nothing was changed. Load the page again, then try once more.");
  return refused("Nothing was changed. Press again in a moment.");
}

/**
 * What is typed for a line, held against the sheet as it reads now. "made"
 * where the sheet has the very change that this press asked for, whose answer
 * was lost. Where a colleague changed the line since, or another version is
 * open, it says so and keeps what was typed; otherwise it is as it was.
 */
export function heldAgainst(work: LineWork, line: SheetLine, changes: SheetLineChanges, when: (iso: string) => string): LineWork | "made" {
  if (changedUnder(work.key, changes)) return "made";
  if (work.state.kind === "going") return work;
  const last = lastChangeOf(line.key, changes);
  const told = Math.max(work.read.last, work.state.kind === "refused" ? work.state.since?.last ?? 0 : 0);
  const read = { version: changes.version, last };
  if (work.read.version !== changes.version) {
    const words = `Version ${String(changes.version)} of the sheet is open now, and this line says ${lineNumberWords(line.qty)} in it. Press again if your change is still right.`;
    return changes.version === null ? work : { ...work, read, state: { kind: "refused", words, since: null, readAgain: false } };
  }
  if (last <= told) return last === work.read.last ? work : { ...work, read };
  const change = changes.made.find((made) => made.number === last);
  if (change === undefined) return { ...work, read };
  const since: LineChangedSince = { quantity: line.qty, note: line.notes, by: change.by, at: change.at, last };
  const quantity = typedQuantity(work.draft.quantity);
  const words = changedSinceWords(since, quantity === null ? null : { quantity, note: typedNote(work.draft, line) }, null, when(change.at), false);
  return { ...work, read, tried: false, state: { kind: "refused", words, since, readAgain: false } };
}
