import {
  BILL_TO_MAX, BILL_TO_NOT_ACCEPTED, FORMER_COLLEAGUE, PROPOSAL_ARCHIVED, PROPOSAL_LINK_CLOSED, SaveBillToSchema, tidyBillToAddress, tidyBillToLine, unstorableCharacter,
  type ClientBillTo, type ProposalBillTo, type SaveBillTo,
} from "@omnitwin/types";
import { ApiError } from "../../api/client.js";
import { senderNotChecked } from "../../lib/may-have-landed.js";
import { UPDATING_WORDS, routeNotThere } from "../../lib/older-api.js";
import { changedWhen } from "../dashboard/changed-elsewhere.js";
import { venueLongDate } from "../proposal/proposal-document-format.js";

// ---------------------------------------------------------------------------
// Whom the invoices are made out to, in its form (T-NNN): one life for the
// client's page and the desk. Pure: each side keeps its BillToWords where its
// other typed words are kept, and every answer from the API goes through one
// of these. What was typed is let go only once it is on record, or by a press.
// ---------------------------------------------------------------------------

export const BILL_TO_FIELDS = ["name", "address", "reference"] as const;
export type BillToField = (typeof BILL_TO_FIELDS)[number];
export type BillToDraft = Readonly<Record<BillToField, string>>;

/** Who reads the page. */
export type BillToReader = "client" | "office";
/** What is on record as either side reads it: only the office is told which colleague wrote it, and since when it is gone. */
export type BillToOnRecord = ClientBillTo & Partial<Pick<ProposalBillTo, "updatedBy" | "clearedAt">>;

export interface BillToWords<View extends BillToOnRecord = BillToOnRecord> {
  readonly typed: BillToDraft;
  /** What a save is checked against. */
  readonly from: View;
  /** On its way: it cannot be sent again until that has ended. */
  readonly sending: boolean;
  /** What was sent and never answered: it may be stored, or come to be. */
  readonly unanswered: readonly BillToDraft[];
  /** What became of the last save, said beside it. */
  readonly said: string | null;
}

const tidied = (draft: BillToDraft): BillToDraft => ({ name: tidyBillToLine(draft.name), address: tidyBillToAddress(draft.address), reference: tidyBillToLine(draft.reference) });
function same(one: BillToDraft, other: BillToDraft): boolean {
  const [mine, theirs] = [tidied(one), tidied(other)];
  return BILL_TO_FIELDS.every((field) => mine[field] === theirs[field]);
}

/** The form as it opens: what is on record, or the name given with the yes, which is on no record yet. */
export function draftOf({ name, address, reference, acceptedName }: BillToOnRecord): BillToDraft {
  return { name: name ?? acceptedName ?? "", address: address ?? "", reference: reference ?? "" };
}

export function beginWords<View extends BillToOnRecord>(from: View): BillToWords<View> {
  return { typed: draftOf(from), from, sending: false, unanswered: [], said: null };
}

/** The fields that somebody typed something of their own in. The name the form starts with is nobody's typing. */
function typedFields({ typed, from }: BillToWords): readonly BillToField[] {
  const [mine, begun] = [tidied(typed), tidied(draftOf(from))];
  return BILL_TO_FIELDS.filter((field) => mine[field] !== begun[field]);
}

/** Whether the page would take something with it that somebody typed. */
export function isBillToUnsaved(kept: BillToWords): boolean {
  return typedFields(kept).length > 0;
}

/** Whether these very words are on record. */
export function isOnRecord({ typed, from }: BillToWords): boolean {
  return from.name !== null && same(typed, draftOf(from));
}

/** Typing takes away what was said of the last save. */
export function typeIn<View extends BillToOnRecord>(kept: BillToWords<View>, part: Partial<BillToDraft>): BillToWords<View> {
  return { ...kept, typed: { ...kept.typed, ...part }, said: null };
}

/** The client's record in the People Book, put in the form. A name that somebody typed here stays. */
export function fillIn(kept: BillToWords<ProposalBillTo>, known: NonNullable<ProposalBillTo["known"]>): BillToWords<ProposalBillTo> {
  const untouched = tidied(kept.typed).name === "" || !typedFields(kept).includes("name");
  return typeIn(kept, { address: known.address, ...(untouched && known.name !== null ? { name: known.name } : {}) });
}

/** What is wrong, by the field it is said at. */
export function mistakesOf(draft: BillToDraft): Readonly<Partial<Record<BillToField, string>>> {
  const mistakes: Partial<Record<BillToField, string>> = {};
  for (const [field, text] of Object.entries(tidied(draft)) as [BillToField, string][]) {
    if (text === "" && field !== "reference") mistakes[field] = field === "name" ? "Write whom they should be made out to." : "Write the address, line by line.";
    else if (text.length > BILL_TO_MAX[field]) mistakes[field] = `At most ${String(BILL_TO_MAX[field])} characters: this has ${String(text.length)}.`;
    else if (unstorableCharacter(text) !== null) mistakes[field] = "This has a character in it that cannot be kept. Type it again.";
  }
  return mistakes;
}

/** The save of what was typed, held to what the API takes; null while something is wrong with it. */
export function saveOf({ typed, from }: BillToWords): SaveBillTo | null {
  return SaveBillToSchema.safeParse({ ...typed, revision: from.revision }).data ?? null;
}

// ---------------------------------------------------------------------------
// What the answers say
// ---------------------------------------------------------------------------

const STILL_HERE = "What you typed is still here";
/** To a client whose proposal the venue has archived. */
export const CLOSED_BY_VENUE = "The venue has closed this proposal. Ask them if something has to change.";
export const NOT_THERE = `No answer came to that save, and what is on record does not have it. ${STILL_HERE}: save again.`;
export const NOT_KNOWN = `No answer came, and nobody can tell whether it was saved. ${STILL_HERE}. Saving again is safe.`;
export const LANDED_SINCE = "Your earlier save went through after all. What you have typed since is not saved yet.";
/** In the line that stays when the form has gone. */
export const SAVED = "Saved.";
const TAKEN_OFF = "What was on record here was taken off it while this was open.";

/** Where the newer words stand, and which of one's own are still there: `own` are the fields somebody typed in. */
function whereTheyStand(it: "That" | "Theirs", own: readonly BillToField[]): string {
  if (own.length === 0) return `${it} is shown at the top and in the boxes.`;
  if (own.length === BILL_TO_FIELDS.length) return `${it} is shown at the top; what you typed is still in the boxes. Save it to replace ${it === "That" ? "it" : "theirs"}.`;
  const [still, put] = own.length === 1 ? ["is still in its box", "it"] : ["are still in their boxes", "them"];
  return `${it} is shown at the top, and in the boxes you left alone. The ${own.join(" and the ")} you typed ${still}: save to put ${put} on record.`;
}

/** " at 14:05", or nothing where that is not known. */
const whenOf = (iso: string, nowMs: number): string => ` ${changedWhen(iso, nowMs)}`.trimEnd();

/** The side that said it last, as the start of a sentence. Null for one's own, from another window or another device. */
function whoSaid(now: BillToOnRecord, reader: BillToReader): string | null {
  if (now.givenBy === "client") return reader === "client" ? null : "The client";
  return reader === "client" ? "The venue" : colleague(now, "A");
}

/** "The venue changed this at 14:05. Theirs is shown at the top; what you typed is still in the boxes. Save it to replace theirs." */
export function changedWords(now: BillToOnRecord, was: BillToOnRecord, own: readonly BillToField[], reader: BillToReader, nowMs: number): string {
  if (now.name === null) return own.length === 0 ? TAKEN_OFF : `${TAKEN_OFF} Only what you typed is still in the boxes. Save it to put it on record.`;
  // An erasure takes a name out of the words and says nothing of when.
  if (now.updatedAt === null || now.updatedAt === was.updatedAt) return `What is on record was changed while this was open. ${whereTheyStand("That", own)}`;
  const [who, when] = [whoSaid(now, reader), whenOf(now.updatedAt, nowMs)];
  if (who === null) return `This was changed in another window or on another device${when}. ${whereTheyStand("That", own)}`;
  return `${who} changed this${when}. ${whereTheyStand("Theirs", own)}`;
}

/** The colleague by name, or as the start or the middle of a sentence says it of one who has left. */
function colleague({ updatedBy }: BillToOnRecord, article: "A" | "a"): string {
  return updatedBy === undefined || updatedBy === null || updatedBy === FORMER_COLLEAGUE ? `${article}${FORMER_COLLEAGUE.slice(1)}` : updatedBy;
}

/**
 * What is on record, read again under a form that may hold unsaved words:
 * `refused` when it came with the refusal of a save. A field that nobody typed
 * in takes the newer value, so that a save never puts an older one back. Null
 * once what stands in the form is on record, or once somebody has said what a
 * form with nothing typed in it was opened to ask. A save of one's own that
 * turns up late is never called a change of somebody else's.
 */
export function meetRecord<View extends BillToOnRecord>(kept: BillToWords<View>, now: View, reader: BillToReader, nowMs: number, refused = false): BillToWords<View> | null {
  // A save on its way is settled by its own answer.
  if (kept.sending) return kept;
  const met = { ...kept, from: now };
  const lost = !refused && kept.unanswered.length > 0;
  if (now.revision === kept.from.revision) {
    if (!lost) return met;
    // The very words that were sent are on record: that they already were makes no difference to whoever pressed.
    return isOnRecord(met) && wasSent(kept, kept.typed) ? null : { ...met, said: NOT_THERE };
  }
  if (isOnRecord(met)) return null;
  // Once the count has moved on, nothing sent over the older one can still be stored.
  if (now.name !== null && wasSent(kept, draftOf(now))) return { ...met, unanswered: [], said: LANDED_SINCE };
  const own = typedFields(kept);
  // Somebody has said what this form was opened to ask; or did, and it was taken out since, so it is asked anew.
  if (own.length === 0 && kept.from.name === null) return now.name === null ? beginWords(now) : null;
  const beside = { ...met, typed: { ...draftOf(now), ...Object.fromEntries(own.map((field) => [field, kept.typed[field]])) }, unanswered: [] };
  if (own.length > 0 && isOnRecord(beside)) return null;
  return { ...beside, said: `${lost ? "No answer came to that save. " : ""}${changedWords(now, kept.from, own, reader, nowMs)}` };
}

const wasSent = ({ unanswered }: BillToWords, words: BillToDraft): boolean => unanswered.some((sent) => same(sent, words));

/** Why a form went by itself when `now` was read under it, for the line that stays: the other side has said, or what was typed is on record. */
export function wentWords(kept: BillToWords, now: BillToOnRecord, reader: BillToReader, nowMs: number): string {
  if (wasSent(kept, draftOf(now))) return SAVED;
  if (isBillToUnsaved(kept)) return "What you typed is on record already, so the form is closed.";
  const [who, when] = [whoSaid(now, reader), now.updatedAt === null ? "" : whenOf(now.updatedAt, nowMs)];
  const said = who === null ? "This was saved in another window or on another device" : `${who} ${now.givenBy === "client" ? "gave this" : "wrote this down"}`;
  return `${said}${when}, so the form is closed.`;
}

/** Why a save did not go through, in words the person can act on. `before`: an earlier one is still without an answer. */
export function refusedWords(error: unknown, reader: BillToReader, before = false): string {
  const nothing = before ? "this was not saved again" : "nothing was saved";
  const { status, code } = error instanceof ApiError ? error : { status: 0, code: "" };
  if (routeNotThere(error)) return `That did not go through, so ${nothing}. ${STILL_HERE}. ${UPDATING_WORDS}`;
  if (code === PROPOSAL_LINK_CLOSED) return `This link no longer opens the proposal, so ${nothing}. Ask the venue team for a new one.`;
  if (code === PROPOSAL_ARCHIVED) return `${nothing.charAt(0).toUpperCase()}${nothing.slice(1)}. ${CLOSED_BY_VENUE}`;
  if (code === BILL_TO_NOT_ACCEPTED) return `This proposal is open again, so ${nothing}. ${STILL_HERE}, and can be saved once it is accepted.`;
  if (status === 429) {
    return reader === "client" ? `Too much was sent from your connection in the last hour, so ${nothing}. ${STILL_HERE}. Save again later.`
      : `Too much was asked of Venviewer in a short time, so ${nothing}. ${STILL_HERE}. Wait a minute, then save again.`;
  }
  if (senderNotChecked(error)) return `Your sign-in could not be checked just now, so ${nothing}. ${STILL_HERE}: save again in a moment.`;
  if (status === 401) return `Your sign-in has expired, so ${nothing}. Sign in again in another tab, then save again. ${STILL_HERE}.`;
  if (status === 403) return `Your account cannot change this, so ${nothing}. ${STILL_HERE}.`;
  if (status === 404) return `This proposal is not here any more, so ${nothing}. ${STILL_HERE}.`;
  return `Venviewer could not take this, so ${nothing}. ${STILL_HERE}. Look it over, then save again.`;
}

// ---------------------------------------------------------------------------
// What is on record, to be read
// ---------------------------------------------------------------------------

/** "2 Sample Road, Exampletown EX2 2BB" on one line: a line that ends in a comma gets no second one. */
export function addressInline(address: string): string {
  return address.split("\n").map((line) => line.replace(/,$/u, "")).join(", ");
}

/** "Given by the client on 3 March 2027.": whose words they are, and since when. Null for a client's own. */
export function givenWords(view: BillToOnRecord, reader: BillToReader): string | null {
  if (view.givenBy === null || (reader === "client" && view.givenBy === "client")) return null;
  const day = venueLongDate(view.updatedAt);
  const on = day === null ? "" : ` on ${day}`;
  if (view.givenBy === "client") return `Given by the client${on}.`;
  return `Written down by ${reader === "client" ? "the venue" : colleague(view, "a")}${on}.`;
}

/** The desk's words while nobody has said, or since what they said was taken out: the day of it, and never why. Nor whom to ask: it can be the client who asked to be forgotten. */
export function nobodyWords({ clearedAt }: BillToOnRecord): string {
  const day = venueLongDate(clearedAt ?? null);
  return day === null ? "Nobody has said yet whom to make the invoices out to."
    : `The details that were here were removed on ${day}. If an invoice is still to come, they are needed again.`;
}
