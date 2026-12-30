import { z } from "zod";

// ---------------------------------------------------------------------------
// The version of a plan that somebody has on screen, as they name it when they
// send it to its venue: for a review (plan-send.ts) or with an enquiry
// (enquiry.ts). One shape for both, in a module of its own, because the public
// enquiry forms carry whatever enquiry.ts brings with it.
// ---------------------------------------------------------------------------

export interface PlanSendRequest {
  /** The version on screen: the plan's revision, an integer, 1 or more. */
  readonly revision: number;
  /** planDocumentDigest of the document as this sender was given it: 64 hex characters. */
  readonly digest: string;
  /** The count of removals that document was read at, as a save names it. */
  readonly removals: number;
  /** Only when the person typed another one: with none, the plan keeps the name it has. 1 to 200 characters, trimmed. */
  readonly name?: string;
}

/** Strict: a key nobody named is refused, never dropped. */
export const PlanSendRequestSchema: z.ZodType<PlanSendRequest> = z.strictObject({
  revision: z.number().int().min(1),
  digest: z.string().regex(/^[0-9a-f]{64}$/u, "Not a digest"),
  removals: z.number().int().nonnegative(),
  // As a plan's name is taken everywhere else, and held to what the database can keep: a null character it refuses
  // would be a failure of the server, which the sender takes for a lost answer and asks again without end.
  name: z.string().trim().min(1).max(200).refine((name) => !name.includes("\u0000"), "The name holds a character that cannot be stored").optional(),
});
