import { z } from "zod";
import {
  AnsweredSinceRefusalSchema,
  DecisionEmailSchema,
  EnquiryRepliesSchema,
  ReplyAlarmSchema,
  ReplyKeyReusedSchema,
  RecordFirstResponseResultSchema,
  SentEmailSchema,
  SentEnquiryReplySchema,
  type AnsweredSinceRefusal,
  type DecisionEmail,
  type EnquiryReplies,
  type RecordFirstResponseInput,
  type RecordFirstResponseResult,
  type ReplyAlarm,
  type ReplyKeyReused,
  type SendEnquiryReplyInput,
  type SentEmail,
  type SentEnquiryReply,
} from "@omnitwin/types";
import { ApiError, api } from "./client.js";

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
  /** The event it is filed under, once there is one. Sent to the venue's team
   *  only, so absent for anyone else. */
  eventId: z.string().nullable().optional(),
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

const COUNTS_PATH = "/enquiries/counts";

/** The answer names only the stages that hold an enquiry. */
const EnquiryCountsSchema = z.object({
  all: z.number().int().nonnegative(),
  byState: z.record(z.string(), z.number().int().nonnegative()),
  longestWaiting: EnquirySchema.nullable(),
}).transform(({ all, byState, longestWaiting }): EnquiryStageCounts => {
  const at = (state: (typeof COUNTED_ENQUIRY_STATES)[number]): number => byState[state] ?? 0;
  return {
    all,
    byState: {
      submitted: at("submitted"), under_review: at("under_review"), approved: at("approved"), rejected: at("rejected"), withdrawn: at("withdrawn"),
    },
    longestWaiting,
  };
});

const COUNT_QUERIES: readonly [EnquiryListQuery, ...EnquiryListQuery[]] = [
  { limit: 1 }, ...COUNTED_ENQUIRY_STATES.map((status) => ({ status, limit: 1 })),
];

/** What countEnquiryStages asks. */
export function countPaths(): readonly string[] {
  return [COUNTS_PATH];
}

/** How many enquiries stand at each stage, in one question. */
export async function countEnquiryStages(signal?: AbortSignal): Promise<EnquiryStageCounts> {
  try {
    return await api.get(COUNTS_PATH, EnquiryCountsSchema, signal);
  } catch (error) {
    // An API from before the question takes "counts" for an enquiry's id.
    if (error instanceof ApiError && (error.status === 400 || error.status === 404)) return countFromLists(signal);
    throw error;
  }
}

/** The same from one-row pages of the list, which every API version serves. */
async function countFromLists(signal?: AbortSignal): Promise<EnquiryStageCounts> {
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

/** An enquiry as a move left it, with what is known of the email that tells
 *  its client of a decision: null when nobody was written to. Undefined when
 *  the answer did not say (an API older than this page), which is not the same. */
export type MovedEnquiry = Enquiry & { readonly decisionEmail?: SentEmail | null | undefined };

const MovedEnquirySchema = z.object({
  data: EnquirySchema,
  // The move is made whatever is said of its email: words about it that cannot be read never hide that.
  email: SentEmailSchema.nullable().optional().catch(undefined),
}).transform(({ data, email }): MovedEnquiry => (email === undefined ? data : { ...data, decisionEmail: email }));

/** `from` is the status the screen showed when the person decided: a move
 *  from any other is refused (ENQUIRY_STATUS_CHANGED), so a screen read
 *  before a colleague's decision never decides the enquiry again. `noteFor`
 *  says that the note was written for the team, where nobody would be emailed:
 *  with an address on the enquiry by then, it is not declined with it. */
export async function transitionEnquiry(id: string, status: string, note?: string, from?: string, noteFor?: "team"): Promise<MovedEnquiry> {
  return api.post(`/enquiries/${id}/transition`, { status, note, from, noteFor }, undefined, MovedEnquirySchema, { keepEnvelope: true });
}

// --- Replies sent from the desk (T-1025) ------------------------------------

/** The letters the venue's team has sent about an enquiry, what became of each,
 *  and whether one can be sent from here. Read by the venue's commercial team only. */
export async function getEnquiryReplies(id: string, signal?: AbortSignal): Promise<EnquiryReplies> {
  return api.get(`/enquiries/${id}/replies`, EnquiryRepliesSchema, signal);
}

/** How long a letter's answer is waited for: past the time the API waits for the email service itself. */
const REPLY_GIVE_UP_MS = 30_000;

/**
 * Sends a letter to an enquiry's client. `clientKey` is the letter's own: the
 * same letter pressed again, after an answer that never came or an email that
 * did not go, keeps it and is one letter; other words need a key of their own.
 * An answer means that the letter is kept, not that it went: `reply.email` says
 * what is known of that.
 */
export async function sendEnquiryReply(id: string, letter: SendEnquiryReplyInput): Promise<SentEnquiryReply> {
  return api.post(`/enquiries/${id}/replies`, letter, undefined, SentEnquiryReplySchema, {
    // The API goes by the key in the letter; here it says that asking twice is safe.
    idempotencyKey: letter.clientKey, signal: AbortSignal.timeout(REPLY_GIVE_UP_MS),
  });
}

/**
 * Why a letter was not sent, where the API says more than its words: somebody
 * answered the enquiry since the page read it (sent again with the refusal's
 * `seen`, it goes), or its key had already sent other words. Told apart by
 * `code`; null for every other failure.
 */
export function replyHeldBack(error: unknown): AnsweredSinceRefusal | ReplyKeyReused | null {
  if (!(error instanceof ApiError) || error.status !== 409) return null;
  const refusal = z.union([AnsweredSinceRefusalSchema, ReplyKeyReusedSchema]).safeParse(error.body);
  return refusal.success ? refusal.data : null;
}

/** What became of the email of the decision an enquiry stands at. */
export async function getDecisionEmail(id: string, signal?: AbortSignal): Promise<DecisionEmail> {
  return api.get(`/enquiries/${id}/decision-email`, DecisionEmailSchema, signal);
}

/** Sends that same email again where it did not go. It decides nothing, and pressed twice it is still one email. */
export async function sendDecisionEmailAgain(id: string): Promise<DecisionEmail> {
  return api.post(`/enquiries/${id}/decision-email`, undefined, undefined, DecisionEmailSchema, { signal: AbortSignal.timeout(REPLY_GIVE_UP_MS) });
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
