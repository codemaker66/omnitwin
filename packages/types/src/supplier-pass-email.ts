import { z } from "zod";
import { SentEmailSchema } from "./enquiry-reply.js";

// ---------------------------------------------------------------------------
// A supplier's pass that goes to them by email: what the venue's team is told
// of it. An email is said to be one of the four things a reply's is
// (enquiry-reply.ts), and never more than is known: "sent" is the email
// service's word that it took it, not that it arrived or was read.
//
// The supplier's link is in none of these. What a page sends with a press, and
// what it is answered, is in supplier-pass-sending.ts.
// ---------------------------------------------------------------------------

const InstantSchema = z.iso.datetime({ offset: true });

/** The most passes one venue emails in an hour: more than a team sends, and a stop for a page that runs away. */
export const SUPPLIER_PASS_EMAILS_AN_HOUR = 30;
/** The most times one pass is emailed in an hour. */
export const SUPPLIER_PASS_EMAILS_OF_ONE_AN_HOUR = 5;

/** Why no pass can be emailed from here. */
export const SUPPLIER_PASS_EMAIL_REFUSALS = [
  /** The event is cancelled, or was lost: the sentence says which. */
  "EVENT_ENDED",
  "EMAIL_NOT_SET_UP",
  "NO_SENDER_OF_ITS_OWN",
  /** This deployment has no public address that a link in a letter could open. */
  "NO_PUBLIC_ADDRESS",
] as const;
export const SupplierPassEmailRefusalSchema = z.object({ code: z.enum(SUPPLIER_PASS_EMAIL_REFUSALS), error: z.string().min(1) });
export type SupplierPassEmailRefusal = z.infer<typeof SupplierPassEmailRefusalSchema>;

/** Whether passes can be emailed from an event's board, for a page that asks for it. */
export const SupplierPassEmailingSchema = z.object({
  /** Why not, in words for the desk; null when they can. */
  refusal: SupplierPassEmailRefusalSchema.nullable(),
  /** A test venue's email goes to the venue's own address and never to the supplier. */
  testVenue: z.boolean(),
  /** Where a supplier's answer will land. */
  answersTo: z.string(),
});
export type SupplierPassEmailing = z.infer<typeof SupplierPassEmailingSchema>;

/** The email that carried a pass's newest link, as the venue's team reads it back. */
export const SupplierPassEmailedSchema = z.object({
  /** The sending's own id, which opens nothing. */
  id: z.uuid(),
  /** The address it went to, a test venue's own where that is where it went. Null while its email is not begun, when it
   *  never was, and once the address has been cleared. */
  to: z.string().nullable(),
  /** Whoever pressed Send; null once their account has gone. */
  sentByName: z.string().nullable(),
  /** When Send was pressed. */
  writtenAt: InstantSchema,
  email: SentEmailSchema,
});
export type SupplierPassEmailed = z.infer<typeof SupplierPassEmailedSchema>;

/** Why a link to a pass that was once good opens nothing, for whoever holds it. */
export const SUPPLIER_LINK_CLOSED = {
  /** The venue withdrew the pass. */
  withdrawn: "SUPPLIER_LINK_WITHDRAWN",
  /** Another link was made in its place, for this pass or a fresh one. */
  replaced: "SUPPLIER_LINK_REPLACED",
  /** Its last day has gone by. */
  ended: "SUPPLIER_LINK_ENDED",
} as const;
export type SupplierLinkClosed = (typeof SUPPLIER_LINK_CLOSED)[keyof typeof SUPPLIER_LINK_CLOSED];
