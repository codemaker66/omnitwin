import { z } from "zod";
import { ConfigurationReviewStatusSchema } from "./configuration-review.js";
import { readAnswer } from "./plan-answer.js";
import { PLAN_DOCUMENT_SCHEMA, PlanDocumentV1Schema, PlanIdSchema } from "./plan-document.js";
import { PlanGuestsLoadSchema } from "./plan-guests.js";
import { PlanDecisionSchema } from "./plan-rows.js";
import { FloorPlanOutlineSchema } from "./space.js";
import { ShortCodeSchema } from "./url-identifiers.js";

// ---------------------------------------------------------------------------
// The answer to "open this plan" (T-925)
//
// GET /plans/:ref answers one request with everything a planner needs to open
// a plan: the plan, its room, what this reader may do, its review, and its
// document. One route serves every kind of plan and every kind of reader, so a
// client never chooses between a public and a signed-in read.
//
// A client reads an answer in two steps (readPlanLoadResponse): the envelope,
// of which it leaves out what a later release has added (plan-answer.ts), and
// refuses the rest unless it is one this version reads; and then its document.
// A document of a later shape leaves the rest of the answer readable, so the
// plan can still be opened to look at, and is never saved.
// ---------------------------------------------------------------------------

export const PLAN_ENVELOPE_SCHEMA = "plan-envelope.v1";

/** What decides who may open a plan: a public preview, opened by whoever holds
 *  its id or code; one an account owns; or the venue's own, which has no owner. */
export const PLAN_CLASSES = ["preview", "owned", "venue"] as const;
export const PlanClassSchema = z.enum(PLAN_CLASSES);
export type PlanClass = z.infer<typeof PlanClassSchema>;

/** Who is reading, the first that fits: on the venue's floor; a platform
 *  administrator; the plan's owner; the browser that made a public preview;
 *  anybody else who holds a public preview's id or code. */
export const PLAN_READERS = ["venue", "platform", "owner", "maker", "link"] as const;
export const PlanReaderSchema = z.enum(PLAN_READERS);
export type PlanReader = z.infer<typeof PlanReaderSchema>;

/** Why a plan is only to look at. Where several are true the earliest here is
 *  given: a frozen version, the review that holds the plan, a room the Studio
 *  planner does not furnish, and last that saving is not open. */
export const PLAN_VIEW_REASONS = [
  "snapshot", "sent", "in-review", "approved", "archived", "room-not-furnished", "saving-not-open",
] as const;
export const PlanViewReasonSchema = z.enum(PLAN_VIEW_REASONS);
export type PlanViewReason = z.infer<typeof PlanViewReasonSchema>;

/** The parts of a plan some readers are not shown. */
export const PLAN_WITHHELD_SECTIONS = ["notes", "brief"] as const;
export const PlanWithheldSectionSchema = z.enum(PLAN_WITHHELD_SECTIONS);
export type PlanWithheldSection = z.infer<typeof PlanWithheldSectionSchema>;

/** The largest request each reader may send: the API's general limit, and the
 *  smaller one for whoever opens a plan by holding its id or code. */
export const PLAN_BODY_LIMIT_BYTES = { general: 2_000_000, byLink: 1_048_576 } as const;

const VersionSchema = z.number().int().min(1);

/** Every part of the answer but its document. */
const ENVELOPE_FIELDS = {
  envelope: z.literal(PLAN_ENVELOPE_SCHEMA),
  plan: z.strictObject({
    id: PlanIdSchema,
    code: ShortCodeSchema.nullable(),
    name: z.string(),
    class: PlanClassSchema,
    /** 1 for a plan whose record is its rows, 2 for one whose record is its document. */
    format: z.union([z.literal(1), z.literal(2)]),
    revision: VersionSchema,
    /** How often words were taken out of the platform's copies of this plan.
     *  0 until that is counted, and the count begins at 1. */
    removals: z.number().int().nonnegative(),
    guestCount: z.number().int(),
    savedAt: z.iso.datetime(),
    /** How many hours after its last save the platform removes it: a plan that is nobody's, and that nothing keeps
     *  (an enquiry, the venue's work, a link that still shows it). Null for every plan that stays. */
    removedAfterHours: z.number().int().positive().nullable(),
  }),
  venue: z.strictObject({ id: z.string(), slug: z.string(), name: z.string() }),
  space: z.strictObject({
    id: z.string(),
    slug: z.string(),
    name: z.string(),
    widthM: z.number(),
    lengthM: z.number(),
    heightM: z.number(),
    floorPlanOutline: FloorPlanOutlineSchema,
  }),
  access: z.strictObject({
    as: PlanReaderSchema,
    /** "edit" exactly when a save from this caller would be accepted now. */
    mode: z.enum(["edit", "view"]),
    viewReason: PlanViewReasonSchema.nullable(),
    /** The parts this class of reader is not shown, whether or not the plan has them. */
    withheld: z.array(PlanWithheldSectionSchema),
    can: z.strictObject({
      /** Whether this browser may take the plan into an account: it made it, it is nobody's, and the venue has not
       *  taken it into its work. Said with nobody signed in too; who takes it is known once they have. */
      claim: z.boolean(),
      send: z.enum(["enquiry", "review"]).nullable(),
      withdraw: z.boolean(),
      /** Whether they may give out links that only show this plan. */
      share: z.boolean(),
      /** Whether a review leaves this reader free to change the plan: the venue's own admin, and the platform's. It holds
       *  everybody else, the venue's managers and staff too. Said in every state, so that it is known before a send. */
      changeUnderReview: z.boolean(),
    }),
  }),
  review: z.strictObject({
    status: ConfigurationReviewStatusSchema,
    /** The venue's note with a review: what it asked to change, or why it said no. Null in any other state, and for a
     *  reader who is not shown it. */
    note: z.string().nullable(),
    /** When the venue gave the answer that stands: asked for a change, or said no. It tells one round's answer from
     *  the next, which the status and the note may not. Null in any other state, when nobody recorded the answer, and
     *  for a reader who is not told. */
    answeredAt: z.iso.datetime().nullable(),
    /** When the plan last went to the venue, while its review holds it. Null once it is its planner's to change
     *  again, when no time was kept, and for a reader who is not told. */
    sentAt: z.iso.datetime().nullable(),
    /** Whether the plan was saved again after it was sent. Null when its review does not hold it, when nobody
     *  recorded which version went, and for a reader who is not told. */
    savedSinceSent: z.boolean().nullable(),
    sentVersion: VersionSchema.nullable(),
    approvedVersion: VersionSchema.nullable(),
  }),
  /** The last version that went to the venue with an enquiry, and whether the plan was saved again since. An enquiry
   *  holds the plan up in nothing, so this stands beside its review and not in it. Null when none went, and for a
   *  reader who is not told. `keyDigest` (digestOfEnquiryKey): by it the page that sent it knows its own. */
  enquiry: z.strictObject({ sentAt: z.iso.datetime(), version: VersionSchema, savedSince: z.boolean(), keyDigest: z.string().regex(/^[0-9a-f]{64}$/u) }).nullable(),
  basis: z.enum(["live", "snapshot"]),
  limits: z.strictObject({
    pieces: z.number().int().positive(),
    bodyBytes: z.number().int().positive(),
    /** The document schemas this server reads, the newest last. */
    schemas: z.array(z.string()),
  }),
  /** Of `document` as this reader was given it (planDocumentDigest). */
  digest: z.string().regex(/^[0-9a-f]{64}$/u),
  /** Every stored value of a piece that `document` does not carry as it is stored, in the order of its pieces: by
   *  the piece's id, the field and why, never by the value. Empty for a plan read as it is stored. */
  decisions: z.array(PlanDecisionSchema),
  /** Always null. A page from before guests were kept with a plan holds this field to null and refuses the whole answer
   *  for anything else, so what is kept has a field of its own, which such a page leaves out. */
  guests: z.null(),
  /** Guests' names and needs, kept with the plan (plan-guests.ts). Null where none are kept yet (the switch is closed),
   *  for a plan that is nobody's, and for a reader who is told nothing of guests. */
  guestCards: PlanGuestsLoadSchema.nullable(),
  serverNow: z.iso.datetime(),
} as const;

/** The answer as this version of the platform sends it, its document included. */
export const PlanEnvelopeV1Schema = z.strictObject({ ...ENVELOPE_FIELDS, document: PlanDocumentV1Schema });
export type PlanEnvelopeV1 = z.infer<typeof PlanEnvelopeV1Schema>;
export type PlanEnvelopeHead = Omit<PlanEnvelopeV1, "document">;

/** A document's name, which a client reads whatever the shape of the rest. */
const DocumentNameSchema = z.looseObject({ schema: z.string() });

/** The answer as it is sent: the envelope whole and strict, and of the document only its name, so that
 *  a document this version cannot read does not make the rest of the answer unreadable. It checks nothing of the
 *  document but its name: an answer is read with readPlanLoadResponse, which reads the document too. */
export const PlanLoadResponseSchema = z.strictObject({
  data: z.strictObject({ ...ENVELOPE_FIELDS, document: DocumentNameSchema }),
});
export type PlanLoadResponse = z.infer<typeof PlanLoadResponseSchema>;

const { access: ACCESS, plan: PLAN } = ENVELOPE_FIELDS;
/** As PlanLoadResponseSchema, but the document is passed on as it was sent, for the reader to read once. And a field that
 *  came after pages first read this answer may be missing, for some minutes after a release: the API is then the older. */
const SentEnvelopeSchema = z.strictObject({ data: z.strictObject({
  ...ENVELOPE_FIELDS,
  plan: PLAN.extend({ removedAfterHours: PLAN.shape.removedAfterHours.default(null) }),
  access: ACCESS.extend({ can: ACCESS.shape.can.extend({ share: z.boolean().default(false) }) }),
  enquiry: ENVELOPE_FIELDS.enquiry.default(null),
  // An API from before guests were kept says nothing of them, which is as if it kept none.
  guestCards: z.unknown().default(null),
  document: z.unknown(),
}) });

/** What a client has of an answer. `guestsUnreadable` is there only when the plan has guests in a shape this version
 *  cannot read, a need that a later release added for instance: the plan opens all the same, its guests are not shown
 *  (`guestCards` is null), the page says it needs reloading for them, and it saves none. */
export type PlanLoadRead = { readonly guestsUnreadable?: true } & (
  | { readonly kind: "whole"; readonly envelope: PlanEnvelopeV1 }
  /** The document is of a shape this version cannot read: a later name, or a part it does not hold yet. The plan is
   *  opened to look at, the planner says it needs reloading, and it is never saved. */
  | { readonly kind: "document-unreadable"; readonly envelope: PlanEnvelopeHead; readonly schema: string });

/**
 * Reads the answer to a load: the envelope, which is refused whole (a ZodError) when it is not one this version
 * reads or its document has no name, and then its guests and its document, each on its own. A field that a later release
 * has added to the envelope is left out. One in the document is not: a plan is never saved from a page that has not read all of it.
 */
export function readPlanLoadResponse(answer: unknown): PlanLoadRead {
  const whole = readAnswer(SentEnvelopeSchema, answer);
  if (!whole.success) throw whole.error;
  const { document: sent, guestCards: sentGuests, ...head } = whole.data.data;
  const { schema } = DocumentNameSchema.parse(sent);
  const guests = readAnswer(ENVELOPE_FIELDS.guestCards, sentGuests);
  const envelope = { ...head, guestCards: guests.success ? guests.data : null };
  const told = guests.success ? {} : { guestsUnreadable: true as const };
  // The document as it was sent, the one value both steps read, and not a copy of it: a copy leaves out a key it
  // cannot copy ("__proto__"), so that a document holding one would be taken as whole.
  const read = PlanDocumentV1Schema.safeParse(sent);
  return read.success
    ? { kind: "whole", envelope: { ...envelope, document: read.data }, ...told }
    : { kind: "document-unreadable", envelope, schema, ...told };
}

/** The document schemas this version of the platform reads. */
export const READABLE_PLAN_DOCUMENTS: readonly string[] = [PLAN_DOCUMENT_SCHEMA];

/**
 * The refusals of a load that speak for the plan or the sign-in. A client
 * reads the code, never the status alone: a 404 with any other code comes from
 * an API that does not have the route, and never means that a plan is gone. To
 * a request with no token, PLAN_NOT_FOUND says only that the plan may be gone
 * or may be saved to an account.
 *
 * Four of them refuse the sign-in itself and say nothing of the plan: a token
 * that does not stand, and the three refusals of a person whose token does.
 * The same request with no token may still open the plan.
 */
export const PLAN_LOAD_REFUSAL_CODES = [
  "SIGN_IN_ENDED", "EMAIL_REQUIRED", "EMAIL_UNVERIFIED", "INVITATION_REQUIRED",
  "PLAN_NOT_YOURS", "PLAN_NOT_FOUND",
] as const;
export const PlanLoadRefusalCodeSchema = z.enum(PLAN_LOAD_REFUSAL_CODES);
export type PlanLoadRefusalCode = z.infer<typeof PlanLoadRefusalCodeSchema>;
