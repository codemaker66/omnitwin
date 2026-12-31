import { z } from "zod";
import { REPLY_KEY_REUSED_CODE } from "./enquiry-reply.js";
import { CreateSupplierCoordinationPackInputSchema, SupplierCoordinationPackIdSchema } from "./supplier-coordination.js";
import { addRotaDays, rotaInstant, rotaLocalDate } from "./staff-rota-checks.js";
import { SUPPLIER_PASS_EMAIL_REFUSALS, SupplierPassEmailedSchema } from "./supplier-pass-email.js";
import { SupplierPassFactsSchema, oneEmailAddress } from "./supplier-pass-message.js";

// ---------------------------------------------------------------------------
// "Send pass": what a press sends, and what it is answered. One press
// makes the pass and emails it, or emails a pass that was made and not sent.
//
// A press has a key of its own. The letter's link is worked out from it, so the
// key is a secret between the browser and the API: it is stored, logged and
// answered nowhere, and no answer holds the link.
// ---------------------------------------------------------------------------

const InstantSchema = z.iso.datetime({ offset: true });

/** How many of one supplier's passes a sheet gives back as known. */
export const SUPPLIER_PASSES_SEEN = 50;

const ClientKeySchema = z.uuidv4().transform((key) => key.toLowerCase());

/** One whole address, as the page showed it (oneEmailAddress). */
const AddressSchema = z.string().max(2000).transform((typed, ctx) => {
  const read = oneEmailAddress(typed);
  if (read.ok) return read.address;
  ctx.addIssue({ code: "custom", message: read.error });
  return z.NEVER;
});

/** POST /supplier-coordination/events/:eventId/pass-emails: makes a pass and sends it. */
export const SendNewSupplierPassSchema = z.object({
  clientKey: ClientKeySchema,
  /** The pass, as POST /supplier-coordination/packs takes it. Its address is `to` alone. */
  pass: CreateSupplierCoordinationPackInputSchema.refine((pass) => pass.contactEmail === undefined, { path: ["contactEmail"], message: "The address is given once, as `to`." }),
  /** The address the page showed: the supplier's record's, or one typed for this pass where the record has none. */
  to: AddressSchema,
  /** The pass of theirs that this one takes the place of. */
  supersedesPackId: SupplierCoordinationPackIdSchema.nullable(),
  /** The passes of theirs that the sheet knew of and that were not withdrawn. */
  seen: z.array(SupplierCoordinationPackIdSchema).max(SUPPLIER_PASSES_SEEN),
  /** The emails of those passes that it knew of, by their ids: a colleague may have sent one of them since. */
  seenEmails: z.array(z.uuid()).max(SUPPLIER_PASSES_SEEN),
}).strict();
export type SendNewSupplierPassInput = z.input<typeof SendNewSupplierPassSchema>;
export type SendNewSupplierPass = z.output<typeof SendNewSupplierPassSchema>;

/** POST /supplier-coordination/packs/:id/emails: sends a pass that was made before. */
export const SendSupplierPassSchema = z.object({
  clientKey: ClientKeySchema,
  /** Kept on the pass when it is another than the pass has. */
  to: AddressSchema,
  /** The email of this pass that the page knew of, by its id; null for none. */
  seenEmail: z.uuid().nullable(),
  /** The address the pass had when the page read it, as it stood there; null for none. It may have been taken off since. */
  seenAddress: z.string().max(2000).nullable(),
  supersedesPackId: SupplierCoordinationPackIdSchema.nullable(),
}).strict();
export type SendSupplierPassInput = z.input<typeof SendSupplierPassSchema>;
export type SendSupplierPass = z.output<typeof SendSupplierPassSchema>;

export const SentSupplierPassSchema = z.object({
  packId: SupplierCoordinationPackIdSchema,
  emailed: SupplierPassEmailedSchema,
  /** What the email says, for a page whose sheet had been open while the day moved (movedSinceShown). */
  said: SupplierPassFactsSchema,
  /** True when this key had made its letter before: no second pass and no second link was made. */
  replay: z.boolean(),
  /** Whether they may have had a link before this one, which no longer opens. */
  closedEarlier: z.boolean(),
});
export type SentSupplierPass = z.infer<typeof SentSupplierPassSchema>;

const NotSentSchema = z.object({
  error: z.string().min(1),
  /** An earlier press of this same letter may have sent it, and nobody can tell: it is then never said not to have gone. */
  mayHaveGone: z.boolean(),
});

/** 422: it cannot be emailed from here, for the reason the board gives. */
export const SupplierPassEmailRefusedSchema = NotSentSchema.extend({ code: z.enum(SUPPLIER_PASS_EMAIL_REFUSALS) });
export type SupplierPassEmailRefused = z.infer<typeof SupplierPassEmailRefusedSchema>;

/** What a colleague did for the same supplier since the page read the board. */
export const SupplierPassSinceSchema = z.object({
  packId: SupplierCoordinationPackIdSchema,
  /** It was emailed; its email is on its way, or nobody can tell whether it went; or it was made and not emailed. */
  what: z.enum(["sent", "written", "made"]),
  at: InstantSchema,
  byName: z.string().nullable(),
});
export type SupplierPassSince = z.infer<typeof SupplierPassSinceSchema>;

/** 409: something the page showed no longer holds, so nothing was made and nothing went. */
export const SupplierPassHeldBackSchema = z.discriminatedUnion("code", [
  /** The plan was compiled again: a pass made now would carry parts of an older one. */
  NotSentSchema.extend({ code: z.literal("PLAN_COMPILED_SINCE"), compiledAt: InstantSchema }),
  NotSentSchema.extend({ code: z.literal("PASS_MADE_SINCE"), since: SupplierPassSinceSchema }),
  /** `to`: the address in the supplier's record now. */
  NotSentSchema.extend({ code: z.literal("SUPPLIER_ADDRESS_CHANGED"), to: z.string() }),
  /** `to`: the address on the pass now; null once it was taken off. */
  NotSentSchema.extend({ code: z.literal("PASS_ADDRESS_CHANGED"), to: z.string().nullable() }),
  NotSentSchema.extend({ code: z.literal("PASS_WITHDRAWN") }),
  /** This key already made another letter. */
  NotSentSchema.extend({ code: z.literal(REPLY_KEY_REUSED_CODE), emailed: SupplierPassEmailedSchema }),
]);
export type SupplierPassHeldBack = z.infer<typeof SupplierPassHeldBackSchema>;

// ---------------------------------------------------------------------------
// The first screen
// ---------------------------------------------------------------------------

/** How many days ahead, today not counted, a supplier without a page is looked for: time for them to read it, and to ask. */
export const SUPPLIER_PASSES_CHASED_DAYS = 14;

/** When the days end that are looked at from `nowMs`: the midnight after the last of them, on the venue's clock. */
export function supplierPassesChasedUntil(nowMs: number, timeZone: string): number {
  return rotaInstant(addRotaDays(rotaLocalDate(nowMs, timeZone), SUPPLIER_PASSES_CHASED_DAYS + 1), 0, timeZone);
}

/** The events within those days for which a supplier on file is due who has no page that opens, and the soonest of them. */
export const SupplierPassesToSendSchema = z.object({
  events: z.number().int().min(0),
  soonest: z.uuid().nullable(),
});
export type SupplierPassesToSend = z.infer<typeof SupplierPassesToSendSchema>;
