import { z } from "zod";
import { ConfigurationIdSchema } from "./configuration.js";
import { EventIdSchema } from "./event-phase-graph.js";
import { HandoffPackIdSchema } from "./ops-compiler.js";
import { ProposalIdSchema, QuoteIdSchema } from "./proposal.js";
import { RuntimePackageStatusSchema } from "./runtime-package-status.js";
import { UserIdSchema, UserRoleSchema } from "./user.js";
import { VenueIdSchema } from "./venue.js";

// ---------------------------------------------------------------------------
// Event plan lifecycle v0
//
// A venue plan change is the connective tissue between client proposals,
// planner layouts, evidence, revenue, and hallkeeper execution. These schemas
// model planning operations only; they make no legal, safety, occupancy, or
// certification claims.
// ---------------------------------------------------------------------------

const UUID = z.uuid();

export const EventPlanChangeIdSchema = UUID;
export type EventPlanChangeId = z.infer<typeof EventPlanChangeIdSchema>;

export const EventPlanNotificationIdSchema = UUID;
export type EventPlanNotificationId = z.infer<typeof EventPlanNotificationIdSchema>;

export const HallkeeperAcknowledgementIdSchema = UUID;
export type HallkeeperAcknowledgementId = z.infer<typeof HallkeeperAcknowledgementIdSchema>;

export const PlanRevisionIdSchema = UUID;
export type PlanRevisionId = z.infer<typeof PlanRevisionIdSchema>;

export const EVENT_PLAN_AUDIENCE_ROLES = [
  ...UserRoleSchema.options,
  "supplier",
  "executive",
] as const;
export const EventPlanAudienceRoleSchema = z.enum(EVENT_PLAN_AUDIENCE_ROLES);
export type EventPlanAudienceRole = z.infer<typeof EventPlanAudienceRoleSchema>;

/**
 * Label a provenance row's actor without letting the label fail the request.
 *
 * The audit trail is a record of a decision already made: authorisation is
 * settled by the capability helpers before any row is written. An unrecognised
 * role string — a vocabulary entry added ahead of the database CHECK, or a
 * stale token — used to throw out of a working mutation and surface as a 500.
 * It now records as the least-privileged audience instead.
 */
export function toEventPlanAudienceRole(role: string): EventPlanAudienceRole {
  const parsed = EventPlanAudienceRoleSchema.safeParse(role);
  return parsed.success ? parsed.data : "client";
}

export const EVENT_PLAN_CHANGE_SURFACES = [
  "layout",
  "guest_count",
  "timings",
  "furniture",
  "suppliers",
  "accessibility",
  "service_notes",
  "pricing",
  "proposal",
  "evidence",
  "runtime_asset",
  "ops_tasks",
  "room_flip",
  "guest_flow",
  "lighting",
  "comments",
] as const;
export const EventPlanChangeSurfaceSchema = z.enum(EVENT_PLAN_CHANGE_SURFACES);
export type EventPlanChangeSurface = z.infer<typeof EventPlanChangeSurfaceSchema>;

export const EventPlanRiskLevelSchema = z.enum(["info", "attention", "blocker"]);
export type EventPlanRiskLevel = z.infer<typeof EventPlanRiskLevelSchema>;

export const EventPlanSourceKindSchema = z.enum([
  "event",
  "configuration",
  "proposal",
  "proposal_comment",
  "proposal_response",
  "ops_task",
  "ops_issue",
  "handoff_pack",
  "runtime_asset",
]);
export type EventPlanSourceKind = z.infer<typeof EventPlanSourceKindSchema>;

export const EventPlanNotificationSeveritySchema = z.enum(["info", "attention", "urgent"]);
export type EventPlanNotificationSeverity = z.infer<typeof EventPlanNotificationSeveritySchema>;

export const EventPlanSchema = z.object({
  eventId: EventIdSchema,
  configurationId: ConfigurationIdSchema.nullable(),
  proposalId: ProposalIdSchema.nullable(),
  quoteId: QuoteIdSchema.nullable(),
  handoffPackId: HandoffPackIdSchema.nullable(),
  currentSnapshotId: z.uuid().nullable(),
  runtimePackageId: z.uuid().nullable(),
  status: z.string().trim().min(1).max(60),
}).strict();
export type EventPlan = z.infer<typeof EventPlanSchema>;

export const PlanRevisionSchema = z.object({
  id: PlanRevisionIdSchema,
  eventId: EventIdSchema,
  configurationId: ConfigurationIdSchema.nullable(),
  proposalId: ProposalIdSchema.nullable(),
  handoffPackId: HandoffPackIdSchema.nullable(),
  sourceKind: EventPlanSourceKindSchema,
  sourceId: z.string().trim().min(1).max(160),
  revision: z.number().int().positive(),
  summary: z.string().trim().min(1).max(500),
  createdBy: UserIdSchema.nullable(),
  createdAt: z.iso.datetime(),
}).strict();
export type PlanRevision = z.infer<typeof PlanRevisionSchema>;

export const RuntimeAssetStateSchema = z.object({
  runtimePackageId: z.uuid().nullable(),
  venueSlug: z.string().trim().min(1).max(100),
  roomSlug: z.string().trim().min(1).max(100),
  displayName: z.string().trim().min(1).max(200),
  visualAssetType: z.enum(["spz", "sog", "splat", "ply", "ksplat", "mesh", "unknown"]),
  evidenceStatus: z.enum(["unverified", "machine_checked", "human_reviewed", "rejected"]),
  runtimeStatus: RuntimePackageStatusSchema.or(z.literal("staged/internal")),
  copy: z.string().trim().min(1).max(500),
}).strict();
export type RuntimeAssetState = z.infer<typeof RuntimeAssetStateSchema>;

export const ChangeFeedItemSchema = z.object({
  id: EventPlanChangeIdSchema,
  eventId: EventIdSchema,
  venueId: VenueIdSchema,
  configurationId: ConfigurationIdSchema.nullable(),
  proposalId: ProposalIdSchema.nullable(),
  handoffPackId: HandoffPackIdSchema.nullable(),
  actorUserId: UserIdSchema.nullable(),
  actorRole: EventPlanAudienceRoleSchema,
  actorLabel: z.string().trim().min(1).max(160),
  sourceKind: EventPlanSourceKindSchema,
  sourceId: z.string().trim().min(1).max(160),
  title: z.string().trim().min(1).max(180),
  summary: z.string().trim().min(1).max(1000),
  beforeSummary: z.string().trim().min(1).max(1000).nullable(),
  afterSummary: z.string().trim().min(1).max(1000).nullable(),
  affectedSurfaces: z.array(EventPlanChangeSurfaceSchema).min(1),
  audienceRoles: z.array(EventPlanAudienceRoleSchema).min(1),
  riskLevel: EventPlanRiskLevelSchema,
  requiresHallkeeperAcknowledgement: z.boolean(),
  createdAt: z.iso.datetime(),
}).strict();
export type ChangeFeedItem = z.infer<typeof ChangeFeedItemSchema>;

export const NotificationSchema = z.object({
  id: EventPlanNotificationIdSchema,
  changeId: EventPlanChangeIdSchema.nullable(),
  eventId: EventIdSchema.nullable(),
  venueId: VenueIdSchema.nullable(),
  audienceRole: EventPlanAudienceRoleSchema,
  recipientUserId: UserIdSchema.nullable(),
  title: z.string().trim().min(1).max(180),
  body: z.string().trim().min(1).max(1000),
  severity: EventPlanNotificationSeveritySchema,
  actionPath: z.string().trim().min(1).max(500).nullable(),
  createdAt: z.iso.datetime(),
  readAt: z.iso.datetime().nullable(),
}).strict();
export type Notification = z.infer<typeof NotificationSchema>;

export const NotificationListQuerySchema = z.object({
  status: z.enum(["all", "unread", "read"]).default("unread"),
  limit: z.coerce.number().int().min(1).max(100).default(20),
}).strict();
export type NotificationListQuery = z.infer<typeof NotificationListQuerySchema>;

export const ChangeFeedListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
}).strict();
export type ChangeFeedListQuery = z.infer<typeof ChangeFeedListQuerySchema>;

export const CreateHallkeeperAcknowledgementInputSchema = z.object({
  changeId: EventPlanChangeIdSchema,
  note: z.string().trim().min(1).max(1000).nullable().optional(),
}).strict();
export type CreateHallkeeperAcknowledgementInput = z.infer<
  typeof CreateHallkeeperAcknowledgementInputSchema
>;

export const HallkeeperAcknowledgementSchema = z.object({
  id: HallkeeperAcknowledgementIdSchema,
  changeId: EventPlanChangeIdSchema,
  eventId: EventIdSchema,
  acknowledgedBy: UserIdSchema,
  acknowledgedByRole: EventPlanAudienceRoleSchema,
  note: z.string().trim().min(1).max(1000).nullable(),
  createdAt: z.iso.datetime(),
}).strict();
export type HallkeeperAcknowledgement = z.infer<typeof HallkeeperAcknowledgementSchema>;

/**
 * The Day Board's one read of what waits for the floor: for each event asked
 * about, the changes to the plan itself (the event, its phases, its bookings
 * moved in the Diary) that need a hallkeeper's acknowledgement and that nobody
 * has acknowledged yet (the floor acknowledges as one, as the event-day board
 * does), and who last acknowledged one of them on the event. Proposal traffic
 * stays on the event-day board: nothing has changed on the floor until the
 * plan does.
 *
 * `from` and `to` are the board's day. With them, each event's changes are
 * those placed on that day and those with no place of their own (see
 * FloorChangeSchema's eventWide), so another day's changes never crowd this
 * day's out of the cap. Without them (a board from before the day was sent),
 * every waiting change of the event is read, as before.
 */
export const AwaitingAcknowledgementQuerySchema = z.object({
  eventIds: z.string().max(4000)
    .transform((value) => value.split(",").map((part) => part.trim()).filter((part) => part.length > 0))
    .pipe(z.array(EventIdSchema).min(1).max(100)),
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
}).strict()
  .refine((query) => (query.from === undefined) === (query.to === undefined), { message: "A board's day has both a from and a to", path: ["to"] })
  .refine((query) => query.from === undefined || query.to === undefined || Date.parse(query.from) < Date.parse(query.to), { message: "A board's day ends after it starts", path: ["to"] });
export type AwaitingAcknowledgementQuery = z.infer<typeof AwaitingAcknowledgementQuerySchema>;

/** At most this many waiting changes of one event in one read, newest first,
 *  so one busy event never crowds another's out of the board; the read says
 *  when an event had more (EventAwaitingAcknowledgementSchema's truncated). */
export const AWAITING_CHANGES_PER_EVENT = 50;

/**
 * The titles a booking moved in the Diary is recorded under
 * (api services/booking-move-feed.ts): a move, or a move back to where the
 * floor last knew it after the floor may have read of the move away.
 */
export const BOOKING_MOVE_TITLES = [
  "Times moved",
  "Room changed",
  "Room and times changed",
  "Back to the original hours",
  "Back to the original room",
  "Back to the original room and hours",
] as const;
export type BookingMoveTitle = (typeof BOOKING_MOVE_TITLES)[number];

/** A booking's place: its room and its exact hours, as instants. */
export const BookingMovePlaceSchema = z.object({
  spaceId: z.uuid(),
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
}).strict();
export type BookingMovePlace = z.infer<typeof BookingMovePlaceSchema>;

/**
 * A change as the floor reads it: the feed's change, and for a Diary move the
 * place it put the booking, so the board can tell when a move took a function
 * off the day it shows without reading the words.
 */
export const FloorChangeSchema = ChangeFeedItemSchema.extend({
  /** Where a Diary move put its booking; null for every other change. */
  movedTo: BookingMovePlaceSchema.nullable(),
  /**
   * The change has no place of its own on the board's day, so the board
   * shows it on every slot of its event: an edit to the event itself, or a
   * source no board places (a booking still an enquiry, a phase with no room
   * or no time, a phase the day's bookings do not hold, one since removed).
   * Absent from an API from before it was sent: the board then reads the
   * change as it did before (an edit to the event on every slot, anything
   * else on the slots that hold it).
   */
  eventWide: z.boolean().optional(),
}).strict();
export type FloorChange = z.infer<typeof FloorChangeSchema>;

export const EventAwaitingAcknowledgementSchema = z.object({
  eventId: EventIdSchema,
  /** Newest first, at most AWAITING_CHANGES_PER_EVENT. */
  changes: z.array(FloorChangeSchema),
  /**
   * More changes wait than `changes` holds: the newest are here, and the rest
   * come in as these are acknowledged. Absent from an API from before it was
   * sent, which is read as not known to be more.
   */
  truncated: z.boolean().optional(),
  lastAcknowledgement: z.object({
    at: z.iso.datetime(),
    by: z.string().trim().min(1).max(200),
    /** Who it was; null for this device's own acknowledgement before the server answers. */
    byUserId: UserIdSchema.nullable(),
  }).strict().nullable(),
}).strict();
export type EventAwaitingAcknowledgement = z.infer<typeof EventAwaitingAcknowledgementSchema>;

export const RecordEventPlanChangeInputSchema = z.object({
  eventId: EventIdSchema,
  venueId: VenueIdSchema,
  configurationId: ConfigurationIdSchema.nullable().optional(),
  proposalId: ProposalIdSchema.nullable().optional(),
  handoffPackId: HandoffPackIdSchema.nullable().optional(),
  actorUserId: UserIdSchema.nullable().optional(),
  actorRole: EventPlanAudienceRoleSchema,
  actorLabel: z.string().trim().min(1).max(160),
  sourceKind: EventPlanSourceKindSchema,
  sourceId: z.string().trim().min(1).max(160),
  title: z.string().trim().min(1).max(180),
  summary: z.string().trim().min(1).max(1000),
  beforeSummary: z.string().trim().min(1).max(1000).nullable().optional(),
  afterSummary: z.string().trim().min(1).max(1000).nullable().optional(),
  affectedSurfaces: z.array(EventPlanChangeSurfaceSchema).min(1),
  audienceRoles: z.array(EventPlanAudienceRoleSchema).min(1),
  /**
   * Which of the audience the bell rings for: all of them when left out, and
   * none when empty. The change itself keeps its whole audience either way.
   */
  noticeRoles: z.array(EventPlanAudienceRoleSchema).optional(),
  riskLevel: EventPlanRiskLevelSchema.default("attention"),
  requiresHallkeeperAcknowledgement: z.boolean().default(false),
  actionPath: z.string().trim().min(1).max(500).nullable().optional(),
  /**
   * A Diary move's places, kept as data so a later move is compared with them
   * by room id and instant, never by reading the words back: where the floor
   * last knew the booking (before the first move nobody has acknowledged),
   * where this move put it, and the run of unacknowledged moves it belongs to.
   */
  bookingMove: z.object({
    known: z.object({ spaceId: z.uuid(), startsAt: z.date(), endsAt: z.date() }).strict(),
    to: z.object({ spaceId: z.uuid(), startsAt: z.date(), endsAt: z.date() }).strict(),
    chainId: z.uuid(),
    /**
     * Whether the floor is told of the move. A move into the past is not
     * news to the floor: it is kept as history only, ringing no bell, so the
     * next move is still compared with the place the floor last knew.
     */
    told: z.boolean(),
  }).strict().optional(),
}).strict();
export type RecordEventPlanChangeInput = z.infer<typeof RecordEventPlanChangeInputSchema>;
