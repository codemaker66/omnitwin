import { z } from "zod";
import { BookingIdSchema } from "./booking.js";
import { CanonicalJsonValueSchema, sha256Hex, stableCanonicalJson } from "./canonical-layout-snapshot.js";
import { ConfigurationIdSchema } from "./configuration.js";
import { EventIdSchema, EventPhaseIdSchema, EventStatusSchema } from "./event-phase-graph.js";
import { SpaceIdSchema } from "./space.js";
import { TimezoneSchema, VenueIdSchema } from "./venue.js";
import { InventoryIdSchema, InventoryQuantitySchema } from "./venue-inventory.js";

// ---------------------------------------------------------------------------
// One event's planning context: GET /events/:eventId/planning-context.
//
// For one event, in one read: the venue and its time zone, the event, its
// booked rooms (holds and confirmed bookings) with their start and end, its
// phases, and, for those who may read the venue's stock today (the venue's
// own people and a platform administrator), the venue's holdings and, for the
// venue's administrators and managers, what remains of each item while the
// event occupies its rooms. The client's side (a client or a legacy planner)
// is shown no stock. Everything is read in one database snapshot. The read
// writes nothing.
//
// Values keep their meaning: null is unknown or not shown, [] is no rows, and
// 0 is a known zero. `withheld` names what this reader is not shown, so a null
// stock never has to be guessed at; `unavailable` names what this reader may
// see but could not be given this time. `digest` is the SHA-256 of the canonical
// JSON of `{ withheld, data }`: a reader that compares two digests learns
// whether anything in the answer changed, a removed phase or booking included,
// or whether it is now shown more or less than before. The venue, the event,
// each booked room and each phase carry their last-change time (`updatedAt`),
// which is part of the answer: a save that stamps it moves the digest even
// when it changed nothing else that is sent, such as a note on a booking. A
// moved digest therefore means "read again", not "the times or the stock
// changed". The server's time and the reason a part is unavailable are outside
// it. Instants are UTC; the venue's IANA time zone turns them into wall times.
//
// Never in the answer: another event's or another commitment's identity, the
// assessment's sources, issues or remedies, who changed what, guests, notes,
// prices, the guaranteed, expected and set-for headcounts (no read serves them
// today), or a hold's place on the option ladder for a reader outside the
// venue.
// ---------------------------------------------------------------------------

export const EVENT_PLANNING_CONTEXT_ENVELOPE = "event-context.v1";
/** The one refusal code for this read: a missing event, another venue's event,
 *  an event this reader has no link to and an unlinked layout all answer 404
 *  with this code. A 404 without it came from somewhere else (a server that
 *  does not have this route), never from this read. */
export const EVENT_PLANNING_CONTEXT_NOT_FOUND = "EVENT_CONTEXT_NOT_FOUND";
export const EVENT_PLANNING_CONTEXT_WITHHELD = ["rank", "stock", "assessments"] as const;
export const EventPlanningContextWithheldSchema = z.enum(EVENT_PLANNING_CONTEXT_WITHHELD);
export type EventPlanningContextWithheld = z.infer<typeof EventPlanningContextWithheldSchema>;
/** Why the stock assessments are missing from an answer whose reader may see
 *  them: the venue's stock assessment refused to assess, because the venue has
 *  more source records than it verifies, or because a stored reservation scope
 *  does not add up. The rest of the answer is unaffected. */
export const EVENT_PLANNING_CONTEXT_UNAVAILABLE_CODES = ["INVENTORY_SOURCE_LIMIT", "INVENTORY_SCOPE_INTEGRITY"] as const;
/** A part this reader may see that could not be given this time. Kept apart
 *  from `withheld`, which means "not shown to this reader". */
export const EventPlanningContextUnavailableSchema = z.object({
  part: z.literal("assessments"),
  code: z.enum(EVENT_PLANNING_CONTEXT_UNAVAILABLE_CODES),
}).strict();
export type EventPlanningContextUnavailable = z.infer<typeof EventPlanningContextUnavailableSchema>;

const Instant = z.iso.datetime();
const Digest = z.string().regex(/^[a-f0-9]{64}$/u);
const SignedQuantity = z.number().int().min(-Number.MAX_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER);

function ordered(window: { startsAt: string; endsAt: string }): boolean {
  return Date.parse(window.startsAt) < Date.parse(window.endsAt);
}

/** A room by the identity a plan maps it with: its id, its slug within the
 *  venue, and the name people know it by. */
export const EventPlanningRoomSchema = z.object({
  id: SpaceIdSchema,
  slug: z.string().min(1).max(100),
  name: z.string().trim().min(1).max(200),
}).strict();

const SlotFields = {
  bookingId: BookingIdSchema,
  room: EventPlanningRoomSchema,
  startsAt: Instant,
  endsAt: Instant,
  updatedAt: Instant,
};

/** A booked room: a hold (pencilled) or ink (confirmed). The hold's place on
 *  the option ladder and its joint flag are the house's to see; for any other
 *  reader both are null and `withheld` names "rank". */
export const EventPlanningSlotSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("hold"), ...SlotFields,
    rank: z.number().int().positive().nullable(), jointFlag: z.boolean().nullable() }).strict(),
  z.object({ kind: z.literal("ink"), ...SlotFields, rank: z.null(), jointFlag: z.null() }).strict(),
]).refine(ordered, { message: "A booked room ends after it starts", path: ["endsAt"] });
export type EventPlanningSlot = z.infer<typeof EventPlanningSlotSchema>;

/** A phase as the event keeps it. Set-up is the key-less phase named "Setup"
 *  and clear-down the `breakdown` template key; neither is a booked time of
 *  its own. An unscheduled phase has null start and end. */
export const EventPlanningPhaseSchema = z.object({
  id: EventPhaseIdSchema,
  room: EventPlanningRoomSchema.nullable(),
  name: z.string().trim().min(1).max(100),
  templateKey: z.string().min(1).max(40).nullable(),
  startsAt: Instant.nullable(),
  endsAt: Instant.nullable(),
  durationMinutes: z.number().int().nonnegative(),
  updatedAt: Instant,
}).strict().superRefine((phase, context) => {
  const expectedEnd = phase.startsAt === null ? null
    : new Date(Date.parse(phase.startsAt) + phase.durationMinutes * 60_000).toISOString();
  if (phase.endsAt !== expectedEnd) {
    context.addIssue({ code: "custom", path: ["endsAt"], message: "A phase ends its duration after it starts, or is unscheduled" });
  }
});
export type EventPlanningPhase = z.infer<typeof EventPlanningPhaseSchema>;

/** What the venue owns of one catalogue item, by its stock record's revision. */
export const EventPlanningHoldingSchema = z.object({
  assetDefinitionId: InventoryIdSchema,
  revision: InventoryQuantitySchema,
  ownedQuantity: InventoryQuantitySchema,
}).strict();

/** One stretch of time with constant figures. `ownQuantity` is what this
 *  event's approved reservations take; `remainingQuantity` is usable stock
 *  less every approved reservation in the stretch, signed: below zero is a
 *  shortage, never clamped. A hold or a layout not yet approved takes none. */
export const EventPlanningStockSegmentSchema = z.object({
  startsAt: Instant,
  endsAt: Instant,
  totalQuantity: InventoryQuantitySchema,
  usableQuantity: InventoryQuantitySchema,
  ownQuantity: InventoryQuantitySchema,
  remainingQuantity: SignedQuantity,
  shortageQuantity: InventoryQuantitySchema,
}).strict().superRefine((segment, context) => {
  if (!ordered(segment) || segment.usableQuantity > segment.totalQuantity
    || segment.shortageQuantity !== Math.max(0, -segment.remainingQuantity)) {
    context.addIssue({ code: "custom", message: "Stock figures for a stretch are inconsistent" });
  }
});

export const EventPlanningStockItemSchema = z.object({
  assetDefinitionId: InventoryIdSchema,
  stockRevision: InventoryQuantitySchema.nullable(),
  /** Why there are no figures: the venue has not recorded this item's stock,
   *  or the stretch has begun (stock is assessed forward from now only). */
  unavailableReason: z.enum(["stock_unrecorded", "historical_unsupported"]).nullable(),
  segments: z.array(EventPlanningStockSegmentSchema).min(1).nullable(),
}).strict().superRefine((item, context) => {
  if ((item.segments === null) === (item.unavailableReason === null)) {
    context.addIssue({ code: "custom", message: "An item has figures or a reason it has none, never both" });
  }
});

/** One window of the event's occupied time. Windows are the event's booked
 *  rooms and timed phases, merged, cut into stretches of at most 31 days, and
 *  cut once more where the event is under way: at the first start or end of
 *  one of its bookings or phases still ahead, or, where none is ahead, at the
 *  next whole hour UTC, so the part already begun is labelled and the rest is
 *  still assessed. The cut moves only when that point is passed. */
export const EventPlanningAssessmentSchema = z.object({
  window: z.object({ startsAt: Instant, endsAt: Instant }).strict().refine(ordered, { message: "A window ends after it starts" }),
  coverage: z.enum(["complete", "partial", "historical_unsupported"]),
  /** Counts cover placed catalogue objects in verified frozen layouts only. */
  demandScope: z.literal("frozen_placed_catalogue_objects_only"),
  assessmentDigest: Digest,
  items: z.array(EventPlanningStockItemSchema),
}).strict();
export type EventPlanningAssessment = z.infer<typeof EventPlanningAssessmentSchema>;

export const EventPlanningStockSchema = z.object({
  holdings: z.array(EventPlanningHoldingSchema),
  /** Null when this reader may not see assessments (`withheld` says so), or
   *  when they could not be made this time (`unavailable` says so). */
  assessments: z.array(EventPlanningAssessmentSchema).nullable(),
}).strict();

export const EventPlanningContextDataSchema = z.object({
  venue: z.object({
    id: VenueIdSchema,
    slug: z.string().min(1).max(100),
    name: z.string().trim().min(1).max(200),
    timezone: TimezoneSchema,
    updatedAt: Instant,
  }).strict(),
  event: z.object({
    id: EventIdSchema,
    venueId: VenueIdSchema,
    // As stored, trimmed: an untitled event's name reads as "" (see
    // ClientEventScheduleSchema).
    name: z.string().trim().max(200),
    eventType: z.string().trim().max(80).nullable(),
    status: EventStatusSchema,
    startsAt: Instant.nullable(),
    endsAt: Instant.nullable(),
    /** The working guest count, null when nobody has stated one: the stored
     *  count defaults to 0, so 0 is read as not stated. It is the only
     *  headcount in the answer. */
    guestCount: z.number().int().positive().nullable(),
    updatedAt: Instant,
  }).strict(),
  slots: z.array(EventPlanningSlotSchema),
  phases: z.array(EventPlanningPhaseSchema),
  stock: EventPlanningStockSchema.nullable(),
}).strict().superRefine((data, context) => {
  if (data.event.venueId !== data.venue.id) {
    context.addIssue({ code: "custom", path: ["venue", "id"], message: "The venue must be the event's own" });
  }
  for (const [key, ids] of [["slots", data.slots.map((slot) => slot.bookingId)], ["phases", data.phases.map((phase) => phase.id)]] as const) {
    if (new Set(ids).size !== ids.length) context.addIssue({ code: "custom", path: [key], message: "Identities must be unique" });
  }
});
export type EventPlanningContextData = z.infer<typeof EventPlanningContextDataSchema>;

/** SHA-256 of the canonical JSON of `{ withheld, data }`: keys sorted, numbers
 *  as JavaScript writes them, no domain prefix. What is withheld is covered, so
 *  equal data sent to two readers who are shown different parts has two
 *  digests. The bridge recomputes it. */
export function eventPlanningContextDigest(
  data: EventPlanningContextData,
  withheld: readonly EventPlanningContextWithheld[],
): string {
  return sha256Hex(stableCanonicalJson(CanonicalJsonValueSchema.parse({ withheld: [...withheld], data })));
}

export const EventPlanningContextSchema = z.object({
  envelope: z.literal(EVENT_PLANNING_CONTEXT_ENVELOPE),
  serverNow: Instant,
  digest: Digest,
  withheld: z.array(EventPlanningContextWithheldSchema),
  /** Empty unless something this reader may see could not be given. */
  unavailable: z.array(EventPlanningContextUnavailableSchema).max(1),
  data: EventPlanningContextDataSchema,
}).strict().superRefine((answer, context) => {
  const withheld = new Set(answer.withheld);
  const canonicalOrder = EVENT_PLANNING_CONTEXT_WITHHELD.filter((part) => withheld.has(part));
  if (withheld.size !== answer.withheld.length || canonicalOrder.some((part, index) => answer.withheld[index] !== part)) {
    context.addIssue({ code: "custom", path: ["withheld"], message: "Withheld parts are named once, in order" });
  }
  if (answer.digest !== eventPlanningContextDigest(answer.data, answer.withheld)) {
    context.addIssue({ code: "custom", path: ["digest"], message: "The digest must be the answer's own" });
  }
  const stock = answer.data.stock;
  const unassessed = answer.unavailable.length > 0;
  if ((stock === null) !== withheld.has("stock")
    || (withheld.has("stock") && !withheld.has("assessments"))
    || (stock !== null && (stock.assessments === null) !== (withheld.has("assessments") || unassessed))) {
    context.addIssue({ code: "custom", path: ["withheld"], message: "Withheld stock is null, and only withheld stock is" });
  }
  if (unassessed && withheld.has("assessments")) {
    context.addIssue({ code: "custom", path: ["unavailable"], message: "A part is withheld or unavailable, never both" });
  }
  if (withheld.has("rank") && answer.data.slots.some((slot) => slot.rank !== null || slot.jointFlag !== null)) {
    context.addIssue({ code: "custom", path: ["data", "slots"], message: "A withheld rank is never sent" });
  }
});
export type EventPlanningContext = z.infer<typeof EventPlanningContextSchema>;

/** The route's body: the answer under `data`, the shape the API's reads
 *  answer in. */
export const EventPlanningContextResponseSchema = z.object({ data: EventPlanningContextSchema }).strict();
export type EventPlanningContextResponse = z.infer<typeof EventPlanningContextResponseSchema>;

export const EventPlanningContextQuerySchema = z.object({
  configurationId: ConfigurationIdSchema.optional(),
}).strict();
export type EventPlanningContextQuery = z.infer<typeof EventPlanningContextQuerySchema>;
