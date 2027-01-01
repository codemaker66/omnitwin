import { z } from "zod";
import { ConfigurationReviewStatusSchema, type ConfigurationReviewStatus } from "./configuration-review.js";
import { PLAN_DOCUMENT_LIMITS, PlanDocumentV1Schema, PlanIdSchema, PlanPieceSchema, PlanStackMemberSchema } from "./plan-document.js";
import {
  PLAN_WITHHELD_SECTIONS,
  PlanViewReasonSchema,
  PlanWithheldSectionSchema,
  type PlanViewReason,
  type PlanWithheldSection,
} from "./plan-envelope.js";
import { PlanGuestsMarkSchema, type PlanGuestsMark } from "./plan-guests.js";
import { planSaveIdKind } from "./plan-save-id.js";
import { SpaceSlugSchema } from "./space.js";
import { ShortCodeSchema } from "./url-identifiers.js";
import { VenueSlugSchema } from "./venue.js";

// ---------------------------------------------------------------------------
// Saving a plan document (T-926): the save request, its answers and refusals.
//
// Every schema here is strict at every level: a key nobody named is refused,
// never dropped. What a request's schema refuses is answered with where and by
// which rule (planSaveIssues), and never with the value that stood there.
// ---------------------------------------------------------------------------

/** A stack member and a piece as a device sends them: the travelling ones, field for field, without the mark of a held note. The mark is the server's word to a device and never a device's to the server. */
const SentStackMemberSchema = PlanStackMemberSchema.omit({ noteHeld: true });
const SentPieceSchema = PlanPieceSchema.omit({ noteHeld: true }).extend({
  stacked: z.array(SentStackMemberSchema).min(1).max(PLAN_DOCUMENT_LIMITS.stackMembers).optional(),
});

/**
 * The travelling document as a device sends it: a held mark (`noteHeld`) is on
 * no piece and no stack member, and everything else is the travelling document's
 * own, its cross checks included. It is declared here until the plan document
 * module exports it; it then moves there.
 */
export const PlanSentDocumentV1Schema = z.strictObject({
  ...PlanDocumentV1Schema.shape,
  room: z.strictObject({ pieces: z.array(SentPieceSchema), tableSets: PlanDocumentV1Schema.shape.room.shape.tableSets }),
}).superRefine((document, context) => {
  // Each id once, and a stack of one kind of piece: the travelling document's own checks, asked of it and not written
  // again here. They are made of a document whose every field is in order, so no fault is told twice.
  if (context.issues.length > 0) return;
  const whole = PlanDocumentV1Schema.safeParse(document);
  if (whole.success) return;
  for (const issue of whole.error.issues) context.addIssue({ code: "custom", path: [...issue.path], message: issue.message });
});
export type PlanSentDocumentV1 = z.infer<typeof PlanSentDocumentV1Schema>;

export const PLAN_SAVE_LIMITS: {
  readonly previousSaveIds: 20;
  /** The deepest a valid save nests, as jsonDepth counts (action-log-batch.ts): 8. A test builds the deepest valid body, reads the depth off the schema, and holds the constant to both. */
  readonly depth: 8;
} = { previousSaveIds: 20, depth: 8 };

/** Keys a device must keep to itself. One of these in a save is 422 FIELD_HELD; any other unknown key is 422 PLAN_DOCUMENT_INVALID. */
export const PLAN_FIELD_HELD_KEYS: readonly ["noteHeld", "carried", "guestName", "guestNeeds", "guestAllergens", "guestParty", "cards", "waiting", "guests", "guestCards"] =
  ["noteHeld", "carried", "guestName", "guestNeeds", "guestAllergens", "guestParty", "cards", "waiting", "guests", "guestCards"];

const RevisionSchema = z.number().int().min(1);
const CountSchema = z.number().int().nonnegative();
const DigestSchema = z.string().regex(/^[0-9a-f]{64}$/u, "Not a digest");
const MomentSchema = z.iso.datetime();
/** A save's id: worked out or random, in small letters. */
const SaveIdSchema = z.string().refine((id) => planSaveIdKind(id) !== null, "Not a save id");

/** Strict at every level. */
export const PlanSaveRequestSchema: z.ZodType<PlanSaveRequest> = z.strictObject({
  expectedRevision: RevisionSchema,
  baseDigest: DigestSchema,
  previousSaveIds: z.array(SaveIdSchema).max(PLAN_SAVE_LIMITS.previousSaveIds),
  withheld: z.array(PlanWithheldSectionSchema).max(PLAN_WITHHELD_SECTIONS.length),
  removals: CountSchema,
  digest: DigestSchema,
  document: PlanSentDocumentV1Schema,
  client: z.strictObject({ bridge: z.string().min(1).max(40), studio: z.string().min(1).max(80) }),
});
export interface PlanSaveRequest {
  /** An integer, 1 or more. */
  readonly expectedRevision: number;
  /** 64 hex characters. */
  readonly baseDigest: string;
  /** Up to 20 save ids. */
  readonly previousSaveIds: readonly string[];
  readonly withheld: readonly PlanWithheldSection[];
  /** An integer, 0 or more. */
  readonly removals: number;
  /** planDocumentDigest(document). */
  readonly digest: string;
  readonly document: PlanSentDocumentV1;
  /** 1 to 40 and 1 to 80 characters; logged, not stored. */
  readonly client: { readonly bridge: string; readonly studio: string };
}
export interface PlanSaveAnswer { readonly data: {
  readonly revision: number; readonly currentRevision: number;
  readonly digest: string; readonly savedAt: string; readonly replayed: boolean } }
export interface PlanStateAnswer { readonly data: {
  readonly revision: number; readonly removals: number; readonly notesRemovedAt: number;
  readonly reviewStatus: ConfigurationReviewStatus;
  /** All three as in the load's `review` (plan-envelope.ts). */
  readonly answeredAt: string | null; readonly sentAt: string | null; readonly savedSinceSent: boolean | null;
  readonly access: { readonly mode: "edit" | "view"; readonly viewReason: PlanViewReason | null; readonly withheld: readonly PlanWithheldSection[] };
  readonly savedAt: string;
  /** As in the load's `plan`; an API that does not know of it says nothing, which is read as null. */
  readonly removedAfterHours: number | null;
  /** As the load's `access.can.claim`; null where the API does not say. */
  readonly canClaim: boolean | null;
  /** As in the load: always null, for a page from before guests were kept with a plan. */
  readonly guests: null;
  /** What the plan's guests are known by, for whoever may see their names: a colleague's card is noticed by it. Null for
   *  everybody else, where none are kept, and from an API that does not know of them. */
  readonly guestCards: PlanGuestsMark | null;
  /** Proposed for the contract's section 3.10. */
  readonly serverNow: string } }
/** `eventId`: the event in the venue's diary that the plan is made for. Only whoever may link a layout to that event may name it: the plan goes by its name and is linked to it. */
export interface PlanNewRequest { readonly id: string; readonly venueSlug: string; readonly spaceSlug: string; readonly eventId?: string | undefined }
export interface PlanNewAnswer { readonly data: {
  readonly id: string; readonly code: string | null; readonly revision: 1;
  readonly removals: number; readonly digest: string; readonly savedAt: string } }
export interface PlanNewOpenAnswer { readonly data: { readonly open: boolean } }
export const PlanSaveAnswerSchema: z.ZodType<PlanSaveAnswer> = z.strictObject({ data: z.strictObject({
  revision: RevisionSchema, currentRevision: RevisionSchema, digest: DigestSchema, savedAt: MomentSchema, replayed: z.boolean(),
}) });
export const PlanStateAnswerSchema: z.ZodType<PlanStateAnswer> = z.strictObject({ data: z.strictObject({
  revision: RevisionSchema, removals: CountSchema, notesRemovedAt: CountSchema,
  reviewStatus: ConfigurationReviewStatusSchema, answeredAt: MomentSchema.nullable(), sentAt: MomentSchema.nullable(), savedSinceSent: z.boolean().nullable(),
  access: z.strictObject({ mode: z.enum(["edit", "view"]), viewReason: PlanViewReasonSchema.nullable(), withheld: z.array(PlanWithheldSectionSchema) }),
  savedAt: MomentSchema, removedAfterHours: z.number().int().positive().nullable().default(null), canClaim: z.boolean().nullable().default(null),
  guests: z.null(), guestCards: PlanGuestsMarkSchema.nullable().default(null), serverNow: MomentSchema,
}) });
export const PlanNewRequestSchema: z.ZodType<PlanNewRequest> = z.strictObject({
  id: PlanIdSchema, venueSlug: VenueSlugSchema, spaceSlug: SpaceSlugSchema, eventId: PlanIdSchema.optional(),
});
export const PlanNewAnswerSchema: z.ZodType<PlanNewAnswer> = z.strictObject({ data: z.strictObject({
  id: PlanIdSchema, code: ShortCodeSchema.nullable(), revision: z.literal(1), removals: CountSchema, digest: DigestSchema, savedAt: MomentSchema,
}) });
export const PlanNewOpenAnswerSchema: z.ZodType<PlanNewOpenAnswer> = z.strictObject({ data: z.strictObject({ open: z.boolean() }) });

/** The refusals these routes add. The three of a person whose token stands and who has no account here (PLAN_LOAD_REFUSAL_CODES) are answered here too, as by the load. */
export const PLAN_REFUSAL_CODES: readonly [
  "VALIDATION_ERROR", "DIGEST_MISMATCH", "PLAN_DOCUMENT_INVALID", "FIELD_HELD",
  "SIGN_IN_ENDED", "PLAN_NOT_YOURS", "PLAN_NOT_FOUND",
  "SAVING_NOT_OPEN", "ROOM_NOT_FURNISHED", "CONFIG_LOCKED", "REVISION_CONFLICT", "WORDS_REMOVED",
  "NOTE_HELD", "HELD_PIECE_OMITTED", "PIECE_IDENTITY_TAKEN", "RETRY",
  "ASSET_NOT_FOUND", "PLACEMENT_OUT_OF_BOUNDS", "PLAN_ID_TAKEN", "RATE_LIMITED"] = [
  "VALIDATION_ERROR", "DIGEST_MISMATCH", "PLAN_DOCUMENT_INVALID", "FIELD_HELD",
  "SIGN_IN_ENDED", "PLAN_NOT_YOURS", "PLAN_NOT_FOUND",
  "SAVING_NOT_OPEN", "ROOM_NOT_FURNISHED", "CONFIG_LOCKED", "REVISION_CONFLICT", "WORDS_REMOVED",
  "NOTE_HELD", "HELD_PIECE_OMITTED", "PIECE_IDENTITY_TAKEN", "RETRY",
  "ASSET_NOT_FOUND", "PLACEMENT_OUT_OF_BOUNDS", "PLAN_ID_TAKEN", "RATE_LIMITED"];
export type PlanRefusalCode = (typeof PLAN_REFUSAL_CODES)[number];
/**
 * What a request that names an event may be refused with beside those: there is no such event at this venue for this person, they do not
 * plan its events, or the event has a layout in this room by now, which is opened in the place of another.
 */
export const PLAN_FOR_EVENT_REFUSAL_CODES: readonly ["EVENT_NOT_FOUND", "EVENT_NOT_YOURS", "EVENT_HAS_LAYOUT"] = [
  "EVENT_NOT_FOUND", "EVENT_NOT_YOURS", "EVENT_HAS_LAYOUT"];
export type PlanForEventRefusalCode = (typeof PLAN_FOR_EVENT_REFUSAL_CODES)[number];
/** The older routes' refusal only. */
export const PLAN_FORMAT_NEWER = "PLAN_FORMAT_NEWER" as const;
export interface PlanRefusalBody { readonly error: string; readonly code: string; readonly details?: unknown }

export type PreviousSaveLanded =
  | { readonly state: "none" }
  | { readonly state: "landed"; readonly saveId: string; readonly revision: number }
  | { readonly state: "cannot-say" };
export interface RevisionConflictDetails {
  readonly expectedRevision: number; readonly currentRevision: number;
  readonly changedAt: string | null;
  /** `you`: whoever is told made it themselves, on another device or in another window. */
  readonly changedBy: { readonly userId: string | null; readonly name: string | null; readonly you?: boolean | undefined } | null;
  readonly previousSaveLanded: PreviousSaveLanded }
export interface WordsRemovedDetails { readonly removals: number; readonly notesRemovedAt: number }
export interface IdentityTakenDetails { readonly identities: readonly string[] }
/** At most 50 issues; never a value. */
export interface DocumentInvalidDetails { readonly issues: readonly { readonly path: readonly (string | number)[]; readonly rule: string }[] }
export interface RateLimitedDetails { readonly retryAfterSeconds: number }
export const RevisionConflictDetailsSchema: z.ZodType<RevisionConflictDetails> = z.strictObject({
  expectedRevision: RevisionSchema, currentRevision: RevisionSchema,
  changedAt: MomentSchema.nullable(),
  changedBy: z.strictObject({ userId: z.string().nullable(), name: z.string().nullable(), you: z.boolean().optional() }).nullable(),
  previousSaveLanded: z.discriminatedUnion("state", [
    z.strictObject({ state: z.literal("none") }),
    z.strictObject({ state: z.literal("landed"), saveId: SaveIdSchema, revision: RevisionSchema }),
    z.strictObject({ state: z.literal("cannot-say") }),
  ]),
});
export const WordsRemovedDetailsSchema: z.ZodType<WordsRemovedDetails> = z.strictObject({ removals: CountSchema, notesRemovedAt: CountSchema });
export const IdentityTakenDetailsSchema: z.ZodType<IdentityTakenDetails> = z.strictObject({ identities: z.array(PlanIdSchema).min(1) });

const ISSUES_TOLD = 50;
/** A key is told by its first characters: a key nobody named may be of any length. */
const KEY_TOLD = 80;
export const DocumentInvalidDetailsSchema: z.ZodType<DocumentInvalidDetails> = z.strictObject({
  issues: z.array(z.strictObject({
    path: z.array(z.union([z.string().max(KEY_TOLD), z.number().int().nonnegative()])),
    // One of a closed list of words, which planSaveIssues names: nothing that was sent can stand here.
    rule: z.string().regex(/^[a-z_]{1,40}$/u, "Not a rule"),
  })).min(1).max(ISSUES_TOLD),
});
/** Whole seconds, one or more. */
export const RateLimitedDetailsSchema: z.ZodType<RateLimitedDetails> = z.strictObject({ retryAfterSeconds: z.number().int().min(1) });

/**
 * The issues of a refused save as the answer names them: path and rule, never the value.
 *
 * A rule is one of a closed list and is never made from what was sent: `field_held` for a key a device keeps to
 * itself, `unknown_key` for any other key nobody named, and for every other fault the schema's own kind of issue
 * (`invalid_type`, `too_big`, `too_small`, `invalid_format`, `invalid_value`, `custom` and the like). With a held
 * key anywhere in the request the answer is FIELD_HELD, and the held keys are told first, so that they are among
 * the fifty that are told.
 */
export function planSaveIssues(error: z.ZodError): { readonly code: "PLAN_DOCUMENT_INVALID" | "FIELD_HELD"; readonly details: DocumentInvalidDetails } {
  type Told = DocumentInvalidDetails["issues"][number];
  const held: Told[] = [];
  const other: Told[] = [];
  for (const issue of error.issues) {
    const path = issue.path.map((step) => (typeof step === "number" ? step : String(step).slice(0, KEY_TOLD)));
    if (issue.code !== "unrecognized_keys") {
      other.push({ path, rule: issue.code });
      continue;
    }
    for (const key of issue.keys) {
      const kept = (PLAN_FIELD_HELD_KEYS as readonly string[]).includes(key);
      (kept ? held : other).push({ path: [...path, key.slice(0, KEY_TOLD)], rule: kept ? "field_held" : "unknown_key" });
    }
  }
  return { code: held.length > 0 ? "FIELD_HELD" : "PLAN_DOCUMENT_INVALID", details: { issues: [...held, ...other].slice(0, ISSUES_TOLD) } };
}
