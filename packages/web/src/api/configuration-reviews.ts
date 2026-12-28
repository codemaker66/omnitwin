import { z } from "zod";
import {
  CONFIGURATION_REVIEW_STATUSES,
  ConfigurationSheetSnapshotSchema,
  type ConfigurationReviewStatus,
  type ConfigurationSheetSnapshot,
} from "@omnitwin/types";
import { api } from "./client.js";

// ---------------------------------------------------------------------------
// Configuration review API client
//
// Wraps the 11 review/snapshot endpoints defined in
// packages/api/src/routes/configuration-reviews.ts. Every response body is
// validated through a Zod schema before reaching component code, matching
// the api/configurations.ts pattern.
//
// The snapshot `payload` field is intentionally passed through as
// `z.unknown()` rather than the full HallkeeperSheetV2 schema. Why: the
// transport boundary collides with TypeScript's generic-inference limit
// (see feedback_zod_passthrough_generic.md) when a nested schema carries
// `.passthrough()` + `.default()`. The consumer (HallkeeperPage / any
// component that actually renders the sheet) re-parses the payload with
// the canonical schema at read time. Responses from this client are
// authoritative about the snapshot metadata (id, version, timestamps,
// approval); the payload is a typed blob that the renderer owns.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Shared response schemas
// ---------------------------------------------------------------------------

/**
 * Client-side snapshot envelope: preserves every field we care about on
 * the metadata side but holds the payload as `unknown`. Callers that
 * need the rendered sheet validate `payload` separately via the
 * canonical `ConfigurationSheetSnapshotSchema`.
 */
const SnapshotEnvelopeSchema = z.object({
  id: z.uuid(),
  configurationId: z.uuid(),
  version: z.number().int().positive(),
  // Optional as under zod 3, which let an object omit an unknown-typed key.
  payload: z.unknown().optional(),
  diagramUrl: z.url().nullable(),
  pdfUrl: z.url().nullable(),
  sourceHash: z.string().regex(/^[0-9a-f]{64}$/),
  createdAt: z.iso.datetime(),
  createdBy: z.uuid().nullable(),
  approvedAt: z.iso.datetime().nullable(),
  approvedBy: z.uuid().nullable(),
});

export type SnapshotEnvelope = z.infer<typeof SnapshotEnvelopeSchema>;

/** Fully-typed snapshot — use when you actually need to render the sheet. */
export function parseSnapshot(envelope: SnapshotEnvelope): ConfigurationSheetSnapshot {
  return ConfigurationSheetSnapshotSchema.parse(envelope);
}

/**
 * Safely narrow an envelope to a full ConfigurationSheetSnapshot. Returns
 * null if the payload doesn't match HallkeeperSheetV2Schema — renderers
 * should handle null by showing a "sheet payload is invalid" error state
 * rather than rendering partial data. Prefer this over `parseSnapshot`
 * when the component needs to survive a contract-drift production bug.
 */
export function safeParseSnapshot(
  envelope: SnapshotEnvelope,
): ConfigurationSheetSnapshot | null {
  const parsed = ConfigurationSheetSnapshotSchema.safeParse(envelope);
  return parsed.success ? parsed.data : null;
}

const ReviewStatusSchema = z.enum(CONFIGURATION_REVIEW_STATUSES);

// ---------------------------------------------------------------------------
// Transition response shapes (mirrored from the route-side returns)
// ---------------------------------------------------------------------------

const NotificationPolicySchema = z.enum(["team_requested", "suppressed_demo", "not_sent_no_change"]);
export type ReviewNotificationPolicy = z.infer<typeof NotificationPolicySchema>;

const SubmitResponseSchema = z.object({
  notificationPolicy: NotificationPolicySchema.optional(),
  created: z.boolean(),
  snapshot: SnapshotEnvelopeSchema,
  reviewStatus: ReviewStatusSchema,
});

const ApproveResponseSchema = z.object({
  notificationPolicy: NotificationPolicySchema.optional(),
  reviewStatus: z.literal("approved"),
  snapshot: SnapshotEnvelopeSchema,
});

const GenericStatusResponseSchema = z.object({
  reviewStatus: ReviewStatusSchema,
});

const ReviewHistoryEntrySchema = z.object({
  id: z.uuid(),
  configurationId: z.uuid(),
  fromStatus: ReviewStatusSchema,
  toStatus: ReviewStatusSchema,
  // Display name of the acting user. Never the raw UUID — see the
  // matching schema in @omnitwin/types/configuration-review for why.
  changedByName: z.string().nullable(),
  note: z.string().nullable(),
  createdAt: z.iso.datetime(),
});

export type ReviewHistoryEntry = z.infer<typeof ReviewHistoryEntrySchema>;

const ReviewHistoryResponseSchema = z.object({
  configurationId: z.uuid(),
  entries: z.array(ReviewHistoryEntrySchema),
});

const AvailableTransitionsResponseSchema = z.object({
  configurationId: z.uuid(),
  currentStatus: ReviewStatusSchema,
  availableTransitions: z.array(ReviewStatusSchema),
  internalDemoReviewEligible: z.boolean().default(false),
});

const SnapshotResponseSchema = SnapshotEnvelopeSchema;

// ---------------------------------------------------------------------------
// Review presence — polling-based "who is viewing" tracking
// ---------------------------------------------------------------------------

const ActiveReviewerSchema = z.object({
  userId: z.uuid(),
  displayName: z.string(),
  lastSeenAt: z.iso.datetime(),
});

export type ActiveReviewer = z.infer<typeof ActiveReviewerSchema>;

const ReviewViewersResponseSchema = z.object({
  configurationId: z.uuid(),
  viewers: z.array(ActiveReviewerSchema),
});

const HeartbeatResponseSchema = z.object({
  ok: z.literal(true),
});

// ---------------------------------------------------------------------------
// Transition endpoints
// ---------------------------------------------------------------------------

/**
 * Submit a configuration for review. From a draft identical to the latest
 * snapshot, `created` returns false and the existing snapshot is echoed
 * back without a state transition. A layout the venue sent back, or its
 * planner withdrew, always goes back to the venue: `created` says whether
 * that made a new version.
 */
export async function submitForReview(
  configId: string,
  note?: string,
  notifyTeam?: boolean,
): Promise<{
  notificationPolicy?: ReviewNotificationPolicy;
  created: boolean;
  snapshot: SnapshotEnvelope;
  reviewStatus: ConfigurationReviewStatus;
}> {
  const body = { ...(note !== undefined && note.trim().length > 0 ? { note: note.trim() } : {}),
    ...(notifyTeam !== undefined ? { notifyTeam } : {}) };
  const res = await api.post(
    `/configurations/${configId}/review/submit`,
    body,
    undefined,
    SubmitResponseSchema,
  );
  return res;
}

export async function startReview(configId: string): Promise<ConfigurationReviewStatus> {
  const res = await api.post(
    `/configurations/${configId}/review/start-review`,
    {},
    undefined,
    GenericStatusResponseSchema,
  );
  return res.reviewStatus;
}

/** A decision names the version it was judged on (`snapshotId`): the API
 *  refuses it with 409 SNAPSHOT_CONFLICT once a newer one was submitted. */
export async function approveLayout(
  configId: string,
  note?: string,
  notifyTeam?: boolean,
  snapshotId?: string,
): Promise<{ notificationPolicy?: ReviewNotificationPolicy; reviewStatus: "approved"; snapshot: SnapshotEnvelope }> {
  const body = { ...(note !== undefined && note.trim().length > 0 ? { note: note.trim() } : {}),
    ...(notifyTeam !== undefined ? { notifyTeam } : {}),
    ...(snapshotId !== undefined ? { snapshotId } : {}) };
  const res = await api.post(
    `/configurations/${configId}/review/approve`,
    body,
    undefined,
    ApproveResponseSchema,
  );
  return res;
}

export async function rejectLayout(
  configId: string,
  note: string,
  snapshotId?: string,
): Promise<ConfigurationReviewStatus> {
  const trimmed = note.trim();
  if (trimmed.length === 0) {
    throw new Error("A rejection note is required");
  }
  const res = await api.post(
    `/configurations/${configId}/review/reject`,
    { note: trimmed, ...(snapshotId !== undefined ? { snapshotId } : {}) },
    undefined,
    GenericStatusResponseSchema,
  );
  return res.reviewStatus;
}

export async function requestChanges(
  configId: string,
  note: string,
  snapshotId?: string,
): Promise<ConfigurationReviewStatus> {
  const trimmed = note.trim();
  if (trimmed.length === 0) {
    throw new Error("A changes-requested note is required");
  }
  const res = await api.post(
    `/configurations/${configId}/review/request-changes`,
    { note: trimmed, ...(snapshotId !== undefined ? { snapshotId } : {}) },
    undefined,
    GenericStatusResponseSchema,
  );
  return res.reviewStatus;
}

export async function withdrawReview(
  configId: string,
  note?: string,
): Promise<ConfigurationReviewStatus> {
  const body = note !== undefined && note.trim().length > 0 ? { note: note.trim() } : {};
  const res = await api.post(
    `/configurations/${configId}/review/withdraw`,
    body,
    undefined,
    GenericStatusResponseSchema,
  );
  return res.reviewStatus;
}

export async function archiveReview(configId: string): Promise<ConfigurationReviewStatus> {
  const res = await api.post(
    `/configurations/${configId}/review/archive`,
    {},
    undefined,
    GenericStatusResponseSchema,
  );
  return res.reviewStatus;
}

// ---------------------------------------------------------------------------
// Read endpoints
// ---------------------------------------------------------------------------

export async function getReviewHistory(
  configId: string,
): Promise<readonly ReviewHistoryEntry[]> {
  const res = await api.get(
    `/configurations/${configId}/review/history`,
    ReviewHistoryResponseSchema,
  );
  return res.entries;
}

export async function getAvailableTransitions(
  configId: string,
): Promise<{
  currentStatus: ConfigurationReviewStatus;
  availableTransitions: readonly ConfigurationReviewStatus[];
  internalDemoReviewEligible: boolean;
}> {
  const res = await api.get(
    `/configurations/${configId}/review/available-transitions`,
    AvailableTransitionsResponseSchema,
  );
  return {
    currentStatus: res.currentStatus,
    availableTransitions: res.availableTransitions,
    internalDemoReviewEligible: res.internalDemoReviewEligible,
  };
}

export async function getLatestSnapshot(configId: string): Promise<SnapshotEnvelope> {
  const res = await api.get(
    `/configurations/${configId}/snapshot/latest`,
    SnapshotResponseSchema,
  );
  return res;
}

// ---------------------------------------------------------------------------
// Review presence — heartbeat + viewers list
// ---------------------------------------------------------------------------

/**
 * Record a heartbeat for the currently-viewed review. Call every
 * ~10s from `useReviewViewers`. The server upserts; there's no need
 * to coordinate with a prior "join" event.
 */
export async function heartbeatReviewViewers(configId: string): Promise<void> {
  await api.post(
    `/configurations/${configId}/review/viewers/heartbeat`,
    {},
    false,
    HeartbeatResponseSchema,
  );
}

/**
 * Fetch the list of staff currently viewing this review. Excludes
 * the caller themselves — the UI shows OTHER viewers.
 */
export async function listReviewViewers(configId: string): Promise<readonly ActiveReviewer[]> {
  const res = await api.get(
    `/configurations/${configId}/review/viewers`,
    ReviewViewersResponseSchema,
  );
  return res.viewers;
}

/**
 * Explicitly end this caller's review session. Called on unmount —
 * gives a snappier departure signal than waiting for the heartbeat
 * window to elapse.
 */
export async function endReviewViewerSession(configId: string): Promise<void> {
  await api.delete(
    `/configurations/${configId}/review/viewers/self`,
  );
}

// ---------------------------------------------------------------------------
// Pending-reviews list — staff/admin only
//
// Calls GET /configurations/reviews/pending. The API scopes results by
// role: admin sees all venues; staff sees their own venue; other roles
// receive 403 and the call throws. The UI should therefore only invoke
// this for a role that will succeed (the ReviewsView gates on role
// before mounting).
// ---------------------------------------------------------------------------

export interface PendingReviewEntry {
  readonly id: string;
  readonly name: string;
  readonly venueId: string;
  /** The venue's name: null when it is not known, and absent from an API that does not name it yet. */
  readonly venueName?: string | null | undefined;
  readonly spaceId: string;
  readonly userId: string | null;
  readonly reviewStatus: ConfigurationReviewStatus;
  readonly submittedAt: string | null;
  readonly updatedAt: string;
  readonly guestCount: number;
  /** The room's name, or null when it is not known. */
  readonly spaceName: string | null;
  /** The planner's name, or null when the layout has no planner account. */
  readonly plannerName: string | null;
  /** When the event starts: of the live bookings holding the room for an event
   *  this layout serves, the first not yet over, or the last once all are
   *  over; null when there is none. */
  readonly eventStartsAt: string | null;
  /** When the review entered the stage it is in, or null when unrecorded. */
  readonly stageSince: string | null;
  /** Who moved it into that stage, or null for a system move. */
  readonly stageByName: string | null;
  /** What the plan itself says of its event, or null when it says nothing. No word of the Diary's. */
  readonly planned: PlannedEvent | null;
}

const PlannedActivitySchema = z.object({
  room: z.string(),
  use: z.string(),
  /** Times on the venue's clock, null while nobody has said. */
  startsAt: z.string().nullable(),
  endsAt: z.string().nullable(),
  setUpFrom: z.string().nullable(),
  layout: z.enum(["theatre", "classroom", "dinner", "reception"]).nullable(),
  guests: z.number().int().positive().nullable(),
  covers: z.number().int().positive().nullable(),
  coversToConfirm: z.boolean(),
});
export type PlannedActivity = z.infer<typeof PlannedActivitySchema>;

const PlannedEventSchema = z.object({
  title: z.string().nullable(),
  /** A calendar date the planner has in mind: "2027-10-02". */
  date: z.string().nullable(),
  guests: z.number().int().positive().nullable(),
  exclusive: z.boolean(),
  activities: z.array(PlannedActivitySchema),
});
export type PlannedEvent = z.infer<typeof PlannedEventSchema>;

const PendingReviewEntrySchema = z.object({
  id: z.uuid(),
  name: z.string(),
  venueId: z.uuid(),
  spaceId: z.uuid(),
  userId: z.uuid().nullable(),
  reviewStatus: ReviewStatusSchema,
  submittedAt: z.iso.datetime().nullable(),
  updatedAt: z.iso.datetime(),
  guestCount: z.number().int().nonnegative(),
  // The desk's row facts (roadmap X2). An API from before them says nothing,
  // and the desk then shows none rather than a guess.
  venueName: z.string().nullable().optional(),
  spaceName: z.string().nullable().default(null),
  plannerName: z.string().nullable().default(null),
  eventStartsAt: z.iso.datetime().nullable().default(null),
  stageSince: z.iso.datetime().nullable().default(null),
  stageByName: z.string().nullable().default(null),
  planned: PlannedEventSchema.nullable().default(null),
});

const PendingReviewsResponseSchema = z.object({
  entries: z.array(PendingReviewEntrySchema),
});

export async function listPendingReviews(): Promise<readonly PendingReviewEntry[]> {
  const res = await api.get(
    `/configurations/reviews/pending`,
    PendingReviewsResponseSchema,
  );
  return res.entries;
}
