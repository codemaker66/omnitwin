import { z } from "zod";
import { ConfigurationReviewStatusSchema } from "./configuration-review.js";
import { PLAN_DOCUMENT_SCHEMA, PlanDocumentV1Schema, PlanIdSchema } from "./plan-document.js";
import { FloorPlanOutlineSchema } from "./space.js";
import { ShortCodeSchema } from "./url-identifiers.js";

// ---------------------------------------------------------------------------
// The answer to "open this plan" (T-925)
//
// GET /plans/:ref answers one request with everything a planner needs to open
// a plan: the plan, its room, what this reader may do, its review, and its
// document. One route serves every kind of plan and every kind of reader, so a
// client never chooses between a public and a signed-in read.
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

export const PlanEnvelopeV1Schema = z.strictObject({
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
      claim: z.boolean(),
      send: z.enum(["enquiry", "review"]).nullable(),
      withdraw: z.boolean(),
    }),
  }),
  review: z.strictObject({
    status: ConfigurationReviewStatusSchema,
    /** The venue's note with a review. Null for a reader who is not shown it. */
    note: z.string().nullable(),
    sentVersion: VersionSchema.nullable(),
    approvedVersion: VersionSchema.nullable(),
  }),
  basis: z.enum(["live", "snapshot"]),
  limits: z.strictObject({
    pieces: z.number().int().positive(),
    bodyBytes: z.number().int().positive(),
    /** The document schemas this server reads, the newest last. */
    schemas: z.array(z.string()),
  }),
  document: PlanDocumentV1Schema,
  /** Of `document` as this reader was given it (planDocumentDigest). */
  digest: z.string().regex(/^[0-9a-f]{64}$/u),
  /** Guests' names and needs, once they are kept with a plan. */
  guests: z.null(),
  serverNow: z.iso.datetime(),
});
export type PlanEnvelopeV1 = z.infer<typeof PlanEnvelopeV1Schema>;

export const PlanLoadResponseSchema = z.strictObject({ data: PlanEnvelopeV1Schema });
export type PlanLoadResponse = z.infer<typeof PlanLoadResponseSchema>;

/** The document schemas this version of the platform reads. */
export const READABLE_PLAN_DOCUMENTS: readonly string[] = [PLAN_DOCUMENT_SCHEMA];

/**
 * The refusals of a load that speak for the plan or the sign-in. A client
 * reads the code, never the status alone: a 404 with any other code comes from
 * an API that does not have the route, and never means that a plan is gone. To
 * a request with no token, PLAN_NOT_FOUND says only that the plan may be gone
 * or may be saved to an account.
 */
export const PLAN_LOAD_REFUSAL_CODES = ["SIGN_IN_ENDED", "PLAN_NOT_YOURS", "PLAN_NOT_FOUND"] as const;
export const PlanLoadRefusalCodeSchema = z.enum(PLAN_LOAD_REFUSAL_CODES);
export type PlanLoadRefusalCode = z.infer<typeof PlanLoadRefusalCodeSchema>;
