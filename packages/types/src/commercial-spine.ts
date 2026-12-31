import { z } from "zod";
import { VenueIdSchema } from "./venue.js";
import { EnquiryIdSchema } from "./enquiry.js";
import { UserIdSchema } from "./user.js";
import { ProposalIdSchema, QuoteIdSchema, MinorUnitAmountSchema, findUnsupportedProposalClaim } from "./proposal.js";
import { isCalendarDate } from "./calendar-date.js";
import { OpportunityLostToSchema } from "./competitor-watch.js";
import { SUPPORTED_CURRENCIES } from "./pricing.js";

export const COMMERCIAL_SPINE_SCHEMA_VERSION = "venviewer.commercial-spine.v1";

export const ClientAccountIdSchema = z.uuid();
export const ContactIdSchema = z.uuid();
export const OpportunityIdSchema = z.uuid();
export const OpportunityStatusHistoryIdSchema = z.uuid();
export const ActivityIdSchema = z.uuid();
export const FollowUpTaskIdSchema = z.uuid();
export const ProposalShareTokenIdSchema = z.uuid();
export const ProposalCommentIdSchema = z.uuid();
export const PackageSelectionIdSchema = z.uuid();

export type ClientAccountId = z.infer<typeof ClientAccountIdSchema>;
export type ContactId = z.infer<typeof ContactIdSchema>;
export type OpportunityId = z.infer<typeof OpportunityIdSchema>;
export type OpportunityStatusHistoryId = z.infer<typeof OpportunityStatusHistoryIdSchema>;
export type ActivityId = z.infer<typeof ActivityIdSchema>;
export type FollowUpTaskId = z.infer<typeof FollowUpTaskIdSchema>;
export type ProposalShareTokenId = z.infer<typeof ProposalShareTokenIdSchema>;
export type ProposalCommentId = z.infer<typeof ProposalCommentIdSchema>;
export type PackageSelectionId = z.infer<typeof PackageSelectionIdSchema>;

export const OPPORTUNITY_STAGES = [
  "new",
  "qualified",
  "proposal_drafting",
  "proposal_sent",
  "negotiation",
  "won",
  "lost",
  "archived",
] as const;

export const OpportunityStageSchema = z.enum(OPPORTUNITY_STAGES);
export type OpportunityStage = z.infer<typeof OpportunityStageSchema>;

export const OPPORTUNITY_STAGE_TRANSITIONS: Readonly<Record<OpportunityStage, readonly OpportunityStage[]>> = {
  new: ["qualified", "lost", "archived"],
  qualified: ["proposal_drafting", "lost", "archived"],
  proposal_drafting: ["proposal_sent", "qualified", "lost", "archived"],
  proposal_sent: ["negotiation", "won", "lost", "archived"],
  negotiation: ["proposal_sent", "won", "lost", "archived"],
  won: ["archived"],
  lost: ["archived"],
  archived: [],
};

export function isValidOpportunityStageTransition(from: OpportunityStage, to: OpportunityStage): boolean {
  return OPPORTUNITY_STAGE_TRANSITIONS[from].includes(to);
}

export const ACTIVITY_TYPES = ["note", "call", "email", "meeting", "proposal", "system"] as const;
export const ActivityTypeSchema = z.enum(ACTIVITY_TYPES);
export type ActivityType = z.infer<typeof ActivityTypeSchema>;

export const FOLLOW_UP_TASK_STATUSES = ["open", "done", "cancelled"] as const;
export const FollowUpTaskStatusSchema = z.enum(FOLLOW_UP_TASK_STATUSES);
export type FollowUpTaskStatus = z.infer<typeof FollowUpTaskStatusSchema>;

export const PROPOSAL_COMMENT_KINDS = ["comment", "request_changes", "approval_note"] as const;
export const ProposalCommentKindSchema = z.enum(PROPOSAL_COMMENT_KINDS);
export type ProposalCommentKind = z.infer<typeof ProposalCommentKindSchema>;

/** Who wrote a proposal comment: the client, through their link, or the
 *  venue team. Recorded when it is written (migration 0084), never read from
 *  the link, which a deleted link would forget. */
export const PROPOSAL_COMMENT_AUTHOR_TYPES = ["client", "staff"] as const;
export const ProposalCommentAuthorTypeSchema = z.enum(PROPOSAL_COMMENT_AUTHOR_TYPES);
export type ProposalCommentAuthorType = z.infer<typeof ProposalCommentAuthorTypeSchema>;

export const PACKAGE_SELECTION_STATUSES = ["draft", "included", "removed", "superseded"] as const;
export const PackageSelectionStatusSchema = z.enum(PACKAGE_SELECTION_STATUSES);
export type PackageSelectionStatus = z.infer<typeof PackageSelectionStatusSchema>;

const SafeCommercialTextSchema = z.string().max(4000).superRefine((text, ctx) => {
  const claim = findUnsupportedProposalClaim(text);
  if (claim !== null) {
    ctx.addIssue({
      code: "custom",
      message: `Unsupported claim phrase "${claim}" is not allowed in commercial copy`,
    });
  }
});
const RequiredSafeCommercialTextSchema = SafeCommercialTextSchema.refine(
  (text) => text.trim().length > 0,
  "Text is required",
);

// A client's own words (a question, a request for changes, a note with an
// acceptance) reach the venue team as written, checked for length only. The
// claim guard keeps the venue from promising what the platform cannot back;
// a client asking "Is the Grand Hall guaranteed accessible?" promises nothing
// (Blake, 29 September 2026).
const ClientTextSchema = z.string().max(4000);
const RequiredClientTextSchema = ClientTextSchema.refine(
  (text) => text.trim().length > 0,
  "Text is required",
);

const IsoDateTimeSchema = z.iso.datetime();
/** A real calendar date: 30 February has the shape, but no database takes it. */
const DateStringSchema = z.string().refine(isCalendarDate, "Use a real date, written YYYY-MM-DD.");

export const ClientAccountSchema = z.object({
  id: ClientAccountIdSchema,
  venueId: VenueIdSchema,
  name: z.string().trim().min(1).max(200),
  accountType: z.string().trim().min(1).max(60),
  primaryContactId: ContactIdSchema.nullable(),
  sourceEnquiryId: EnquiryIdSchema.nullable(),
  createdBy: UserIdSchema.nullable(),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
  deletedAt: IsoDateTimeSchema.nullable(),
});
export type ClientAccount = z.infer<typeof ClientAccountSchema>;

export const ContactSchema = z.object({
  id: ContactIdSchema,
  venueId: VenueIdSchema,
  clientAccountId: ClientAccountIdSchema.nullable(),
  name: z.string().trim().min(1).max(200),
  email: z.string().trim().check(z.email()).max(255),
  phone: z.string().trim().max(50).nullable(),
  roleLabel: z.string().trim().max(120).nullable(),
  sourceEnquiryId: EnquiryIdSchema.nullable(),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
  deletedAt: IsoDateTimeSchema.nullable(),
});
export type Contact = z.infer<typeof ContactSchema>;

export const OpportunitySchema = z.object({
  id: OpportunityIdSchema,
  venueId: VenueIdSchema,
  clientAccountId: ClientAccountIdSchema.nullable(),
  primaryContactId: ContactIdSchema.nullable(),
  sourceEnquiryId: EnquiryIdSchema.nullable(),
  ownerUserId: UserIdSchema.nullable(),
  title: z.string().trim().min(1).max(200),
  stage: OpportunityStageSchema,
  eventType: z.string().trim().max(100).nullable(),
  preferredDate: DateStringSchema.nullable(),
  guestCount: z.number().int().nonnegative().nullable(),
  estimatedValueMinor: MinorUnitAmountSchema,
  currency: z.string().length(3),
  nextAction: z.string().trim().max(500),
  nextActionDueAt: IsoDateTimeSchema.nullable(),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
  closedAt: IsoDateTimeSchema.nullable(),
  deletedAt: IsoDateTimeSchema.nullable(),
});
export type Opportunity = z.infer<typeof OpportunitySchema>;

export const OpportunityStatusHistorySchema = z.object({
  id: OpportunityStatusHistoryIdSchema,
  opportunityId: OpportunityIdSchema,
  fromStage: OpportunityStageSchema,
  toStage: OpportunityStageSchema,
  changedBy: UserIdSchema.nullable(),
  note: SafeCommercialTextSchema.nullable(),
  createdAt: IsoDateTimeSchema,
});
export type OpportunityStatusHistory = z.infer<typeof OpportunityStatusHistorySchema>;

export const ActivitySchema = z.object({
  id: ActivityIdSchema,
  opportunityId: OpportunityIdSchema,
  type: ActivityTypeSchema,
  body: SafeCommercialTextSchema,
  createdBy: UserIdSchema.nullable(),
  createdAt: IsoDateTimeSchema,
});
export type Activity = z.infer<typeof ActivitySchema>;

export const FollowUpTaskSchema = z.object({
  id: FollowUpTaskIdSchema,
  opportunityId: OpportunityIdSchema,
  assignedTo: UserIdSchema.nullable(),
  title: z.string().trim().min(1).max(200),
  dueAt: IsoDateTimeSchema.nullable(),
  status: FollowUpTaskStatusSchema,
  completedAt: IsoDateTimeSchema.nullable(),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
});
export type FollowUpTask = z.infer<typeof FollowUpTaskSchema>;

export const ProposalShareTokenSchema = z.object({
  id: ProposalShareTokenIdSchema,
  proposalId: ProposalIdSchema,
  tokenHash: z.string().regex(/^[a-f0-9]{64}$/),
  tokenPrefix: z.string().min(6).max(16),
  createdBy: UserIdSchema.nullable(),
  createdAt: IsoDateTimeSchema,
  expiresAt: IsoDateTimeSchema.nullable(),
  revokedAt: IsoDateTimeSchema.nullable(),
  lastViewedAt: IsoDateTimeSchema.nullable(),
  // Migration 0100: the link's first visit and how many visits it has had
  // (PROPOSAL_VIEW_VISIT_GAP_MINUTES apart). Both null for a link opened
  // before counting began, whose first visit is not known. Optional so a
  // reader newer than the API still parses an older API's tokens.
  firstViewedAt: IsoDateTimeSchema.nullable().optional(),
  viewCount: z.number().int().nonnegative().nullable().optional(),
});
export type ProposalShareToken = z.infer<typeof ProposalShareTokenSchema>;

export const ProposalCommentSchema = z.object({
  id: ProposalCommentIdSchema,
  proposalId: ProposalIdSchema,
  shareTokenId: ProposalShareTokenIdSchema.nullable(),
  kind: ProposalCommentKindSchema,
  authorName: z.string().trim().max(200).nullable(),
  authorEmail: z.string().trim().check(z.email()).max(255).nullable(),
  // The client's words as written, or the venue's, guarded when written
  // (VenueReplyBodySchema).
  body: ClientTextSchema,
  isClientVisible: z.boolean(),
  authorType: ProposalCommentAuthorTypeSchema,
  createdAt: IsoDateTimeSchema,
}).refine((comment) => comment.authorType === "client" || comment.shareTokenId === null, {
  // A client's comment may lose its link; the venue's never had one.
  message: "A venue reply carries no share link",
  path: ["shareTokenId"],
});
export type ProposalComment = z.infer<typeof ProposalCommentSchema>;

export const PackageSelectionSchema = z.object({
  id: PackageSelectionIdSchema,
  opportunityId: OpportunityIdSchema.nullable(),
  proposalId: ProposalIdSchema.nullable(),
  quoteId: QuoteIdSchema.nullable(),
  packageKey: z.string().trim().min(1).max(120),
  label: z.string().trim().min(1).max(200),
  quantity: z.number().int().min(1).max(10000),
  unitAmountMinor: MinorUnitAmountSchema,
  totalMinor: MinorUnitAmountSchema,
  status: PackageSelectionStatusSchema,
  notes: SafeCommercialTextSchema.nullable(),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
});
export type PackageSelection = z.infer<typeof PackageSelectionSchema>;

export const CreateOpportunitySchema = z.object({
  // Chosen by the page, once for each form: the same one sent again, after an
  // answer that never came, is answered with the deal the first press made.
  // Without it (a page from before this) every press makes a deal.
  id: OpportunityIdSchema.optional(),
  venueId: VenueIdSchema,
  title: z.string().trim().min(1).max(200),
  clientAccountId: ClientAccountIdSchema.nullable().optional(),
  primaryContactId: ContactIdSchema.nullable().optional(),
  sourceEnquiryId: EnquiryIdSchema.nullable().optional(),
  eventType: z.string().trim().max(100).nullable().optional(),
  preferredDate: DateStringSchema.nullable().optional(),
  guestCount: z.number().int().nonnegative().nullable().optional(),
  estimatedValueMinor: MinorUnitAmountSchema.optional(),
  // Pounds only: every figure the desk adds up is labelled GBP.
  currency: z.enum(SUPPORTED_CURRENCIES, { error: "Deals are in pounds (GBP). No other currency can be saved." }).default("GBP"),
  nextAction: z.string().trim().max(500).optional(),
  nextActionDueAt: IsoDateTimeSchema.nullable().optional(),
});
export type CreateOpportunity = z.infer<typeof CreateOpportunitySchema>;

/** A new deal's id already names another venue's deal, or one since removed: nothing was made. */
export const OPPORTUNITY_ID_TAKEN = "OPPORTUNITY_ID_TAKEN";

// ---------------------------------------------------------------------------
// What a person saw of a deal (the Diary's rule, applied to the Pipeline desk).
//
// A change to a deal may say what the person saw of exactly the fields it
// changes. The API judges it under the deal's row lock: a field stored as
// neither what the person saw nor what they are setting has been changed by
// someone else since, and the whole change is refused with the deal as it
// stands, so the person is shown what was saved beside what they typed. Two
// people changing two different fields both still save. A stage has its own
// guard (OPPORTUNITY_STAGE_CHANGED) and is not named here.
// A move to another stage replaces the deal's next step with its stage's own,
// and clears its date unless it names them: it may say what the person saw of
// the step and its date, though it names neither, and is refused when someone
// else has changed either since.
// Optional: a page from before this says nothing of what it saw and is judged
// as before; an API from before this drops the key (this schema strips the
// keys it does not know) and saves as before.
// ---------------------------------------------------------------------------

export const OPPORTUNITY_SEEN_FIELDS = [
  "title",
  "clientAccountId",
  "primaryContactId",
  "sourceEnquiryId",
  "eventType",
  "preferredDate",
  "guestCount",
  "estimatedValueMinor",
  "currency",
  "nextAction",
  "nextActionDueAt",
] as const;
export const OpportunitySeenFieldSchema = z.enum(OPPORTUNITY_SEEN_FIELDS);
export type OpportunitySeenField = z.infer<typeof OpportunitySeenFieldSchema>;

/** Each field as the deal reads, untrimmed, so a value the person was shown
 *  is compared exactly as it was shown. */
export const OpportunitySeenSchema = z.object({
  title: z.string().max(200).optional(),
  clientAccountId: ClientAccountIdSchema.nullable().optional(),
  primaryContactId: ContactIdSchema.nullable().optional(),
  sourceEnquiryId: EnquiryIdSchema.nullable().optional(),
  eventType: z.string().max(100).nullable().optional(),
  preferredDate: DateStringSchema.nullable().optional(),
  guestCount: z.number().int().nonnegative().nullable().optional(),
  estimatedValueMinor: MinorUnitAmountSchema.optional(),
  currency: z.string().length(3).optional(),
  nextAction: z.string().max(500).optional(),
  nextActionDueAt: IsoDateTimeSchema.nullable().optional(),
}).strict();
export type OpportunitySeen = z.infer<typeof OpportunitySeenSchema>;

/** One field's value, as the deal reads it or a change sets it. */
export type OpportunitySeenValue = string | number | null | undefined;

/** One field's two values, the same when they say the same: the due moment by
 *  the instant it names, everything else exactly. */
function sameOpportunityValue(field: OpportunitySeenField, left: OpportunitySeenValue, right: OpportunitySeenValue): boolean {
  if (left === null || right === null || left === undefined || right === undefined) return left === right;
  if (field === "nextActionDueAt" && typeof left === "string" && typeof right === "string") {
    return Date.parse(left) === Date.parse(right);
  }
  return left === right;
}

/** The fields named in `seen` whose value in `stored` is neither what the
 *  person saw nor what `setting` gives them: someone else has changed them
 *  since. Empty when the change may go ahead. The API applies it under the
 *  deal's row lock. */
export function opportunityFieldsChangedSinceSeen(
  stored: Readonly<Record<OpportunitySeenField, OpportunitySeenValue>>,
  seen: OpportunitySeen,
  setting: Readonly<Partial<Record<OpportunitySeenField, OpportunitySeenValue>>>,
): OpportunitySeenField[] {
  return OPPORTUNITY_SEEN_FIELDS.filter((field) => {
    const saw = seen[field];
    if (saw === undefined) return false;
    const now = stored[field];
    if (sameOpportunityValue(field, now, saw)) return false;
    const set = setting[field];
    return set === undefined || !sameOpportunityValue(field, now, set);
  });
}

/** The fields of a deal an object names with a value. */
function namedOpportunityFields(value: Readonly<Record<string, unknown>>): string[] {
  const fields: readonly string[] = OPPORTUNITY_SEEN_FIELDS;
  return Object.entries(value).filter(([key, field]) => field !== undefined && fields.includes(key)).map(([key]) => key).sort();
}

/** The refusal's code, and what it carries: which fields, and the deal as it
 *  stands, so the person is shown what was saved. */
export const OPPORTUNITY_CHANGED_SINCE_SEEN = "OPPORTUNITY_CHANGED_SINCE_SEEN";
export const OpportunityChangedSinceSeenSchema = z.object({
  fields: z.array(OpportunitySeenFieldSchema),
  opportunity: OpportunitySchema,
});
export type OpportunityChangedSinceSeen = z.infer<typeof OpportunityChangedSinceSeenSchema>;

export const UpdateOpportunitySchema = CreateOpportunitySchema.omit({ id: true, venueId: true }).partial().extend({
  // zod 4 applies a default inside .partial(), so a patch that leaves the
  // currency out would reset it to GBP; an unsent currency stays as stored.
  currency: CreateOpportunitySchema.shape.currency.unwrap().optional(),
  stage: OpportunityStageSchema.optional(),
  note: SafeCommercialTextSchema.nullable().optional(),
  /** Who won, given only when the deal is marked lost (the competitor watch). */
  lostTo: OpportunityLostToSchema.optional(),
  /** What the person saw of exactly the deal's fields this changes. */
  seen: OpportunitySeenSchema.optional(),
}).superRefine((value, ctx) => {
  const { seen, ...changes } = value;
  if (seen === undefined) return;
  const said = namedOpportunityFields(seen);
  const changed = namedOpportunityFields(changes);
  // A change naming a stage may also replace the step and its date, so it may
  // say what was seen of them; any other field it says it of, it names.
  const replaced: readonly string[] = changes.stage === undefined ? [] : ["nextAction", "nextActionDueAt"];
  const unsaid = changed.some((field) => !said.includes(field));
  const surplus = said.some((field) => !changed.includes(field) && !replaced.includes(field));
  if (unsaid || surplus) {
    ctx.addIssue({ code: "custom", path: ["seen"], message: "Say what was seen of exactly the fields this changes." });
  }
});
export type UpdateOpportunity = z.infer<typeof UpdateOpportunitySchema>;

export const CreateActivitySchema = z.object({
  type: ActivityTypeSchema.default("note"),
  body: RequiredSafeCommercialTextSchema,
});
export type CreateActivity = z.infer<typeof CreateActivitySchema>;

export const CreateFollowUpTaskSchema = z.object({
  title: z.string().trim().min(1).max(200),
  assignedTo: UserIdSchema.nullable().optional(),
  dueAt: IsoDateTimeSchema.nullable().optional(),
});
export type CreateFollowUpTask = z.infer<typeof CreateFollowUpTaskSchema>;

export const UpdateFollowUpTaskSchema = z.object({
  status: FollowUpTaskStatusSchema,
});
export type UpdateFollowUpTask = z.infer<typeof UpdateFollowUpTaskSchema>;

/** What a client writes through their link, in their own words. */
export const CreateProposalCommentSchema = z.object({
  authorName: z.string().trim().max(200).nullable().optional(),
  authorEmail: z.string().trim().check(z.email()).max(255).nullable().optional(),
  body: RequiredClientTextSchema,
  kind: ProposalCommentKindSchema.default("comment"),
  /** Chosen by the page before it sends, and kept until the message is known
   *  to be there: sent again after a lost answer, it is the same message. */
  messageId: z.uuid().optional(),
});
export type CreateProposalComment = z.infer<typeof CreateProposalCommentSchema>;

/** The venue team's reply to a client: claim-guarded, as every version is. */
export const VenueReplyBodySchema = RequiredSafeCommercialTextSchema;

export const CreatePackageSelectionSchema = z.object({
  opportunityId: OpportunityIdSchema.nullable().optional(),
  proposalId: ProposalIdSchema.nullable().optional(),
  quoteId: QuoteIdSchema.nullable().optional(),
  packageKey: z.string().trim().min(1).max(120),
  label: z.string().trim().min(1).max(200),
  quantity: z.number().int().min(1).max(10000),
  unitAmountMinor: MinorUnitAmountSchema,
  notes: SafeCommercialTextSchema.nullable().optional(),
});
export type CreatePackageSelection = z.infer<typeof CreatePackageSelectionSchema>;

export const CrmPipelineSummarySchema = z.object({
  opportunities: z.array(OpportunitySchema),
  todayTasks: z.array(FollowUpTaskSchema),
  stageCounts: z.record(z.string(), z.number().int().nonnegative()),
});
export type CrmPipelineSummary = z.infer<typeof CrmPipelineSummarySchema>;
