import { z } from "zod";
import { BILLING_ADDRESS_MAX, LEGAL_NAME_MAX, tidyLine, tidyLines } from "./billing-details.js";
import { refuseUnstorable } from "./event-day-ops.js";

// ---------------------------------------------------------------------------
// Whom an accepted proposal's invoices are made out to (T-NNN): a name, an
// address and, if the client needs one on them, a reference of their own. Kept
// once for each proposal, given by the client on their link or written down by
// the office. An invoice copies the words as they are kept, so they are tidied
// as they are saved. Nothing waits for them.
// ---------------------------------------------------------------------------

export const BILL_TO_MAX = { name: LEGAL_NAME_MAX, address: BILLING_ADDRESS_MAX, reference: 60 } as const;

/**
 * What came along unseen from wherever the words were pasted: control characters, and the marks that turn round the
 * direction of all that follows them. They are taken out and not refused, because nobody could find in the box what
 * they were asked to mend. A tab, a hard space and every way of ending a line are spaces and lines as they were meant.
 */
function withoutTheUnseen(text: string): string {
  return text.replace(/\r\n|[\r\v\f\u0085\u2028\u2029]/gu, "\n").replace(/[^\P{Cc}\t\n]|[\u202A-\u202E\u2066-\u2069]/gu, "");
}

/** Something that shows: a line of nothing but joiners, fillers and blanks is an empty one. Within other words they stay, where a script needs them. */
const SHOWS = /[^\s\p{Cc}\p{Default_Ignorable_Code_Point}\uFFF9-\uFFFB\u2800]/u;

/** A name or a reference as it is kept. */
export function tidyBillToLine(text: string): string {
  const line = tidyLine(withoutTheUnseen(text));
  return SHOWS.test(line) ? line : "";
}

/** An address as it is kept: its lines, and none in which nothing shows. */
export function tidyBillToAddress(text: string): string {
  return tidyLines(withoutTheUnseen(text)).split("\n").filter((line) => SHOWS.test(line)).join("\n");
}

const kept = (max: number) => z.string().min(1).max(max).superRefine(refuseUnstorable);

/** A save of all three, begun from the revision that the page showed. */
export const SaveBillToSchema = z.object({
  name: z.string().transform(tidyBillToLine).pipe(kept(BILL_TO_MAX.name)),
  address: z.string().transform(tidyBillToAddress).pipe(kept(BILL_TO_MAX.address)),
  /** Null, or nothing that shows: they need none. */
  reference: z.string().nullable().transform((text) => (text === null ? null : tidyBillToLine(text) || null)).pipe(kept(BILL_TO_MAX.reference).nullable()),
  revision: z.number().int().nonnegative(),
}).strict();
export type SaveBillTo = z.infer<typeof SaveBillToSchema>;

/** As the client reads it on their link. */
export const ClientBillToSchema = z.object({
  /** Null, as the address is, until somebody has said. */
  name: z.string().nullable(),
  /** Its lines, one under the other. */
  address: z.string().nullable(),
  reference: z.string().nullable(),
  /** Goes up with each save, and as words are taken out; 0 before the first. */
  revision: z.number().int().nonnegative(),
  /** Whose words they are: who saved them last. */
  givenBy: z.enum(["client", "venue"]).nullable(),
  updatedAt: z.iso.datetime({ offset: true }).nullable(),
  /** The name given with the yes, which the field starts with. Nothing is on record for it. */
  acceptedName: z.string().nullable(),
  /** Whether the pages ask for it while nobody has said: not for an event that is not going ahead. */
  asks: z.boolean(),
  /** Not once the proposal is open again; nor, by the client's link, once the venue has archived it. */
  mayChange: z.boolean(),
});
export type ClientBillTo = z.infer<typeof ClientBillToSchema>;

/** As the office reads it. */
export const ProposalBillToSchema = ClientBillToSchema.extend({
  /** The colleague who wrote it down, or FORMER_COLLEAGUE; null where the client gave it, or nobody did. */
  updatedBy: z.string().nullable(),
  /** When an erasure or the end of the time for which it is kept took what was here; null otherwise. The name, the address and the reference are null then, and the revision goes on. */
  clearedAt: z.iso.datetime({ offset: true }).nullable().default(null),
  /** The client's own address in the People Book, for whoever may read it there; null where there is none. */
  known: z.object({ name: z.string().nullable(), address: z.string() }).nullable(),
});
export type ProposalBillTo = z.infer<typeof ProposalBillToSchema>;

/** The code of a save made over words that were changed since the page read them. Its details are those that stand. */
export const BILL_TO_CHANGED = "BILL_TO_CHANGED";
/** Asked of a proposal that nobody has accepted, or that is open again. */
export const BILL_TO_NOT_ACCEPTED = "PROPOSAL_NOT_ACCEPTED";
/** Sent by the link of a proposal that the venue has archived: the client reads what is there, and asks the venue. */
export const PROPOSAL_ARCHIVED = "PROPOSAL_ARCHIVED";
/** The client's link no longer opens the proposal. A code of its own: a plain NOT_FOUND is how an API from before these routes answers. */
export const PROPOSAL_LINK_CLOSED = "PROPOSAL_LINK_CLOSED";
