import { z } from "zod";
import type { ConfigurationReviewStatus } from "./configuration-review.js";
import type { PlanDocumentV1, PlanPiece, PlanStackMember } from "./plan-document.js";
import type { PlanViewReason, PlanWithheldSection } from "./plan-envelope.js";

// ---------------------------------------------------------------------------
// Saving a plan document (T-926): the save request, its answers and refusals.
//
// Skeleton. Every schema and function here throws "not built" until its own
// commit builds it; the constants hold their final values.
// ---------------------------------------------------------------------------

function notBuilt(name: string, ..._given: readonly unknown[]): never {
  throw new Error(`${name}: not built`);
}

function notBuiltSchema<T>(name: string): z.ZodType<T> {
  return z.custom<T>(() => notBuilt(name));
}

/**
 * The travelling document as a device sends it: a held mark (`noteHeld`) is on
 * no piece and no stack member. Declared here as a type only until the plan
 * document module exports its own sent-document schema; it then moves there.
 */
type PlanSentStackMember = Omit<PlanStackMember, "noteHeld">;
type PlanSentPiece = Omit<PlanPiece, "noteHeld" | "stacked"> & { stacked?: PlanSentStackMember[] | undefined };
export type PlanSentDocumentV1 = Omit<PlanDocumentV1, "room"> & {
  room: Omit<PlanDocumentV1["room"], "pieces"> & { pieces: PlanSentPiece[] };
};

export const PLAN_SAVE_LIMITS: {
  readonly previousSaveIds: 20;
  /** The deepest a valid save nests, as jsonDepth counts (action-log-batch.ts:167): 8. A test builds the deepest valid body and holds the constant to it. */
  readonly depth: 8;
} = { previousSaveIds: 20, depth: 8 };

/** Keys a device must keep to itself. One of these in a save is 422 FIELD_HELD; any other unknown key is 422 PLAN_DOCUMENT_INVALID. */
export const PLAN_FIELD_HELD_KEYS: readonly ["noteHeld", "carried", "guestName", "guestNeeds", "guestAllergens", "cards", "guests"] =
  ["noteHeld", "carried", "guestName", "guestNeeds", "guestAllergens", "cards", "guests"];

/** Strict at every level. */
export const PlanSaveRequestSchema: z.ZodType<PlanSaveRequest> = notBuiltSchema<PlanSaveRequest>("PlanSaveRequestSchema");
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
  readonly access: { readonly mode: "edit" | "view"; readonly viewReason: PlanViewReason | null; readonly withheld: readonly PlanWithheldSection[] };
  readonly savedAt: string; readonly guests: null;
  /** Proposed for the contract's section 3.10. */
  readonly serverNow: string } }
export interface PlanNewRequest { readonly id: string; readonly venueSlug: string; readonly spaceSlug: string }
export interface PlanNewAnswer { readonly data: {
  readonly id: string; readonly code: string | null; readonly revision: 1;
  readonly removals: number; readonly digest: string; readonly savedAt: string } }
export interface PlanNewOpenAnswer { readonly data: { readonly open: boolean } }
export const PlanSaveAnswerSchema: z.ZodType<PlanSaveAnswer> = notBuiltSchema<PlanSaveAnswer>("PlanSaveAnswerSchema");
export const PlanStateAnswerSchema: z.ZodType<PlanStateAnswer> = notBuiltSchema<PlanStateAnswer>("PlanStateAnswerSchema");
export const PlanNewRequestSchema: z.ZodType<PlanNewRequest> = notBuiltSchema<PlanNewRequest>("PlanNewRequestSchema");
export const PlanNewAnswerSchema: z.ZodType<PlanNewAnswer> = notBuiltSchema<PlanNewAnswer>("PlanNewAnswerSchema");
export const PlanNewOpenAnswerSchema: z.ZodType<PlanNewOpenAnswer> = notBuiltSchema<PlanNewOpenAnswer>("PlanNewOpenAnswerSchema");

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
  readonly changedBy: { readonly userId: string | null; readonly name: string | null } | null;
  readonly previousSaveLanded: PreviousSaveLanded }
export interface WordsRemovedDetails { readonly removals: number; readonly notesRemovedAt: number }
export interface IdentityTakenDetails { readonly identities: readonly string[] }
/** At most 50 issues; never a value. */
export interface DocumentInvalidDetails { readonly issues: readonly { readonly path: readonly (string | number)[]; readonly rule: string }[] }
export interface RateLimitedDetails { readonly retryAfterSeconds: number }
export const RevisionConflictDetailsSchema: z.ZodType<RevisionConflictDetails> =
  notBuiltSchema<RevisionConflictDetails>("RevisionConflictDetailsSchema");
export const WordsRemovedDetailsSchema: z.ZodType<WordsRemovedDetails> =
  notBuiltSchema<WordsRemovedDetails>("WordsRemovedDetailsSchema");
/** The issues of a refused save as the answer names them: path and rule, never the value. */
export function planSaveIssues(error: z.ZodError): { readonly code: "PLAN_DOCUMENT_INVALID" | "FIELD_HELD"; readonly details: DocumentInvalidDetails } {
  return notBuilt("planSaveIssues", error);
}
