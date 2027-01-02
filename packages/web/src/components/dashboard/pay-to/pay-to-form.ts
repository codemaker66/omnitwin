import { ClientPayToSchema, EMAILED_YOU, PAY_TO_FIELDS, SaveVenuePayToSchema, sortCodeWords, type ClientPayTo, type PayToEmails, type VenuePayTo } from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import { refusedWords } from "../billing-details/billing-details-form.js";
import { changedWhen } from "../changed-elsewhere.js";
import { venueCalendarDate, venueMoment } from "../enquiries/enquiry-desk-format.js";

// ---------------------------------------------------------------------------
// Where the venue's clients pay, in its form (T-NNN). Pure. The details are one
// answer: the sort code of one account with the number of another is nobody's.
// ---------------------------------------------------------------------------

export type PayToField = (typeof PAY_TO_FIELDS)[number];
/** What stands in the three fields. */
export type PayToFields = Readonly<Record<PayToField, string>>;
/** What somebody typed. A field that nobody touched is not in it. */
export type PayToTyped = Readonly<Partial<Record<PayToField, string>>>;

export const FIELD_NAMES: Readonly<Record<PayToField, string>> = { accountName: "Name on the account", sortCode: "Sort code", accountNumber: "Account number" };
export const HINTS: Readonly<Record<PayToField, string>> = {
  accountName: "As the bank has it.", sortCode: "Six digits.", accountNumber: "Eight digits. Put a nought in front of seven.",
};

/** The fields before anybody types: what stands, or the name on the venue's bills to start with, which is on record nowhere here. */
export function startOf(payTo: ClientPayTo | null, legalName: string | null): PayToFields {
  return payTo === null ? { accountName: legalName ?? "", sortCode: "", accountNumber: "" } : { ...payTo, sortCode: sortCodeWords(payTo.sortCode) };
}

/** Which of them somebody changed, so that something would be lost with the page. */
export function changedFields(typed: PayToTyped, start: PayToFields): readonly PayToField[] {
  return PAY_TO_FIELDS.filter((field) => typed[field] !== undefined && typed[field] !== start[field]);
}

export interface PayToReading {
  /** Null while something is wrong with them. */
  readonly payTo: ClientPayTo | null;
  readonly mistakes: Readonly<Partial<Record<PayToField, string>>>;
}

/** The fields as the API would take them, or what is wrong, by the field it is said at. */
export function readFields(fields: PayToFields): PayToReading {
  const sent = SaveVenuePayToSchema.safeParse({ ...fields, revision: 0 });
  if (sent.success) return { payTo: ClientPayToSchema.parse(sent.data), mistakes: {} };
  const mistakes: Partial<Record<PayToField, string>> = {};
  for (const { path, message } of sent.error.issues) {
    const field = PAY_TO_FIELDS.find((one) => one === path[0]);
    if (field !== undefined) mistakes[field] ??= message;
  }
  return { payTo: null, mistakes };
}

export function samePayTo(one: ClientPayTo | null, other: ClientPayTo | null): boolean {
  return PAY_TO_FIELDS.every((field) => one?.[field] === other?.[field]);
}

const LIST = new Intl.ListFormat("en-GB", { style: "long", type: "conjunction" });

/** What is different in `mine` from the account that stands, in words. */
export function differsWords(mine: ClientPayTo, stands: ClientPayTo): string {
  const names = PAY_TO_FIELDS.filter((field) => mine[field] !== stands[field]).map((field) => `the ${FIELD_NAMES[field].toLowerCase()}`);
  if (names.length === 0) return "They are the same.";
  if (names.length === PAY_TO_FIELDS.length) return "All three are different.";
  const listed = LIST.format(names);
  return names.length === 1 ? `Only ${listed} is different.` : `${listed.replace(/^t/u, "T")} are different.`;
}

/** How clients come to know of it. A page that is opened on another day has nothing to compare the new account with but the day since when it has been there.
 *  `before`: whether details ever stood here: an account that was taken away first may have been paid into or noted all the same. */
export function clientsToldWords(mine: ClientPayTo | null, stands: ClientPayTo | null, before: boolean): string {
  if (mine === null || stands === null) {
    const ring = stands !== null ? " Ring anybody who has paid into it or noted it." : before ? " Ring anybody who has paid into an account that stood here before, or noted one." : "";
    return `Your clients are not written to about it: a client sees it on their page.${ring}`;
  }
  const another = mine.sortCode !== stands.sortCode || mine.accountNumber !== stands.accountNumber;
  return `Your clients are not written to about it. Their page shows the new details, and since what day they have been there.${another ? " Ring anybody who has paid into the other account." : ""}`;
}

/** Whom the email about the last change has not reached, as far as is known; null where there is nothing to say. */
export function emailsWords(emails: PayToEmails | undefined): string | null {
  if (emails === undefined) return null;
  const { notSent, unknown, going } = emails;
  const said = [
    ...(notSent.length === 0 ? [] : [`The email about this change did not go to ${LIST.format(notSent)}.`]),
    ...(unknown.length === 0 ? [] : [`Nobody can tell whether the email about this change went to ${LIST.format(unknown)}.`]),
    ...([...notSent, ...unknown].every((name) => name === EMAILED_YOU) ? [] : ["Tell them yourself."]),
    ...(going.length === 0 ? [] : [`The email about this change was still on its way to ${LIST.format(going)} when this was last read.`]),
  ];
  return said.length === 0 ? null : said.join(" ");
}

/** Told under an open form or question once what stands is read to have been changed since it was begun. */
export function changedSinceWords(standing: VenuePayTo, nowMs: number): string {
  const when = standing.updatedAt === null ? "" : changedWhen(standing.updatedAt, nowMs);
  return `The bank details were changed${standing.updatedBy === null ? "" : ` by ${standing.updatedBy}`}${when === "" ? "" : ` ${when}`}, after you began. Nothing is saved over them before you have chosen.`;
}
/** What else is told there, to somebody who followed the notice of a change. */
export const FOLLOWED_THE_SAME = "The bank details have not changed since you began.";
export const FOLLOWED_NOT_READ = "The bank details could not be read again just now, so nobody can tell whether they were changed after you began.";

/** "Tue 27 Oct 2026, 14:05": what is kept for years names its year. */
export function momentWithYear(iso: string): string {
  const [moment, day] = [venueMoment(iso), venueCalendarDate(iso)];
  return moment === null || day === null ? iso : moment.replace(",", ` ${day.slice(0, 4)},`);
}

/** Why a save was refused. Only an administrator's goes through, whatever this page was opened as. */
export function payToRefusedWords(error: unknown, sent: ClientPayTo | null): string {
  if (error instanceof ApiError && error.status === 403) return "Only the venue's administrators can change these, so nothing was changed.";
  const words = refusedWords(error, "these bank details");
  return sent === null ? words.replace(STILL_TYPED, "") : words;
}

const STILL_TYPED = " What you typed is still here.";
/** The same for somebody who has gone to another page meanwhile, where the two numbers went with this one. */
export function toldElsewhere(words: string, sent: ClientPayTo | null): string {
  return `The venue's bank details: ${words.replace(STILL_TYPED, "")}${sent === null ? "" : " The two numbers you typed were not kept."}`;
}

export const NOT_THERE = "No answer came to that save, and the bank details, read again just now, do not have it. Nothing was changed: press save again.";
export const NOT_KNOWN = "No answer came to that save, and the bank details could not be read again, so nobody can tell whether it was saved. Look here again before you tell a client.";
/** Said once the page has read that a save without an answer is stored: under what was typed since, if anything was. */
export const WENT_THROUGH = "Your last change went through after all. Nothing here is left to save.";
export const WENT_THROUGH_TYPED_ON = "Your last change went through after all. What you have typed since is not saved yet.";
export const NUMBERS_NOT_KEPT = "You were changing these. The two numbers you typed were not kept: type them again.";
export const NUMBERS_NOT_FILLED_IN = "You were changing the name. Type the two numbers too: the ones on record are not filled in beside it.";
/** Under the details where words are kept: said once they are read to have been changed since. */
export const CHANGED_SINCE_BEGUN = "The bank details were changed after you began your changes. Yours are still here, not saved yet.";
