import { z } from "zod";
import {
  ReplyAlarmSchema,
  RecordFirstResponseResultSchema,
  type RecordFirstResponseInput,
  type RecordFirstResponseResult,
  type ReplyAlarm,
} from "@omnitwin/types";
import { EnquiryPlanSchema, type EnquiryPlan } from "@omnitwin/types/enquiry-plan";
import { api } from "./client.js";

// ---------------------------------------------------------------------------
// Response schemas — Zod validation at the API boundary.
//
// Enquiry responses are parsed from server JSON and validated before reaching
// the dashboard. `state`/status fields stay `z.string()` (rather than a strict
// enum) so a newly-added server-side status never hard-fails the list view;
// the dashboard maps unknown states defensively.
// ---------------------------------------------------------------------------

const EnquirySchema = z.object({
  id: z.string(),
  venueId: z.string(),
  spaceId: z.string(),
  configurationId: z.string().nullable(),
  userId: z.string().nullable(),
  guestEmail: z.string().nullable(),
  guestPhone: z.string().nullable(),
  guestName: z.string().nullable(),
  state: z.string(),
  name: z.string(),
  /** Null for a caller who gave only a phone number. */
  email: z.string().nullable(),
  preferredDate: z.string().nullable(),
  eventType: z.string().nullable(),
  estimatedGuests: z.number().nullable(),
  message: z.string().nullable(),
  /** How it reached the venue (ENQUIRY_SOURCES in @omnitwin/types); null
   *  where that is not known. Optional, like roomChosen, while an API that
   *  sends neither may still be answering. */
  source: z.string().nullable().optional(),
  /** False when the guest named no room: spaceId is then only where the
   *  enquiry is filed, never what they asked for. */
  roomChosen: z.boolean().optional(),
  /** The earliest reply Venviewer knows of (migration 0100): when, by whom,
   *  how. Sent to the venue's team only, so absent for anyone else, and
   *  optional while an API before 0100 may still be answering. */
  firstResponseAt: z.string().nullable().optional(),
  firstResponseBy: z.string().nullable().optional(),
  firstResponseChannel: z.string().nullable().optional(),
  /** The version of their layout that came with this enquiry, and whether the
   *  layout was saved again since. Absent when none came with it, and from
   *  the answer to a move. */
  planSent: z.object({ version: z.number(), sentAt: z.string(), savedSince: z.boolean() }).optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type Enquiry = z.infer<typeof EnquirySchema>;

const StatusHistoryEntrySchema = z.object({
  id: z.string(),
  enquiryId: z.string(),
  fromStatus: z.string(),
  toStatus: z.string(),
  changedBy: z.string().nullable(),
  note: z.string().nullable(),
  createdAt: z.string(),
});

export type StatusHistoryEntry = z.infer<typeof StatusHistoryEntrySchema>;

// ---------------------------------------------------------------------------
// API functions
// ---------------------------------------------------------------------------

export type EnquiryListOrder = "updated_asc" | "created_desc";

/** GET /enquiries query. A string is the single-status shorthand; anything
 *  omitted keeps the API default (all visible states, least recently
 *  updated first, 20 rows from offset 0). `venueId` narrows the caller's
 *  scope only. */
export interface EnquiryListQuery {
  readonly status?: string;
  readonly states?: readonly string[];
  readonly order?: EnquiryListOrder;
  readonly venueId?: string;
  readonly limit?: number;
  readonly offset?: number;
}

export function enquiryListPath(query: EnquiryListQuery): string {
  const params = new URLSearchParams();
  if (query.status !== undefined) params.set("status", query.status);
  if (query.states !== undefined) params.set("states", query.states.join(","));
  if (query.order !== undefined) params.set("order", query.order);
  if (query.venueId !== undefined) params.set("venueId", query.venueId);
  if (query.limit !== undefined) params.set("limit", String(query.limit));
  if (query.offset !== undefined) params.set("offset", String(query.offset));
  const search = params.toString();
  return `/enquiries${search === "" ? "" : `?${search}`}`;
}

export async function listEnquiries(
  query?: string | EnquiryListQuery,
  signal?: AbortSignal,
): Promise<Enquiry[]> {
  const options: EnquiryListQuery = typeof query === "string" ? { status: query } : query ?? {};
  return api.get(enquiryListPath(options), z.array(EnquirySchema), signal);
}

/** One page of GET /enquiries with its paging metadata. */
export interface EnquiryPage {
  readonly rows: readonly Enquiry[];
  /** Enquiries matching the query in the caller's scope, all pages. */
  readonly total: number;
  readonly limit: number;
  readonly offset: number;
  /** The order the server confirms it applied; null when it did not say. */
  readonly order: EnquiryListOrder | null;
}

const EnquiryPageSchema = z.object({
  data: z.array(EnquirySchema),
  meta: z.object({
    total: z.number().int().nonnegative(),
    limit: z.number().int().positive(),
    offset: z.number().int().nonnegative(),
    // Echoed by an API that supports `order`. An older API ignores the
    // parameter, keeps its least-recently-updated order and omits this.
    order: z.string().optional(),
  }),
}).transform(({ data, meta }): EnquiryPage => ({
  rows: data,
  total: meta.total,
  limit: meta.limit,
  offset: meta.offset,
  order: meta.order === "created_desc" || meta.order === "updated_asc" ? meta.order : null,
}));

export async function listEnquiryPage(query: EnquiryListQuery, signal?: AbortSignal): Promise<EnquiryPage> {
  return api.getEnvelope(enquiryListPath(query), EnquiryPageSchema, signal);
}

/** The stages the staff desk counts, in pipeline order. */
export const COUNTED_ENQUIRY_STATES = ["submitted", "under_review", "approved", "rejected", "withdrawn"] as const;

export interface EnquiryStageCounts {
  /** Every enquiry in the caller's scope. */
  readonly all: number;
  readonly byState: Readonly<Record<(typeof COUNTED_ENQUIRY_STATES)[number], number>>;
  /** The new enquiry left untouched longest (the API's default order is
   *  least recently updated first), or null when none is waiting. */
  readonly longestWaiting: Enquiry | null;
}

const COUNT_QUERIES: readonly [EnquiryListQuery, ...EnquiryListQuery[]] = [
  { limit: 1 }, ...COUNTED_ENQUIRY_STATES.map((status) => ({ status, limit: 1 })),
];

/** What countEnquiryStages asks. */
export function countPaths(): readonly string[] {
  return COUNT_QUERIES.map(enquiryListPath);
}

/** Totals per stage from one-row pages, which every API version serves. */
export async function countEnquiryStages(signal?: AbortSignal): Promise<EnquiryStageCounts> {
  const [everything, ...eachStage] = COUNT_QUERIES;
  const [all, ...stages] = await Promise.all([
    listEnquiryPage(everything, signal),
    ...eachStage.map((query) => listEnquiryPage(query, signal)),
  ]);
  const total = (index: number): number => stages[index]?.total ?? 0;
  return {
    all: all.total,
    byState: {
      submitted: total(0), under_review: total(1), approved: total(2), rejected: total(3), withdrawn: total(4),
    },
    longestWaiting: stages[0]?.rows[0] ?? null,
  };
}

export async function getEnquiry(id: string, signal?: AbortSignal): Promise<Enquiry> {
  return api.get(`/enquiries/${id}`, EnquirySchema, signal);
}

/** The layout that came with an enquiry, as it was then. For the venue's own people; 404 where none came with it. */
export async function getEnquiryPlan(id: string, signal?: AbortSignal): Promise<EnquiryPlan> {
  return api.get(`/enquiries/${id}/plan`, EnquiryPlanSchema, signal);
}

/** `from` is the status the screen showed when the person decided: a move
 *  from any other is refused (ENQUIRY_STATUS_CHANGED), so a screen read
 *  before a colleague's decision never decides the enquiry again. */
export async function transitionEnquiry(id: string, status: string, note?: string, from?: string): Promise<Enquiry> {
  return api.post(`/enquiries/${id}/transition`, { status, note, from }, undefined, EnquirySchema);
}

/** Report a reply made outside Venviewer (a call, the venue's own mailbox, a
 *  meeting). The enquiry keeps the earliest reply it knows of, so a report no
 *  earlier than the one recorded answers with that one and changed false. */
export async function recordFirstResponse(id: string, input: RecordFirstResponseInput): Promise<RecordFirstResponseResult> {
  return api.post(`/enquiries/${id}/first-response`, input, undefined, RecordFirstResponseResultSchema);
}

/** The reply-time alarm: the venue's booking enquiries waiting past the
 *  threshold for a first reply. Read by the venue's commercial team only. */
export async function getReplyAlarm(signal?: AbortSignal): Promise<ReplyAlarm> {
  return api.get("/enquiries/reply-alarm", ReplyAlarmSchema, signal);
}

export async function getEnquiryHistory(
  id: string,
  signal?: AbortSignal,
): Promise<StatusHistoryEntry[]> {
  return api.get(`/enquiries/${id}/history`, z.array(StatusHistoryEntrySchema), signal);
}

// NOTE: Per-enquiry hallkeeper PDF removed when the review workflow
// replaced the enquiry-sheet lifecycle. The sheet now lives on the
// approved snapshot served by `/configurations/:configId/snapshot/latest`
// (see packages/api/src/routes/configuration-reviews.ts) and renders
// via HallkeeperPage.
