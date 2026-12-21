import { venueCalendarDate, venueSince } from "./enquiries/enquiry-desk-format.js";

// ---------------------------------------------------------------------------
// The desks' one way of saying that a colleague changed a record after it was
// opened here, in the Diary's words (a booking's drawer says "This booking was
// changed elsewhere at 15:32, so nothing was saved."). The Pipeline desk says
// it of a deal, the competitor watch of a venue in the set. Nothing the person
// typed is lost: what was saved stands beside it.
// ---------------------------------------------------------------------------

/** What was changed: a deal on the Pipeline desk, a venue in the set. */
export type ChangedRecord = "deal" | "venue";

/** "at 15:32" when the change was on the venue's today, else
 *  "on Tue 22 Sep at 15:32"; empty when the moment cannot be read. */
export function changedWhen(iso: string, nowMs: number, zone?: string): string {
  const since = venueSince(iso, nowMs, zone);
  if (since === null) return "";
  const sameDay = venueCalendarDate(iso, zone) === venueCalendarDate(new Date(nowMs).toISOString(), zone);
  return sameDay ? `at ${since}` : `on ${since.replace(", ", " at ")}`;
}

function changedElsewhere(record: ChangedRecord, iso: string, nowMs: number, zone: string | undefined): string {
  const when = changedWhen(iso, nowMs, zone);
  return `This ${record} was changed elsewhere${when === "" ? "" : ` ${when}`}`;
}

/** A save refused with the person's words still in the form, the saved
 *  values shown beside them. */
export function notSavedWords(record: ChangedRecord, iso: string, nowMs: number, zone?: string): string {
  return `${changedElsewhere(record, iso, nowMs, zone)}, so nothing was saved. The saved version is shown beside yours.`;
}

/** A press with nothing typed (a figure taken from a quote) refused: the
 *  record now shows what stands. */
export function notChangedWords(record: ChangedRecord, iso: string, nowMs: number, zone?: string): string {
  return `${changedElsewhere(record, iso, nowMs, zone)}, so nothing was changed. It now stands as shown above.`;
}

/** A move of a deal (a step on, or closing it) refused because a colleague
 *  changed its next step or its date since it was read: nothing was moved, and
 *  the deal stands as shown above. Closing keeps the words that were typed. */
export function notMovedWords(iso: string, nowMs: number, keptWords: boolean, zone?: string): string {
  return `${notChangedWords("deal", iso, nowMs, zone)}${keptWords ? " Your words are still here." : ""}`;
}

/** Drafting a proposal makes the draft before it moves the deal; the move
 *  refused for a colleague's change to the next step or its date leaves the
 *  draft made and the deal where it was. */
export function draftNotMovedWords(iso: string, nowMs: number, zone?: string): string {
  return `${changedElsewhere("deal", iso, nowMs, zone)}, so the deal was not moved to Proposal drafting. The proposal draft is made. It now stands as shown above.`;
}

/** A move refused for a colleague's change after the person had gone to
 *  another deal: said in a notice that stays, naming the deal and the move,
 *  and the reason that was typed to close it. */
export function refusedMoveAwayWords(title: string, move: { readonly to: string; readonly reason: string | null; readonly drafted: boolean }): string {
  const reason = move.reason === null ? "" : `, with the reason "${move.reason}",`;
  return `${title}: the move to ${move.to}${reason} was not made.${move.drafted ? " The proposal draft is made." : ""} It was changed elsewhere; open the deal to see what was saved.`;
}

/** Under a field the person changed, what a colleague saved there. */
export function savedElsewhereWords(value: string): string {
  return `Saved elsewhere: ${value}`;
}

/** What a deal save was, as the person typed it: "the value £15,000", or
 *  "the next step \"Send the menus\" due 9 Oct 2026". The panel it was typed in
 *  has gone, so the notice keeps it for them to do again. */
export function typedChangeWords(change: { readonly what: "value" | "next step"; readonly typed: string }): string {
  return `the ${change.what} ${change.typed}`;
}

/** A deal save refused for a colleague's change after the person had moved
 *  to another deal: said in a notice that stays, naming the deal and what
 *  was typed. */
export function refusedAwayWords(title: string, change: { readonly what: "value" | "next step"; readonly typed: string }): string {
  return `${title}: ${typedChangeWords(change)} was not saved. It was changed elsewhere; open the deal to see what was saved.`;
}

/** A deal save that failed after the person had moved to another deal: said
 *  in a notice that stays, naming the deal and what was typed. */
export function failedAwayWords(title: string, change: { readonly what: "value" | "next step"; readonly typed: string }): string {
  return `${title}: ${typedChangeWords(change)} did not save. It is as it was.`;
}

/** A saved value with nothing in it. */
export const LEFT_BLANK = "left blank";
