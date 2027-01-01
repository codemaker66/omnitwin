import { z } from "zod";
import { SentEmailSchema } from "./enquiry-reply.js";

// ---------------------------------------------------------------------------
// Whose a booking is, and what confirming it tells them. Confirming one emails
// its client that they are booked, once, so whoever is about to press it is
// told first who hears of it, or why nobody does; and once it is confirmed,
// what became of that email.
// ---------------------------------------------------------------------------

/** Why confirming a booking emails nobody. */
export const CLIENT_UNSENT_REASONS = [
  /** It is no enquiry's: nobody's address is known from it. */
  "no_enquiry",
  /** Its event has more than one enquiry, and nobody chooses for you. */
  "several_enquiries",
  "declined",
  "withdrawn",
  /** The enquiry was put away before anybody decided it. */
  "put_away",
  "no_address",
  /** They were told when it was confirmed the first time, or it stood confirmed before. */
  "confirmed_before",
  /** An enquiry of a venue's demonstration: nobody wrote it. */
  "sample",
  /** Its day has gone. */
  "over",
] as const;
export const ClientUnsentReasonSchema = z.enum(CLIENT_UNSENT_REASONS);
export type ClientUnsentReason = z.infer<typeof ClientUnsentReasonSchema>;

/**
 * What was said beside the press that confirms a booking: whose enquiry it is,
 * the address it emails (null where it emails nobody), and whether it approves
 * their enquiry. The press asks for exactly that, so nobody is written to, and
 * no enquiry is settled, that whoever pressed it was not told of.
 */
export const ClientToTellSchema = z.object({
  enquiryId: z.uuid(),
  address: z.string().nullable(),
  settles: z.boolean(),
});
export type ClientToTell = z.infer<typeof ClientToTellSchema>;

/** The confirmation was refused, and nothing was saved: it would tell somebody else by now, or settle something else, than was said beside it. */
export const CONFIRM_TELLS_OTHERWISE = "CONFIRM_TELLS_OTHERWISE";

export const BookingClientSchema = z.object({
  /** The one enquiry it is for; null where there is none, or more than one. */
  enquiryId: z.uuid().nullable(),
  /** As they gave it; null when what they gave does not read as a name. */
  name: z.string().nullable(),
  address: z.string().nullable(),
  phone: z.string().nullable(),
  /** Nobody has decided their enquiry yet. Confirming the booking approves it; one confirmed without telling them left it so. */
  settles: z.boolean(),
  /** Why confirming it emails nobody, or, once it is confirmed, why nobody was; null where it emails them, where their email
   *  is known of, and for a confirmed booking of no enquiry. */
  unsent: ClientUnsentReasonSchema.nullable(),
  /** What became of the email that says they are booked; null before it is confirmed, and where none was to go. */
  email: SentEmailSchema.nullable(),
});
export type BookingClient = z.infer<typeof BookingClientSchema>;

/** What confirming a booking does for its client, of what is known of them; null where it emails nobody and settles nothing. */
export function clientToTell({ enquiryId, address, settles, unsent }: Pick<BookingClient, "enquiryId" | "address" | "settles" | "unsent">): ClientToTell | null {
  const to = unsent === null ? address : null;
  return enquiryId === null || (to === null && !settles) ? null : { enquiryId, address: to, settles };
}
