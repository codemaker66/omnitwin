import { venueCalendarDate, venueDate, venueSince } from "./enquiries/enquiry-desk-format.js";

// ---------------------------------------------------------------------------
// The desks' one way of saying that a colleague changed a record after it was
// opened here, in the Diary's words (a booking's drawer says "This booking was
// changed elsewhere at 15:32, so nothing was saved."). The Pipeline desk says
// it of a deal, the competitor watch of a venue in the set. Nothing the person
// typed is lost: what was saved stands beside it.
// ---------------------------------------------------------------------------

/** What was changed: a deal on the Pipeline desk, a venue in the set or a rate
 *  on the Pricing desk, a client's setup review or billing record. */
export type ChangedRecord = "deal" | "venue" | "rate" | "setup review" | "billing record";

/** "at 15:32" when the change was on the venue's today, else
 *  "on Tue 22 Sep at 15:32"; empty when the moment cannot be read. */
export function changedWhen(iso: string, nowMs: number, zone?: string): string {
  const since = venueSince(iso, nowMs, zone);
  if (since === null) return "";
  const sameDay = venueCalendarDate(iso, zone) === venueCalendarDate(new Date(nowMs).toISOString(), zone);
  return sameDay ? `at ${since}` : `on ${since.replace(", ", " at ")}`;
}

function changedElsewhere(record: ChangedRecord, iso: string, nowMs: number, zone: string | undefined, start = "This"): string {
  const when = changedWhen(iso, nowMs, zone);
  return `${start} ${record} was changed elsewhere${when === "" ? "" : ` ${when}`}`;
}

/** The same refusal told as a notice, to somebody who has left the form: there
 *  is nothing beside anything there, so that sentence is left out. */
export function withoutBesideWords(words: string): string {
  return words.replace(/ The saved version(?: of the rest)? is shown beside yours\.$/u, "");
}

/** A save refused with the person's words still in the form, the saved
 *  values shown beside them. */
export function notSavedWords(record: ChangedRecord, iso: string, nowMs: number, zone?: string): string {
  return `${changedElsewhere(record, iso, nowMs, zone)}, so nothing was saved. The saved version is shown beside yours.`;
}

/** The same where what changed is not a field the person typed in, but what
 *  their words are read with: `now` says how that stands. */
export function notSavedNowWords(record: ChangedRecord, iso: string, nowMs: number, now: string, zone?: string): string {
  return `${changedElsewhere(record, iso, nowMs, zone)}, so nothing was saved. ${now}`;
}

/** A press with nothing typed (a figure taken from a quote) refused: the
 *  record now shows what stands. */
export function notChangedWords(record: ChangedRecord, iso: string, nowMs: number, zone?: string): string {
  return `${changedElsewhere(record, iso, nowMs, zone)}, so nothing was changed. It now stands as shown above.`;
}

/** A deal's save that got no answer, with a colleague's newer value found in
 *  its place. Theirs may have come after it, so nothing is said of whether it
 *  was saved: only what stands now. */
export function noAnswerChangedWords(iso: string, nowMs: number, typed: boolean, zone?: string): string {
  return `${changedElsewhere("deal", iso, nowMs, zone, "No answer came, and this")}. ${typed ? "The saved version is shown beside yours." : "It now stands as shown above."}`;
}

/** The same of a move, with the deal found at a third stage. */
export function noAnswerMovedWords(move: string, stage: string): string {
  return `No answer came about ${move}. The deal is now at ${stage}.`;
}

/** A move of a deal (a step on, or closing it) refused because a colleague
 *  changed its next step or its date since it was read: nothing was moved, and
 *  the deal stands as shown above. Closing keeps the words that were typed. */
export function notMovedWords(iso: string, nowMs: number, keptWords: boolean, zone?: string): string {
  return `${notChangedWords("deal", iso, nowMs, zone)}${keptWords ? " Your words are still here." : ""}`;
}

/** Closing a deal that left its stage while the press was on its way: nothing
 *  was moved, and the form stays. The deal is read again; if it can no longer
 *  be closed so, closingPutAwayWords takes this sentence's place. */
export const CLOSING_OVERTAKEN = "This deal moved on as you pressed, so nothing was changed. Your words are still here.";

/** "a", "a and b", "a, b and c". */
const LIST = new Intl.ListFormat("en-GB", { style: "long", type: "conjunction" });

/** A deal being closed, found at a stage that closing is not open from: its
 *  form has gone, so everything given in it is said, for the person to use. */
export function closingPutAwayWords(stage: string, to: string, given: readonly string[]): string {
  return `This deal is now ${stage}, so the move to ${to} was not made. You had given ${LIST.format(given)}.`;
}

/** A deal being closed, found closed so already for another reason or by
 *  another person: what was given in the form is not on the deal's record, so
 *  it is said, with the way to keep it. */
export function closedAlreadyWords(to: string, given: readonly string[]): string {
  return `This deal was already marked ${to}, so yours was not saved. You had given ${LIST.format(given)}. Add it as a note to keep it.`;
}

/** A next step as it was typed: "\"Send the menus\" due 9 Oct 2026". */
export function typedStepWords(step: { readonly nextAction?: string; readonly nextActionDueAt?: string | null }): string {
  return [
    step.nextAction === undefined || step.nextAction === "" ? null : `"${step.nextAction}"`,
    step.nextActionDueAt === undefined ? null
      : step.nextActionDueAt === null ? "with no due date" : `due ${venueDate(step.nextActionDueAt) ?? step.nextActionDueAt}`,
  ].filter((part): part is string => part !== null).join(" ");
}

/** The person's own move puts the next step's editor away: words typed there
 *  and not saved are said, so they can be written again, beside the step the
 *  deal has now. That is the new stage's own, or a colleague's who had moved
 *  the deal there already; nothing here can tell which, so neither is said. */
export function stepPutAwayWords(typed: string, now: { readonly nextAction: string; readonly nextActionDueAt: string | null }): string {
  const standing = now.nextActionDueAt === null ? `"${now.nextAction}"` : typedStepWords(now);
  return `The next step ${typed} was not saved. The deal's next step is now ${standing}.`;
}

/** Drafting a proposal makes the draft before it moves the deal; the move
 *  refused for a colleague's change to the next step or its date leaves the
 *  draft made and the deal where it was. */
export function draftNotMovedWords(iso: string, nowMs: number, zone?: string): string {
  return `${changedElsewhere("deal", iso, nowMs, zone)}, so it was not moved to Proposal drafting. It now stands as shown above. The proposal draft is made.`;
}

/** A move refused for a colleague's change after the person had gone to
 *  another deal: said in a notice that stays, naming the deal and the move,
 *  and everything given to close it, or that the draft is made. */
export function refusedMoveAwayWords(title: string, move: { readonly to: string; readonly given: readonly string[]; readonly drafted: boolean }): string {
  if (move.drafted) return `${title}: the proposal draft is made, but the move to ${move.to} was not. The deal was changed elsewhere; open it to see what was saved.`;
  return `${title}: ${moveWords(move.to, move.given)} was not made. It was changed elsewhere; open the deal to see what was saved.`;
}

/** A move with everything given to make it: "the move to Lost, with the
 *  reason \"Too far\" and the venue \"voco Grand Central\",". */
export function moveWords(to: string, given: readonly string[]): string {
  return `the move to ${to}${given.length === 0 ? "" : `, with ${LIST.format(given)},`}`;
}

/** Anything else that failed after the person had gone to another deal: said
 *  in a notice that stays, naming the deal and what they were doing. */
export function notDoneAwayWords(title: string, doing: string): string {
  return `${title}: ${doing} did not save. Open the deal to see how it stands.`;
}

/** The same when no answer came and nobody can tell here whether it was saved:
 *  the deal could not be read either, or has been changed again since. */
export function noAnswerAwayWords(title: string, doing: string): string {
  return `${title}: no answer came about ${doing.replace(/,$/u, "")}. Open the deal to see whether it saved.`;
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
