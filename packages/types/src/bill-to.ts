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

const kept = (max: number) => z.string().min(1).max(max).superRefine(refuseUnstorable);

/** A save of all three, begun from the revision that the page showed. */
export const SaveBillToSchema = z.object({
  name: z.string().transform(tidyLine).pipe(kept(BILL_TO_MAX.name)),
  address: z.string().transform(tidyLines).pipe(kept(BILL_TO_MAX.address)),
  /** Null, or nothing but spaces: they need none. */
  reference: z.string().nullable().transform((text) => (text === null || tidyLine(text) === "" ? null : tidyLine(text))).pipe(kept(BILL_TO_MAX.reference).nullable()),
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
  /** Goes up with each save; 0 before the first. */
  revision: z.number().int().nonnegative(),
  /** Whose words they are: who saved them last. */
  givenBy: z.enum(["client", "venue"]).nullable(),
  updatedAt: z.iso.datetime({ offset: true }).nullable(),
  /** The name given with the yes, which the field starts with. Nothing is on record for it. */
  acceptedName: z.string().nullable(),
  /** Whether the pages ask for it while nobody has said: not for an event that is not going ahead. */
  asks: z.boolean(),
});
export type ClientBillTo = z.infer<typeof ClientBillToSchema>;

/** As the office reads it. */
export const ProposalBillToSchema = ClientBillToSchema.extend({
  /** The colleague who wrote it down, or FORMER_COLLEAGUE; null where the client gave it, or nobody did. */
  updatedBy: z.string().nullable(),
  /** The client's own address in the People Book, for whoever may read it there; null where there is none. */
  known: z.object({ name: z.string().nullable(), address: z.string() }).nullable(),
  /** Not once the proposal is open again. */
  mayChange: z.boolean(),
});
export type ProposalBillTo = z.infer<typeof ProposalBillToSchema>;

/** The code of a save made over words that were changed since the page read them. Its details are those that stand. */
export const BILL_TO_CHANGED = "BILL_TO_CHANGED";
/** Asked of a proposal that nobody has accepted, or that is open again. */
export const BILL_TO_NOT_ACCEPTED = "PROPOSAL_NOT_ACCEPTED";
/** The client's link no longer opens the proposal. A code of its own: a plain NOT_FOUND is how an API from before these routes answers. */
export const PROPOSAL_LINK_CLOSED = "PROPOSAL_LINK_CLOSED";
