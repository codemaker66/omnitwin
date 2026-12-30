import { ClientPayToSchema, PAY_TO_FIELDS, SaveVenuePayToSchema, sortCodeWords, type ClientPayTo } from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import { refusedWords } from "../billing-details/billing-details-form.js";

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
export const NUMBERS_NOT_KEPT = "You were changing these. The two numbers you typed were not kept: type them again.";
