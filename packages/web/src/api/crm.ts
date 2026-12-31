import { z } from "zod";
import {
  DealLostToSchema,
  OPPORTUNITY_CHANGED_SINCE_SEEN,
  OPPORTUNITY_SEEN_FIELDS,
  opportunityFieldsChangedSinceSeen,
  type OpportunityLostTo,
  type OpportunitySeen,
  type OpportunitySeenField,
} from "@omnitwin/types";
import { ApiError, api } from "./client.js";
import { StaffProposalSchema } from "./proposals.js";

export const OpportunityStageSchema = z.enum([
  "new",
  "qualified",
  "proposal_drafting",
  "proposal_sent",
  "negotiation",
  "won",
  "lost",
  "archived",
]);

export type OpportunityStage = z.infer<typeof OpportunityStageSchema>;

export const OpportunitySchema = z.object({
  id: z.string(),
  venueId: z.string(),
  clientAccountId: z.string().nullable(),
  primaryContactId: z.string().nullable(),
  sourceEnquiryId: z.string().nullable(),
  /** The event the deal is for, once there is one. Optional, for the places
   *  that make a deal up without it. */
  eventId: z.string().nullable().optional(),
  ownerUserId: z.string().nullable(),
  title: z.string(),
  stage: z.string(),
  eventType: z.string().nullable(),
  preferredDate: z.string().nullable(),
  guestCount: z.number().nullable(),
  estimatedValueMinor: z.number().int(),
  currency: z.string(),
  nextAction: z.string(),
  nextActionDueAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  closedAt: z.string().nullable(),
  deletedAt: z.string().nullable(),
});

export type Opportunity = z.infer<typeof OpportunitySchema>;

export const ActivitySchema = z.object({
  id: z.string(),
  opportunityId: z.string(),
  type: z.string(),
  body: z.string(),
  createdBy: z.string().nullable(),
  createdAt: z.string(),
  // Who rang whom, and who wrote it: the deal's own page says both.
  direction: z.enum(["in", "out"]).nullish(),
  createdByName: z.string().nullish(),
});

export type Activity = z.infer<typeof ActivitySchema>;

export const FollowUpTaskSchema = z.object({
  id: z.string(),
  opportunityId: z.string(),
  assignedTo: z.string().nullable(),
  title: z.string(),
  dueAt: z.string().nullable(),
  status: z.string(),
  completedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type FollowUpTask = z.infer<typeof FollowUpTaskSchema>;

const ClientAccountSchema = z.object({
  id: z.string(),
  venueId: z.string(),
  name: z.string(),
  accountType: z.string(),
  primaryContactId: z.string().nullable(),
  sourceEnquiryId: z.string().nullable(),
  createdBy: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  deletedAt: z.string().nullable(),
});

const ContactSchema = z.object({
  id: z.string(),
  venueId: z.string(),
  clientAccountId: z.string().nullable(),
  name: z.string(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  roleLabel: z.string().nullable(),
  sourceEnquiryId: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  deletedAt: z.string().nullable(),
});

/** A deal as the pipeline lists it: with who it is with, where the API says. */
export const PipelineOpportunitySchema = OpportunitySchema.extend({
  contactName: z.string().nullable().default(null),
});

export type PipelineOpportunity = z.infer<typeof PipelineOpportunitySchema>;

/** An open follow-up as the pipeline lists it, with the deal it is for. */
export const PipelineTaskSchema = FollowUpTaskSchema.extend({
  opportunityTitle: z.string().nullable().default(null),
});

export type PipelineTask = z.infer<typeof PipelineTaskSchema>;

const PipelineSchema = z.object({
  opportunities: z.array(PipelineOpportunitySchema),
  todayTasks: z.array(PipelineTaskSchema),
  stageCounts: z.record(z.string(), z.number().int()),
  // What each stage's deals are estimated at, and how many open deals have a
  // step due today or already past it, over the whole pipeline (roadmap X1).
  // Optional, as below, for a web build briefly ahead of the API.
  stageValues: z.record(z.string(), z.number().int()).optional(),
  due: z.object({ overdue: z.number().int(), today: z.number().int() }).optional(),
  // Served by the API, never summed from `opportunities` here: that array is
  // one PAGE of the board, and a page total is not a pipeline total. It is
  // the same figure Executive Analytics shows, so the two agree by
  // construction (packages/api/src/services/commercial-pipeline.ts).
  //
  // Optional so a web build that is briefly ahead of the deployed API does
  // not fail the whole board on a missing field. The view shows no figure at
  // all in that case rather than a confident zero — hiding an unknown beats
  // printing a wrong one.
  pipelineValueMinor: z.number().int().optional(),
  currency: z.string().optional(),
  // What makes the board's paging honest. `stageCounts` spans the WHOLE
  // pipeline, so without the unpaged total the header reads "qualified 312"
  // above fifty cards and offers no way to reach the rest. Optional for the
  // same reason as the fields above: a web build briefly ahead of the API
  // renders without paging controls rather than failing to load.
  page: z.object({
    total: z.number().int(),
    limit: z.number().int(),
    offset: z.number().int(),
    taskTotal: z.number().int(),
    taskLimit: z.number().int(),
    taskOffset: z.number().int(),
  }).optional(),
});

export type PipelineSummary = z.infer<typeof PipelineSchema>;
export type PipelinePage = NonNullable<PipelineSummary["page"]>;

const OpportunityCreateResultSchema = z.object({
  opportunity: OpportunitySchema,
  task: FollowUpTaskSchema.nullable(),
  // An earlier press of the same form made it. Defaulted for an API from before it was said.
  alreadyOpened: z.boolean().default(false),
});

export type OpportunityCreateResult = z.infer<typeof OpportunityCreateResultSchema>;

const FromEnquiryResultSchema = z.object({
  created: z.boolean(),
  opportunity: OpportunitySchema,
  clientAccount: ClientAccountSchema.nullable(),
  contact: ContactSchema.nullable(),
  followUpTask: FollowUpTaskSchema.nullable(),
});

export type FromEnquiryResult = z.infer<typeof FromEnquiryResultSchema>;

export const StageMoveSchema = z.object({
  id: z.string(),
  fromStage: z.string(),
  toStage: z.string(),
  note: z.string().nullable(),
  changedByName: z.string().nullable(),
  createdAt: z.string(),
  /** Who won, on a move to lost where it was said (the competitor watch);
   *  absent from an API from before it. */
  lostTo: DealLostToSchema.nullable().optional(),
});

export type StageMove = z.infer<typeof StageMoveSchema>;

export const DealContactSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  accountName: z.string().nullable(),
});

export type DealContact = z.infer<typeof DealContactSchema>;

/** The deal's newest live quote: what its value can be filled from. */
export const DealQuoteSchema = z.object({
  id: z.string(),
  name: z.string(),
  status: z.string(),
  currency: z.string(),
  totalMinor: z.number().int().nonnegative(),
  createdAt: z.string(),
});

export type DealQuote = z.infer<typeof DealQuoteSchema>;

const OpportunityDetailSchema = z.object({
  opportunity: OpportunitySchema,
  activities: z.array(ActivitySchema),
  tasks: z.array(FollowUpTaskSchema),
  proposals: z.array(StaffProposalSchema),
  // Every move between stages with who made it and why, who the deal is
  // with, the room the guest asked for (null where they named none) and the
  // newest live quote. Defaulted for an API from before them.
  history: z.array(StageMoveSchema).default([]),
  contact: DealContactSchema.nullable().default(null),
  room: z.string().nullable().default(null),
  latestQuote: DealQuoteSchema.nullable().default(null),
});

export type OpportunityDetail = z.infer<typeof OpportunityDetailSchema>;

export interface CreateOpportunityInput {
  /** The deal's own id, chosen once for a form: sent again, it opens no second deal. */
  readonly id?: string;
  readonly venueId: string;
  readonly title: string;
  readonly eventType?: string | null;
  readonly preferredDate?: string | null;
  readonly guestCount?: number | null;
  readonly estimatedValueMinor?: number;
  readonly nextAction?: string;
  readonly nextActionDueAt?: string | null;
}

export async function createOpportunityFromEnquiry(enquiryId: string): Promise<FromEnquiryResult> {
  return api.post(`/crm/from-enquiry/${enquiryId}`, {}, undefined, FromEnquiryResultSchema);
}

const FromEnquiryProposalSchema = z.object({
  proposal: StaffProposalSchema,
  opportunity: OpportunitySchema,
  /** The press made it; false for the one the enquiry's deal had in hand. */
  created: z.boolean(),
});

export type FromEnquiryProposal = z.infer<typeof FromEnquiryProposalSchema>;

/** "Write the proposal": the enquiry's proposal, with its deal, made where there is none in hand. Asked again it finds the same one. */
export async function writeProposalFromEnquiry(enquiryId: string): Promise<FromEnquiryProposal> {
  return api.post(`/crm/from-enquiry/${enquiryId}/proposal`, {}, undefined, FromEnquiryProposalSchema);
}

export interface PipelineQuery {
  readonly limit?: number;
  readonly offset?: number;
  /** "due": open deals by when their next step is due, then won and lost;
   *  archived deals left out (the pipeline desk's order). */
  readonly order?: "recent" | "due";
  readonly stage?: OpportunityStage;
}

export async function getPipeline(query: PipelineQuery = {}): Promise<PipelineSummary> {
  const params = new URLSearchParams();
  if (query.limit !== undefined) params.set("limit", String(query.limit));
  // `offset` only appears once it says something the server does not already
  // assume, so an ordinary first load stays byte-identical to the request
  // this client has always made — including for the e2e route mocks that
  // stand in for the API and match an exact path.
  if (query.offset !== undefined && query.offset > 0) params.set("offset", String(query.offset));
  if (query.order !== undefined && query.order !== "recent") params.set("order", query.order);
  if (query.stage !== undefined) params.set("stage", query.stage);
  const search = params.toString();
  return api.get(search === "" ? "/crm/pipeline" : `/crm/pipeline?${search}`, PipelineSchema);
}

export async function listOpportunities(stage?: string): Promise<Opportunity[]> {
  const query = stage !== undefined ? `?stage=${encodeURIComponent(stage)}` : "";
  return api.get(`/opportunities${query}`, z.array(OpportunitySchema));
}

export async function createOpportunity(input: CreateOpportunityInput): Promise<OpportunityCreateResult> {
  return api.post("/opportunities", input, undefined, OpportunityCreateResultSchema);
}

export async function getOpportunity(id: string): Promise<OpportunityDetail> {
  return api.get(`/opportunities/${id}`, OpportunityDetailSchema);
}

export async function updateOpportunity(id: string, input: Partial<Omit<CreateOpportunityInput, "id">> & {
  readonly stage?: string;
  readonly note?: string | null;
  /** Who won, said only as the deal is marked lost. */
  readonly lostTo?: OpportunityLostTo;
  /** What the person saw of exactly the fields this changes. An API from
   *  before it drops the key and saves as before. */
  readonly seen?: OpportunitySeen;
}): Promise<Opportunity> {
  return api.patch(`/opportunities/${id}`, input, OpportunitySchema);
}

/** An API from before a move could say what it saw answers one that does with
 *  a 400 naming `seen`: it took a change to say that only of the fields the
 *  change names, and a move names neither the step nor its date it replaces.
 *  Only that answer: any other 400 is a refusal like any other. */
function refusedWhatAMoveSaw(caught: unknown): boolean {
  if (!(caught instanceof ApiError) || caught.status !== 400 || caught.code !== "VALIDATION_ERROR") return false;
  const issues: unknown = caught.details;
  return Array.isArray(issues) && issues.some((issue: unknown) => typeof issue === "object" && issue !== null
    && "code" in issue && issue.code === "custom"
    && "path" in issue && Array.isArray(issue.path) && issue.path.includes("seen"));
}

/**
 * Moves a deal to another stage, saying what the person saw of the step and
 * its date (`input.seen`), which a move replaces. The web and the API go live
 * minutes apart, in either order: an API from before refuses a move that says
 * so, and the move is sent once more without it, as it used to be judged.
 * `update` is the call that sends it.
 */
export async function moveOpportunityAsSeen(
  id: string,
  input: Parameters<typeof updateOpportunity>[1],
  update: typeof updateOpportunity = updateOpportunity,
): Promise<Opportunity> {
  try {
    return await update(id, input);
  } catch (caught) {
    if (input.seen === undefined || !refusedWhatAMoveSaw(caught)) throw caught;
    const { seen: _unknownToTheOlderApi, ...asBefore } = input;
    return update(id, asBefore);
  }
}

/** A change refused because someone else changed one of its fields after the
 *  deal was read here: which fields, and the deal as it stands. */
export interface DealChangedSinceSeen {
  readonly fields: readonly OpportunitySeenField[];
  readonly opportunity: Opportunity;
}

const DealChangedSinceSeenSchema = z.object({
  fields: z.array(z.enum(OPPORTUNITY_SEEN_FIELDS)),
  opportunity: OpportunitySchema,
});

/**
 * What a refusal over a change made since says. One whose details cannot be
 * read is answered by reading the deal, and its fields judged against it by
 * the API's own rule. Null for any other failure.
 */
export async function dealChangedSinceSeen(
  caught: unknown,
  id: string,
  seen: OpportunitySeen,
  setting: Readonly<Partial<Record<OpportunitySeenField, string | number | null>>>,
  read: (id: string) => Promise<OpportunityDetail> = getOpportunity,
): Promise<DealChangedSinceSeen | null> {
  if (!(caught instanceof ApiError) || caught.code !== OPPORTUNITY_CHANGED_SINCE_SEEN) return null;
  const told = DealChangedSinceSeenSchema.safeParse(caught.details);
  if (told.success) return told.data;
  const opportunity = (await read(id)).opportunity;
  return { fields: opportunityFieldsChangedSinceSeen(opportunity, seen, setting), opportunity };
}

export async function addOpportunityActivity(id: string, body: string): Promise<Activity> {
  return api.post(`/opportunities/${id}/activities`, { type: "note", body }, undefined, ActivitySchema);
}

export async function addFollowUpTask(id: string, title: string, dueAt?: string | null): Promise<FollowUpTask> {
  return api.post(`/opportunities/${id}/tasks`, { title, dueAt: dueAt ?? null }, undefined, FollowUpTaskSchema);
}

export async function updateFollowUpTaskStatus(opportunityId: string, taskId: string, status: string): Promise<FollowUpTask> {
  return api.patch(`/opportunities/${opportunityId}/tasks/${taskId}`, { status }, FollowUpTaskSchema);
}
