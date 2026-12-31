import { z } from "zod";
import { ConfigurationReviewStatusSchema, type ConfigurationReviewStatus } from "./configuration-review.js";

// ---------------------------------------------------------------------------
// Sending a plan document to its venue (T-1052): the request, its answer and
// its refusals. The contract is docs/engineering/studio-bridge.md, section 6.
//
// A send names the version the person had on screen, by its revision and its
// digest, and the server freezes that version or sends nothing. It carries a
// key made once for one press: the same key again is given the first answer,
// so an answer that was lost on the way can be asked for again, and one press
// is one version and one message to the venue however often it arrives.
//
// The request and the answer are strict at every level: a key nobody named is
// refused, never dropped. So a sender who means something this version does
// not know is told, and is not left thinking that it went.
// ---------------------------------------------------------------------------

/** The header that carries a send's key: a UUID the sender makes once and keeps until it is answered. */
export const PLAN_SEND_KEY_HEADER = "idempotency-key";

const RevisionSchema = z.number().int().min(1);
const DigestSchema = z.string().regex(/^[0-9a-f]{64}$/u, "Not a digest");
const MomentSchema = z.iso.datetime();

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
export const PlanSendRequestSchema: z.ZodType<PlanSendRequest> = z.strictObject({
  revision: RevisionSchema,
  digest: DigestSchema,
  removals: z.number().int().nonnegative(),
  // As a plan's name is taken everywhere else, and held to what the database can keep: a null character it refuses
  // would be a failure of the server, which the sender takes for a lost answer and asks again without end.
  name: z.string().trim().min(1).max(200).refine((name) => !name.includes("\u0000"), "The name holds a character that cannot be stored").optional(),
});

export interface PlanSendAnswer { readonly data: {
  /** The version that went. `created` is false when nothing had changed since the version before, which was sent again. */
  readonly snapshot: {
    readonly version: number; readonly revision: number; readonly contentDigest: string;
    readonly frozenAt: string; readonly created: boolean };
  readonly sentAt: string;
  /** The plan's name now. */
  readonly name: string;
  /** As the plan stands now: a replay may find it approved, or taken back. */
  readonly reviewStatus: ConfigurationReviewStatus;
  /** Whether this key had been answered before. */
  readonly replayed: boolean } }
export const PlanSendAnswerSchema: z.ZodType<PlanSendAnswer> = z.strictObject({ data: z.strictObject({
  snapshot: z.strictObject({ version: RevisionSchema, revision: RevisionSchema, contentDigest: DigestSchema, frozenAt: MomentSchema, created: z.boolean() }),
  sentAt: MomentSchema, name: z.string(), reviewStatus: ConfigurationReviewStatusSchema, replayed: z.boolean(),
}) });

/** What a send may be refused with. A sender reads the code, never the status alone. */
export const PLAN_SEND_REFUSAL_CODES = [
  "VALIDATION_ERROR", "UNAUTHORIZED", "FORBIDDEN", "NOT_FOUND", "PLAN_FORMAT_NEWER", "SENDING_NOT_OPEN",
  "IDEMPOTENCY_KEY_REUSED", "INVALID_TRANSITION", "PLAN_MOVED", "WORDS_REMOVED", "RETRY", "RATE_LIMITED",
] as const;
export type PlanSendRefusalCode = (typeof PLAN_SEND_REFUSAL_CODES)[number];

/** With PLAN_MOVED. The two are the same when only the digest differed. WORDS_REMOVED carries a save's details (WordsRemovedDetailsSchema). */
export interface PlanMovedDetails { readonly expectedRevision: number; readonly currentRevision: number }
export const PlanMovedDetailsSchema: z.ZodType<PlanMovedDetails> = z.strictObject({ expectedRevision: RevisionSchema, currentRevision: RevisionSchema });

/** With INVALID_TRANSITION: when the plan went to the venue, while its review holds it. Null when it does not, or when no time was kept. */
export interface PlanWithVenueDetails { readonly sentAt: string | null }
export const PlanWithVenueDetailsSchema: z.ZodType<PlanWithVenueDetails> = z.strictObject({ sentAt: MomentSchema.nullable() });
