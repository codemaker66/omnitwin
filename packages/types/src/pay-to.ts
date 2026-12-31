import { z } from "zod";
import { tidyLine } from "./billing-details.js";
import { refuseUnstorable } from "./event-day-ops.js";

// ---------------------------------------------------------------------------
// Where a venue's clients pay by bank transfer (T-NNN): the name on the
// account, its sort code and its number, kept once in Venue settings and read
// by a client beside what is due. All three or none.
//
// Only the way they are written is checked. Nothing here can tell whose
// account it is, and nothing that shows them may say that somebody has.
// ---------------------------------------------------------------------------

export const ACCOUNT_NAME_MAX = 140;

/** Who may change them: the venue's own administrators. A manager sets prices and terms, not where the money goes. */
export const PAY_TO_ROLES = ["admin"] as const;

/** What is said at a field that cannot be saved as it is. */
export const PAY_TO_REFUSALS = {
  accountName: "Give the name on the account.",
  sortCode: "A sort code is six digits, like 12-34-56.",
  accountNumber: "An account number is eight digits. Put a nought in front of seven.",
} as const;
export const PAY_TO_FIELDS = ["accountName", "sortCode", "accountNumber"] as const;

/** A number as it is kept, from however it was typed or pasted: no space, no hyphen or dash, and no mark that cannot be seen. */
const bare = (text: string): string => text.replace(/[\s\p{Pd}\p{Cf}\u2212]/gu, "");

/** Whether a name has a character that can be seen: not a space of any kind, a control, or a mark that is drawn as nothing.
 *  The two tables' CHECKs say the same (drizzle/*_venue_pay_to.sql). */
const SEEN = /[^\p{White_Space}\p{Default_Ignorable_Code_Point}\p{Cc}\u2800\uFFF9-\uFFFB]/u;

const sixDigits = z.string().regex(/^[0-9]{6}$/u, PAY_TO_REFUSALS.sortCode);
const eightDigits = z.string().regex(/^[0-9]{8}$/u, PAY_TO_REFUSALS.accountNumber);

/** The details as a page may show them: whole, the two numbers in digits alone. */
export const ClientPayToSchema = z.object({ accountName: z.string().min(1), sortCode: sixDigits, accountNumber: eightDigits });
export type ClientPayTo = z.infer<typeof ClientPayToSchema>;

/** "12-34-56", as it is shown, said and copied. */
export function sortCodeWords(sortCode: string): string {
  return sortCode.replace(/^([0-9]{2})([0-9]{2})([0-9]{2})$/u, "$1-$2-$3");
}

/** The details as every colleague who writes quotes reads them. */
export const VenuePayToSchema = z.object({
  /** Null while nobody has given any, and once they were taken away. */
  payTo: ClientPayToSchema.nullable(),
  /** Goes up with each change; 0 before the first. */
  revision: z.number().int().nonnegative(),
  updatedAt: z.iso.datetime({ offset: true }).nullable(),
  /** The colleague's name, or FORMER_COLLEAGUE; null before the first change. */
  updatedBy: z.string().nullable(),
  /** A test venue takes no money, so its clients are shown none of this. */
  testVenue: z.boolean(),
  /** The venue's administrators and managers whom the email about the last change did not reach as far as is known, by name;
   *  whoever reads this is EMAILED_YOU, the last of a list.
   *  For its administrators alone, and for some days; absent where there is nothing to say, and from an older API. */
  emails: z.object({ notSent: z.array(z.string()), going: z.array(z.string()), unknown: z.array(z.string()) }).optional(),
});
export type VenuePayTo = z.infer<typeof VenuePayToSchema>;
export type PayToEmails = NonNullable<VenuePayTo["emails"]>;
/** The reader's own place in those lists. Said here and not found by the page, since two colleagues may have one name. */
export const EMAILED_YOU = "you";

/** How many of the earlier details are read, the newest. */
export const EARLIER_PAY_TO_READ = 50;

/** What stood before the details that stand now, the newest first: what clients read, from when to when, and who set it. */
export const EarlierPayToSchema = z.object({
  earlier: z.array(z.object({
    revision: z.number().int().positive(),
    /** Null for a time in which there were none, once they were taken away. */
    payTo: ClientPayToSchema.nullable(),
    from: z.iso.datetime({ offset: true }),
    until: z.iso.datetime({ offset: true }),
    /** The colleague's name, or FORMER_COLLEAGUE. */
    changedBy: z.string(),
  })),
  /** Whether there are older ones than these. */
  more: z.boolean(),
});
export type EarlierPayTo = z.infer<typeof EarlierPayToSchema>;

/** A save of all three, or of three nulls, which takes them away. An empty field is refused: it never takes anything away. */
export const SaveVenuePayToSchema = z.object({
  accountName: z.string().transform(tidyLine)
    .pipe(z.string().regex(SEEN, PAY_TO_REFUSALS.accountName).max(ACCOUNT_NAME_MAX, `The name can have ${String(ACCOUNT_NAME_MAX)} characters at most.`).superRefine(refuseUnstorable))
    .nullable(),
  sortCode: z.string().transform(bare).pipe(sixDigits).nullable(),
  accountNumber: z.string().transform(bare).pipe(eightDigits).nullable(),
  /** The revision the page showed. */
  revision: z.number().int().nonnegative(),
}).strict().superRefine((sent, ctx) => {
  const missing = PAY_TO_FIELDS.filter((field) => sent[field] === null);
  if (missing.length === PAY_TO_FIELDS.length) return;
  for (const field of missing) ctx.addIssue({ code: "custom", path: [field], message: PAY_TO_REFUSALS[field] });
});
export type SaveVenuePayTo = z.input<typeof SaveVenuePayToSchema>;

/** The code of a save made over details that were changed since the page read them. Its details are the ones that stand (VenuePayToSchema). */
export const PAY_TO_CHANGED = "PAY_TO_CHANGED";
