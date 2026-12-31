import { z } from "zod";
import { ConfigurationIdSchema } from "./configuration.js";
import { VenueIdSchema } from "./venue.js";
import { UserIdSchema } from "./user.js";
import { SpaceIdSchema } from "./space.js";
import { occasionKey, type EnquiryOccasionKey } from "./occasion.js";
import { EVENT_NUMBER_FIELDS, EventHeadcountSchema, EventNumbersSchema, EventNumbersSeenSchema, MOST_EVENT_GUESTS } from "./event-numbers.js";

// ---------------------------------------------------------------------------
// Event Phase Graph v0
//
// First-class event, phase, scenario, and layout-variant contracts. These are
// planning data contracts only. Density and staff-conflict fields intentionally
// fail closed as "not_checked" until a later Guest Flow Replay implementation
// can populate simulated outputs.
// ---------------------------------------------------------------------------

export const EVENT_STATUSES = [
  "draft",
  "proposed",
  "confirmed",
  "in_planning",
  "ready_for_ops",
  "executed",
  "closed",
  "cancelled",
  // Every option on the event went (released, lapsed or lost) and none was
  // confirmed: the event closed as lost business (the bind, migration 0090).
  // Kept as a record; ops views and revenue never show it. The rule that
  // sets it is deriveEventStatus in event-binding.ts.
  "lost",
] as const;

export const EventStatusSchema = z.enum(EVENT_STATUSES);
export type EventStatus = z.infer<typeof EventStatusSchema>;

export const EVENT_PHASE_TEMPLATE_KEYS = [
  "arrival",
  "ceremony",
  "room-flip",
  "dinner",
  "speeches",
  "bar-queue",
  "dancing",
  "breakdown",
  // The When ribbon's phase handles (goal 19 S6, D1) map onto these keys
  // without a key of their own: doors -> "arrival" (the guests' arrival, from
  // doors opening to the event going live), clear-down -> "breakdown" (shown
  // as "Clear-down"). Setup has NO key: the event_phases table carries a
  // CHECK constraint pinning template_key to this list, so the ribbon writes
  // setup as a key-less phase named "Setup" and finds it again by that name.
  // Widening the list is a migration, deliberately not taken in S6.
] as const;

export const EventPhaseTemplateKeySchema = z.enum(EVENT_PHASE_TEMPLATE_KEYS);
export type EventPhaseTemplateKey = z.infer<typeof EventPhaseTemplateKeySchema>;

export interface DefaultEventPhaseTemplateEntry {
  readonly key: EventPhaseTemplateKey;
  readonly label: string;
  readonly defaultDurationMinutes: number;
}

/** Every part an event can start with, in the order of a day, which is a wedding's. An event starts with those of its own occasion (defaultEventPhaseInputs). */
export const DEFAULT_EVENT_PHASE_TEMPLATE: readonly DefaultEventPhaseTemplateEntry[] = [
  { key: "arrival", label: "Arrival", defaultDurationMinutes: 30 },
  { key: "ceremony", label: "Ceremony", defaultDurationMinutes: 45 },
  { key: "room-flip", label: "Room Flip", defaultDurationMinutes: 45 },
  { key: "dinner", label: "Dinner", defaultDurationMinutes: 90 },
  { key: "speeches", label: "Speeches", defaultDurationMinutes: 30 },
  { key: "bar-queue", label: "Bar Queue", defaultDurationMinutes: 45 },
  { key: "dancing", label: "Dancing", defaultDurationMinutes: 90 },
  { key: "breakdown", label: "Breakdown", defaultDurationMinutes: 45 },
] as const;

/**
 * The parts each occasion starts with. Every one has "arrival" and "breakdown": the planner's ribbon and the setup
 * sheet's times find the doors and the clear-down by those two keys.
 */
const OCCASION_PHASES: Readonly<Record<EnquiryOccasionKey, readonly EventPhaseTemplateKey[]>> = {
  wedding: EVENT_PHASE_TEMPLATE_KEYS,
  ceremony: ["arrival", "ceremony", "breakdown"],
  dinner: ["arrival", "dinner", "speeches", "breakdown"],
  private: ["arrival", "dinner", "speeches", "dancing", "breakdown"],
  reception: ["arrival", "bar-queue", "breakdown"],
  conference: ["arrival", "breakdown"],
  corporate: ["arrival", "breakdown"],
  concert: ["arrival", "breakdown"],
  other: ["arrival", "breakdown"],
};

export const EventIdSchema = z.uuid();
export const EventPhaseIdSchema = z.uuid();
export const EventScenarioIdSchema = z.uuid();
export const LayoutVariantIdSchema = z.uuid();
export const EventConfigurationLinkIdSchema = z.uuid();
export const PhaseLayoutSnapshotIdSchema = z.uuid();

export type EventId = z.infer<typeof EventIdSchema>;
export type EventPhaseId = z.infer<typeof EventPhaseIdSchema>;
export type EventScenarioId = z.infer<typeof EventScenarioIdSchema>;
export type LayoutVariantId = z.infer<typeof LayoutVariantIdSchema>;
export type EventConfigurationLinkId = z.infer<typeof EventConfigurationLinkIdSchema>;
export type PhaseLayoutSnapshotId = z.infer<typeof PhaseLayoutSnapshotIdSchema>;

export const PhaseEvidencePlaceholderSchema = z.enum([
  "not_checked",
  "missing_inputs",
  "simulated",
  "current",
  "stale",
]);
export type PhaseEvidencePlaceholder = z.infer<typeof PhaseEvidencePlaceholderSchema>;

export const LayoutVariantStatusSchema = z.enum(["draft", "candidate", "approved", "archived"]);
export type LayoutVariantStatus = z.infer<typeof LayoutVariantStatusSchema>;

export const EventScenarioStatusSchema = z.enum(["draft", "ready_for_inputs", "queued", "completed", "stale", "cancelled"]);
export type EventScenarioStatus = z.infer<typeof EventScenarioStatusSchema>;

export const EventConfigurationLinkTypeSchema = z.enum([
  "source_configuration",
  "variant_configuration",
  "approved_snapshot_source",
]);
export type EventConfigurationLinkType = z.infer<typeof EventConfigurationLinkTypeSchema>;

export const PhaseLayoutSnapshotStatusSchema = z.enum(["draft", "frozen", "stale", "superseded"]);
export type PhaseLayoutSnapshotStatus = z.infer<typeof PhaseLayoutSnapshotStatusSchema>;

export const EventSchema = z.object({
  id: EventIdSchema,
  venueId: VenueIdSchema,
  createdBy: UserIdSchema.nullable(),
  // As stored, trimmed (a blank name reads as ""): events made before
  // eventNameFor named every new one can hold "". Screens show such an event
  // as eventDisplayName names it; refusing it here made the event's own
  // record, its phase graph and its event-day board unreadable, and with them
  // the API route that renames it (PATCH /events/:id; no screen yet). Writers
  // refuse an empty name (CreateEventSchema and UpdateEventSchema below).
  name: z.string().trim().max(200),
  eventType: z.string().trim().max(80).nullable(),
  status: EventStatusSchema,
  startsAt: z.iso.datetime().nullable(),
  endsAt: z.iso.datetime().nullable(),
  guestCount: z.number().int().nonnegative(),
  /** The event's three numbers (event-numbers.ts). Left out by an API from before they were written, and by a reading that does not carry them. */
  headcountGuaranteed: EventNumbersSchema.shape.headcountGuaranteed.optional(),
  headcountExpected: EventNumbersSchema.shape.headcountExpected.optional(),
  headcountSetFor: EventNumbersSchema.shape.headcountSetFor.optional(),
  clientName: z.string().trim().max(200).nullable(),
  notes: z.string().max(4000).nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type Event = z.infer<typeof EventSchema>;

export const EventPhaseSchema = z.object({
  id: EventPhaseIdSchema,
  eventId: EventIdSchema,
  spaceId: SpaceIdSchema.nullable(),
  templateKey: EventPhaseTemplateKeySchema.nullable(),
  name: z.string().trim().min(1).max(100),
  sortOrder: z.number().int().nonnegative(),
  startsAt: z.iso.datetime().nullable(),
  durationMinutes: z.number().int().nonnegative(),
  guestCount: z.number().int().nonnegative().nullable(),
  opsTasksCount: z.number().int().nonnegative(),
  reviewGatesCount: z.number().int().nonnegative(),
  densityStatus: PhaseEvidencePlaceholderSchema,
  densityLabel: z.string().trim().min(1).max(120),
  staffConflictsStatus: PhaseEvidencePlaceholderSchema,
  staffConflictsLabel: z.string().trim().min(1).max(120),
  notes: z.string().max(2000).nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type EventPhase = z.infer<typeof EventPhaseSchema>;

export const EventScenarioSchema = z.object({
  id: EventScenarioIdSchema,
  eventId: EventIdSchema,
  phaseId: EventPhaseIdSchema.nullable(),
  name: z.string().trim().min(1).max(160),
  status: EventScenarioStatusSchema,
  assumptions: z.record(z.string(), z.unknown()),
  seed: z.number().int().nonnegative().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type EventScenario = z.infer<typeof EventScenarioSchema>;

export const LayoutVariantSchema = z.object({
  id: LayoutVariantIdSchema,
  eventId: EventIdSchema,
  configurationId: ConfigurationIdSchema.nullable(),
  name: z.string().trim().min(1).max(160),
  status: LayoutVariantStatusSchema,
  guestCount: z.number().int().nonnegative().nullable(),
  notes: z.string().max(2000).nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type LayoutVariant = z.infer<typeof LayoutVariantSchema>;

export const EventConfigurationLinkSchema = z.object({
  id: EventConfigurationLinkIdSchema,
  eventId: EventIdSchema,
  configurationId: ConfigurationIdSchema,
  layoutVariantId: LayoutVariantIdSchema.nullable(),
  linkType: EventConfigurationLinkTypeSchema,
  createdAt: z.iso.datetime(),
});
export type EventConfigurationLink = z.infer<typeof EventConfigurationLinkSchema>;

export const PhaseLayoutSnapshotSchema = z.object({
  id: PhaseLayoutSnapshotIdSchema,
  eventPhaseId: EventPhaseIdSchema,
  layoutVariantId: LayoutVariantIdSchema.nullable(),
  configurationId: ConfigurationIdSchema.nullable(),
  snapshotHash: z.string().regex(/^[a-f0-9]{64}$/u).nullable(),
  status: PhaseLayoutSnapshotStatusSchema,
  objectCount: z.number().int().nonnegative(),
  guestCount: z.number().int().nonnegative().nullable(),
  payload: z.record(z.string(), z.unknown()).nullable(),
  createdAt: z.iso.datetime(),
  frozenAt: z.iso.datetime().nullable(),
});
export type PhaseLayoutSnapshot = z.infer<typeof PhaseLayoutSnapshotSchema>;

export const CreateEventSchema = z.object({
  venueId: VenueIdSchema,
  name: z.string().trim().min(1).max(200),
  eventType: z.string().trim().max(80).nullable().optional(),
  status: EventStatusSchema.default("draft"),
  startsAt: z.iso.datetime().nullable().optional(),
  endsAt: z.iso.datetime().nullable().optional(),
  guestCount: z.number().int().nonnegative().max(MOST_EVENT_GUESTS).default(0),
  clientName: z.string().trim().max(200).nullable().optional(),
  notes: z.string().max(4000).nullable().optional(),
});
export type CreateEvent = z.infer<typeof CreateEventSchema>;

export const UpdateEventSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  eventType: z.string().trim().max(80).nullable().optional(),
  status: EventStatusSchema.optional(),
  startsAt: z.iso.datetime().nullable().optional(),
  endsAt: z.iso.datetime().nullable().optional(),
  /** The guest count every desk shows: the same number as headcountExpected, 0 where that one is null. */
  guestCount: z.number().int().nonnegative().max(MOST_EVENT_GUESTS).optional(),
  headcountGuaranteed: EventHeadcountSchema.nullable().optional(),
  headcountExpected: EventHeadcountSchema.nullable().optional(),
  headcountSetFor: EventHeadcountSchema.nullable().optional(),
  /** What the person saw of exactly the three numbers this changes; of a guest count, under headcountExpected. */
  seen: EventNumbersSeenSchema.optional(),
  clientName: z.string().trim().max(200).nullable().optional(),
  notes: z.string().max(4000).nullable().optional(),
}).superRefine((value, ctx) => {
  if (value.guestCount !== undefined && value.headcountExpected !== undefined && value.guestCount !== (value.headcountExpected ?? 0)) {
    ctx.addIssue({ code: "custom", path: ["headcountExpected"], message: "The guest count and the expected number are one number." });
  }
  const seen = value.seen;
  const changes = { ...value, headcountExpected: value.headcountExpected === undefined ? value.guestCount : value.headcountExpected };
  if (seen !== undefined && EVENT_NUMBER_FIELDS.some((field) => (seen[field] === undefined) !== (changes[field] === undefined))) {
    ctx.addIssue({ code: "custom", path: ["seen"], message: "Say what was seen of exactly the numbers this changes." });
  }
});
export type UpdateEvent = z.infer<typeof UpdateEventSchema>;

export const CreateEventPhaseSchema = z.object({
  templateKey: EventPhaseTemplateKeySchema.nullable().optional(),
  spaceId: SpaceIdSchema.nullable().optional(),
  name: z.string().trim().min(1).max(100),
  startsAt: z.iso.datetime().nullable().optional(),
  durationMinutes: z.number().int().nonnegative().default(30),
  guestCount: z.number().int().nonnegative().nullable().optional(),
  opsTasksCount: z.number().int().nonnegative().default(0),
  reviewGatesCount: z.number().int().nonnegative().default(0),
  notes: z.string().max(2000).nullable().optional(),
});
export type CreateEventPhase = z.infer<typeof CreateEventPhaseSchema>;

export const UpdateEventPhaseSchema = z.object({
  spaceId: SpaceIdSchema.nullable().optional(),
  name: z.string().trim().min(1).max(100).optional(),
  startsAt: z.iso.datetime().nullable().optional(),
  durationMinutes: z.number().int().nonnegative().optional(),
  guestCount: z.number().int().nonnegative().nullable().optional(),
  opsTasksCount: z.number().int().nonnegative().optional(),
  reviewGatesCount: z.number().int().nonnegative().optional(),
  densityStatus: PhaseEvidencePlaceholderSchema.optional(),
  densityLabel: z.string().trim().min(1).max(120).optional(),
  staffConflictsStatus: PhaseEvidencePlaceholderSchema.optional(),
  staffConflictsLabel: z.string().trim().min(1).max(120).optional(),
  notes: z.string().max(2000).nullable().optional(),
});
export type UpdateEventPhase = z.infer<typeof UpdateEventPhaseSchema>;

// A marker move on the When ribbon, saved whole or not at all
// (POST /events/:id/phase-moves). The move names the booking it was planned
// from, as the planner's copy held it: a booking since moved, re-roomed or
// released refuses the whole move, since its phases may have gone with it or
// may never have had a time to go with. Each phase the move changes names what
// the planner's copy held before it, so a phase someone else has changed since
// refuses the move instead of being written over. On an event the product
// made, the only phase a move makes is the key-less Setup of a booking that
// has none.

/** The most phases one move changes: the ribbon's three (Setup, Arrival, Clear-down). */
export const EVENT_PHASE_MOVE_MAX_CHANGES = 3;

/** The largest whole number a phase's integer columns hold (PostgreSQL's
 *  integer). A move asking for more is refused by name, not answered with a
 *  server error. */
export const EVENT_PHASE_MOVE_MAX_NUMBER = 2_147_483_647;

const MoveCountSchema = z.number().int().nonnegative().max(EVENT_PHASE_MOVE_MAX_NUMBER);

/** A text the database can keep: PostgreSQL's text holds no NUL character. */
const noNul = (value: string): boolean => !value.includes("\u0000");

/** The booking a move was planned from, as the planner's copy held it. */
export const EventPhaseMoveBookingSchema = z.object({
  id: z.uuid(),
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
  spaceId: SpaceIdSchema,
}).strict();
export type EventPhaseMoveBooking = z.infer<typeof EventPhaseMoveBookingSchema>;

/** A booking's room and span, in milliseconds. */
export interface BookingSpan {
  readonly spaceId: string;
  readonly startMs: number;
  readonly endMs: number;
}

/** A phase's room (none: null) and span, in milliseconds. */
export interface PhaseSpan {
  readonly spaceId: string | null;
  readonly startMs: number;
  readonly endMs: number;
}

/**
 * Whether a booking holds a phase: the phase is in the booking's room or in
 * none, and shares time with it, some length inside it or, for a phase of no
 * length, a place in it, edges included. The ribbon and the move route decide
 * by this one rule which booking a phase belongs to.
 */
export function bookingHoldsPhase(booking: BookingSpan, phase: PhaseSpan): boolean {
  if (phase.spaceId !== null && phase.spaceId !== booking.spaceId) return false;
  if (phase.endMs > phase.startMs) return phase.startMs < booking.endMs && phase.endMs > booking.startMs;
  return phase.startMs >= booking.startMs && phase.startMs <= booking.endMs;
}

/** A phase's time and room as the planner's copy held them. */
export const EventPhasePlacementSchema = z.object({
  startsAt: z.iso.datetime().nullable(),
  durationMinutes: MoveCountSchema,
  spaceId: SpaceIdSchema.nullable(),
}).strict();
export type EventPhasePlacement = z.infer<typeof EventPhasePlacementSchema>;

export const EventPhaseMoveChangeSchema = z.object({
  phaseId: EventPhaseIdSchema,
  before: EventPhasePlacementSchema,
  /** What the move writes: always a time; the room the phase then holds. */
  write: z.object({
    startsAt: z.iso.datetime(),
    durationMinutes: MoveCountSchema,
    spaceId: SpaceIdSchema.nullable(),
  }).strict(),
}).strict();
export type EventPhaseMoveChange = z.infer<typeof EventPhaseMoveChangeSchema>;

/** The phase a move makes: a new phase as the event's own create takes it,
 *  held to what the database can keep, and refusing a key it does not know. */
export const EventPhaseMoveCreateSchema = CreateEventPhaseSchema.extend({
  name: z.string().trim().min(1).max(100).refine(noNul, { message: "A phase name holds no NUL character" }),
  durationMinutes: MoveCountSchema.default(30),
  guestCount: MoveCountSchema.nullable().optional(),
  opsTasksCount: MoveCountSchema.default(0),
  reviewGatesCount: MoveCountSchema.default(0),
  notes: z.string().max(2000).refine(noNul, { message: "Phase notes hold no NUL character" }).nullable().optional(),
}).strict();
export type EventPhaseMoveCreate = z.infer<typeof EventPhaseMoveCreateSchema>;

export const EventPhaseMoveSchema = z.object({
  booking: EventPhaseMoveBookingSchema,
  changes: z.array(EventPhaseMoveChangeSchema).max(EVENT_PHASE_MOVE_MAX_CHANGES),
  create: EventPhaseMoveCreateSchema.optional(),
}).strict()
  .refine((move) => move.changes.length > 0 || move.create !== undefined, {
    message: "A move changes or makes at least one phase",
    path: ["changes"],
  })
  .refine((move) => new Set(move.changes.map((change) => change.phaseId)).size === move.changes.length, {
    message: "A phase is named once in a move",
    path: ["changes"],
  });
export type EventPhaseMove = z.infer<typeof EventPhaseMoveSchema>;

/** The move's answer: every phase of the event as saved. */
export const EventPhaseMoveResultSchema = z.object({
  phases: z.array(EventPhaseSchema),
});
export type EventPhaseMoveResult = z.infer<typeof EventPhaseMoveResultSchema>;

/** Why a move wrote nothing though it was well formed: the booking it was
 *  planned from no longer stands as the planner's copy held it; a phase it
 *  names no longer reads as that copy held it; the phase it would make already
 *  exists; or a phase it changes is held by another live booking of the event,
 *  not the one it names. Each answer carries the event's phases as they stand,
 *  so the page can show them without another read. */
export const EVENT_PHASE_MOVE_REFUSAL_CODES = [
  "EVENT_BOOKING_MOVED",
  "EVENT_PHASES_CHANGED",
  "EVENT_PHASE_EXISTS",
  "EVENT_PHASE_OTHER_BOOKING",
] as const;
export const EventPhaseMoveRefusalSchema = z.object({
  error: z.string(),
  code: z.enum(EVENT_PHASE_MOVE_REFUSAL_CODES),
  details: z.object({ phases: z.array(EventPhaseSchema) }),
});
export type EventPhaseMoveRefusal = z.infer<typeof EventPhaseMoveRefusalSchema>;

export const CreateEventScenarioSchema = z.object({
  phaseId: EventPhaseIdSchema.nullable().optional(),
  name: z.string().trim().min(1).max(160),
  status: EventScenarioStatusSchema.default("draft"),
  assumptions: z.record(z.string(), z.unknown()).default({}),
  seed: z.number().int().nonnegative().nullable().optional(),
});
export type CreateEventScenario = z.infer<typeof CreateEventScenarioSchema>;

export const CreateLayoutVariantSchema = z.object({
  configurationId: ConfigurationIdSchema.nullable().optional(),
  name: z.string().trim().min(1).max(160),
  status: LayoutVariantStatusSchema.default("draft"),
  guestCount: z.number().int().nonnegative().nullable().optional(),
  notes: z.string().max(2000).nullable().optional(),
});
export type CreateLayoutVariant = z.infer<typeof CreateLayoutVariantSchema>;

// The planner corridor (an event link opened on a saved layout) binds the two
// with an explicit link row so Ops compilation can attach a handoff pack to the
// event. "source_configuration" is the corridor's own intent; a named variant
// still writes "variant_configuration" from the layout-variant route.
export const CreateEventConfigurationLinkSchema = z.object({
  configurationId: ConfigurationIdSchema,
  linkType: EventConfigurationLinkTypeSchema.default("source_configuration"),
}).strict();
export type CreateEventConfigurationLink = z.infer<typeof CreateEventConfigurationLinkSchema>;

export const EventPhaseGraphSchema = z.object({
  event: EventSchema,
  phases: z.array(EventPhaseSchema),
  scenarios: z.array(EventScenarioSchema),
  layoutVariants: z.array(LayoutVariantSchema),
  configurationLinks: z.array(EventConfigurationLinkSchema),
  phaseLayoutSnapshots: z.array(PhaseLayoutSnapshotSchema),
});
export type EventPhaseGraph = z.infer<typeof EventPhaseGraphSchema>;

/** The parts a new event starts with, by its occasion. One the venue does not name, or none, starts as "other" does: no part is made up for it. */
export function defaultEventPhaseInputs(occasion: string | null | undefined): readonly CreateEventPhase[] {
  const parts = OCCASION_PHASES[occasionKey(occasion) ?? "other"];
  return DEFAULT_EVENT_PHASE_TEMPLATE.filter((entry) => parts.includes(entry.key)).map((entry) => ({
    templateKey: entry.key,
    name: entry.label,
    durationMinutes: entry.defaultDurationMinutes,
    guestCount: null,
    opsTasksCount: 0,
    reviewGatesCount: 0,
    notes: null,
  }));
}
