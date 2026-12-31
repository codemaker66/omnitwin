import { z } from "zod";
import { SentEmailSchema } from "./enquiry-reply.js";

// ---------------------------------------------------------------------------
// A letter that tells a client of one thing on their proposal, with a link to
// it: that a deposit is asked for, or that the venue has answered them. The desk
// says before the press whom it goes to, and afterwards what became of it: one of
// the four things a reply's email is (enquiry-reply.ts), and never more than is
// known.
//
// The link is in none of these answers.
// ---------------------------------------------------------------------------

/** Whom a letter would go to if it were pressed now, or why none would. */
export const LetterClientSchema = z.object({
  /** Null where nothing would be emailed; `why` then says so in a sentence. */
  to: z.string().min(1).nullable(),
  /** What a letter calls them, their first name where that is known; null where no name is. */
  name: z.string().min(1).nullable(),
  why: z.string().min(1).nullable(),
  /** A test venue's email goes to the venue's own address. */
  testVenue: z.boolean(),
});
export type LetterClient = z.infer<typeof LetterClientSchema>;

export const ClientLetterSchema = z.object({
  /** What it tells of, by its id. */
  about: z.uuid(),
  to: z.string().nullable(),
  email: SentEmailSchema,
  /** When its link was first opened; null while it has not been. By whom is not known. */
  openedAt: z.iso.datetime({ offset: true }).nullable(),
});
export type ClientLetter = z.infer<typeof ClientLetterSchema>;

/** What stands beside `data` where it is read: whom a letter would reach, and the letters there are. */
export const ClientLettersSchema = z.object({ client: LetterClientSchema, sent: z.array(ClientLetterSchema) });
export type ClientLetters = z.infer<typeof ClientLettersSchema>;

/** The address the screen named beside the press. Left out, nothing is emailed. */
export const LetterToSchema = z.string().trim().min(1).max(320);
