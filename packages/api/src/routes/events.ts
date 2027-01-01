import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import {
  CreateEventPhaseSchema,
  CreateEventScenarioSchema,
  CreateEventSchema,
  CreateEventConfigurationLinkSchema,
  CreateLayoutVariantSchema,
  EventConfigurationLinkSchema,
  EventPhaseGraphSchema,
  EventPhaseMoveSchema,
  EventPhaseSchema,
  EventScenarioSchema,
  toEventPlanAudienceRole,
  EventSchema,
  LayoutVariantSchema,
  PhaseLayoutSnapshotSchema,
  PlatformRoleSchema,
  UpdateEventPhaseSchema,
  UpdateEventSchema,
  bookingHoldsPhase,
  defaultEventPhaseInputs,
  eventNumbersOf,
  type BookingSpan,
  type CreateEventPhase,
  type Event,
  type EventConfigurationLink,
  type EventPhase,
  type EventPhaseGraph,
  type EventPhaseMoveBooking,
  type EventPhaseMoveChange,
  type EventPhaseMoveRefusal,
  type EventPhasePlacement,
  type EventPlanChangeSurface,
  type PhaseSpan,
  type EventScenario,
  type LayoutVariant,
  type PhaseLayoutSnapshot,
} from "@omnitwin/types";
import { z } from "zod";
import {
  bookings,
  configurations,
  eventConfigurationLinks,
  eventPhases,
  eventScenarios,
  events,
  layoutVariants,
  phaseLayoutSnapshots,
  spaces,
  users,
} from "../db/schema.js";
import type { Database } from "../db/client.js";
import { oneAfterAnother } from "../db/one-after-another.js";
import { reportFailureAfterWrite } from "../observability/report-failure.js";
import { authenticate } from "../middleware/auth.js";
import { canAccessInternalEvent, canAccessResource, canManageVenue, canWriteEvents, isEventWriteRole } from "../utils/query.js";
import { recordEventPlanChange } from "../services/event-plan-lifecycle.js";
import { updateEventCore } from "../services/event-mutations.js";
import { readEventNumbers } from "../services/event-numbers.js";
import { lockLiveRoom } from "../services/room-liveness.js";
import { VENUE_NOT_FOUND, venueStands } from "../services/venue-stands.js";
import { lockConflictOf, RETRY_ANSWER, sqlStateOf } from "../utils/sql-state.js";
import { besideTheRequest } from "../db/connection-wait.js";

type EventRow = typeof events.$inferSelect;
type EventPhaseRow = typeof eventPhases.$inferSelect;
type EventScenarioRow = typeof eventScenarios.$inferSelect;
type LayoutVariantRow = typeof layoutVariants.$inferSelect;
type EventConfigurationLinkRow = typeof eventConfigurationLinks.$inferSelect;
type PhaseLayoutSnapshotRow = typeof phaseLayoutSnapshots.$inferSelect;

const IdParam = z.object({ id: z.uuid() });
const EventIdParam = z.object({ id: z.uuid() });

function validationError(reply: FastifyReply, details: unknown): FastifyReply {
  return reply.status(400).send({
    error: "Validation failed",
    code: "VALIDATION_ERROR",
    details,
  });
}

/**
 * Would an event↔configuration link hand the configuration's OWNER a view of
 * the event? Mirrors the participation test in
 * services/client-event-schedule.ts, which admits only a client or planner who
 * does not already manage the venue. An unreadable platform role is treated as
 * "none", so an unexpected value refuses the link rather than widening it.
 */
function grantsCustomerParticipation(
  owner: { readonly role: string; readonly venueId: string | null; readonly platformRole: string },
  venueId: string,
): boolean {
  if (owner.role !== "client" && owner.role !== "planner") return false;
  const platformRole = PlatformRoleSchema.safeParse(owner.platformRole);
  return !canManageVenue(
    { role: owner.role, venueId: owner.venueId, platformRole: platformRole.success ? platformRole.data : "none" },
    venueId,
  );
}

type EventLinkTransaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

type LinkableLayout =
  | { readonly ok: true; readonly id: string }
  | { readonly ok: false; readonly status: 403 | 404 | 409; readonly body: { readonly error: string; readonly code: string } };

/** The event a layout is about to be linked to, held before the layout: the
 *  link's foreign key takes the event anyway, and taking it first keeps the
 *  house order (event, then layout), as the phase freeze does
 *  (phase-layout-snapshots.ts) and as an erasure does (people-erasure.ts).
 *  The other way round, a link and an erasure each wait for the other. */
async function holdEventForLink(tx: EventLinkTransaction, eventId: string): Promise<void> {
  await tx.select({ id: events.id }).from(events).where(eq(events.id, eventId)).for("key share");
}

/**
 * May this layout be linked to the event? Both link routes ask, inside the
 * transaction that writes the link. The layout's row is read under a share
 * lock: a claim (routes/claim-config.ts) locks the same row for update and
 * refuses a layout with an event link, so a claim and a link never both pass
 * on a stale read; whichever comes second waits and sees the other's result.
 * A layout owned by a client account is refused, because owning a linked
 * layout is what admits a client to the event (grantsCustomerParticipation).
 */
async function lockLinkableLayout(
  tx: EventLinkTransaction,
  user: FastifyRequest["user"],
  configurationId: string,
  eventVenueId: string,
  venueMismatchError: string,
): Promise<LinkableLayout> {
  const [config] = await tx.select({ id: configurations.id, userId: configurations.userId, venueId: configurations.venueId })
    .from(configurations)
    .where(and(eq(configurations.id, configurationId), isNull(configurations.deletedAt)))
    .limit(1)
    .for("share");
  if (config === undefined) return { ok: false, status: 404, body: { error: "Configuration not found", code: "NOT_FOUND" } };
  if (!canAccessResource(user, config.userId, config.venueId)) {
    return { ok: false, status: 403, body: { error: "Insufficient permissions", code: "FORBIDDEN" } };
  }
  if (config.venueId !== eventVenueId) {
    return { ok: false, status: 409, body: { error: venueMismatchError, code: "CONFIGURATION_VENUE_MISMATCH" } };
  }
  if (config.userId !== null) {
    const [owner] = await tx.select({ role: users.role, venueId: users.venueId, platformRole: users.platformRole })
      .from(users).where(eq(users.id, config.userId)).limit(1);
    if (owner !== undefined && grantsCustomerParticipation(owner, eventVenueId)) {
      return { ok: false, status: 409, body: {
        error: "This layout belongs to a client account, and linking it would give that client access to the event schedule",
        code: "CONFIGURATION_OWNER_IS_CUSTOMER",
      } };
    }
  }
  return { ok: true, id: config.id };
}

function toIso(value: Date): string {
  return value.toISOString();
}

function toIsoOrNull(value: Date | null): string | null {
  return value === null ? null : value.toISOString();
}

function dateOrNull(value: string | null | undefined): Date | null {
  return value === undefined || value === null ? null : new Date(value);
}

function serializeEvent(row: EventRow): Event {
  return EventSchema.parse({
    id: row.id,
    venueId: row.venueId,
    createdBy: row.createdBy,
    name: row.name,
    eventType: row.eventType,
    status: row.status,
    startsAt: toIsoOrNull(row.startsAt),
    endsAt: toIsoOrNull(row.endsAt),
    guestCount: row.guestCount,
    ...eventNumbersOf(row),
    clientName: row.clientName,
    notes: row.notes,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  });
}

function serializePhase(row: EventPhaseRow): EventPhase {
  return EventPhaseSchema.parse({
    id: row.id,
    eventId: row.eventId,
    spaceId: row.spaceId,
    templateKey: row.templateKey,
    name: row.name,
    sortOrder: row.sortOrder,
    startsAt: toIsoOrNull(row.startsAt),
    durationMinutes: row.durationMinutes,
    guestCount: row.guestCount,
    opsTasksCount: row.opsTasksCount,
    reviewGatesCount: row.reviewGatesCount,
    densityStatus: row.densityStatus,
    densityLabel: row.densityLabel,
    staffConflictsStatus: row.staffConflictsStatus,
    staffConflictsLabel: row.staffConflictsLabel,
    notes: row.notes,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  });
}

function serializeScenario(row: EventScenarioRow): EventScenario {
  return EventScenarioSchema.parse({
    id: row.id,
    eventId: row.eventId,
    phaseId: row.phaseId,
    name: row.name,
    status: row.status,
    assumptions: row.assumptions,
    seed: row.seed,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  });
}

function serializeLayoutVariant(row: LayoutVariantRow): LayoutVariant {
  return LayoutVariantSchema.parse({
    id: row.id,
    eventId: row.eventId,
    configurationId: row.configurationId,
    name: row.name,
    status: row.status,
    guestCount: row.guestCount,
    notes: row.notes,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  });
}

function serializeConfigurationLink(row: EventConfigurationLinkRow): EventConfigurationLink {
  return EventConfigurationLinkSchema.parse({
    id: row.id,
    eventId: row.eventId,
    configurationId: row.configurationId,
    layoutVariantId: row.layoutVariantId,
    linkType: row.linkType,
    createdAt: toIso(row.createdAt),
  });
}

type PhaseLayoutSnapshotSummaryRow = Pick<PhaseLayoutSnapshotRow,
  "id" | "eventPhaseId" | "layoutVariantId" | "configurationId" | "snapshotHash" | "status" | "objectCount"
  | "guestCount" | "payload" | "createdAt" | "frozenAt">;

function serializePhaseLayoutSnapshot(row: PhaseLayoutSnapshotSummaryRow): PhaseLayoutSnapshot {
  return PhaseLayoutSnapshotSchema.parse({
    id: row.id,
    eventPhaseId: row.eventPhaseId,
    layoutVariantId: row.layoutVariantId,
    configurationId: row.configurationId,
    snapshotHash: row.snapshotHash,
    status: row.status,
    objectCount: row.objectCount,
    guestCount: row.guestCount,
    payload: row.payload,
    createdAt: toIso(row.createdAt),
    frozenAt: toIsoOrNull(row.frozenAt),
  });
}

async function loadEvent(db: Database, id: string): Promise<EventRow | null> {
  const [row] = await db
    .select()
    .from(events)
    .where(and(eq(events.id, id), isNull(events.deletedAt)))
    .limit(1);
  return row ?? null;
}

// `snapshotPayloads=omit` returns each phase snapshot with a null payload.
// Every snapshot stores a full frozen layout; the web client reads only which
// layout each phase froze and when. The default keeps the full graph.
const PhaseGraphQuery = z.object({
  snapshotPayloads: z.enum(["include", "omit"]).default("include"),
});

async function buildPhaseGraph(
  db: Pick<Database, "select">,
  eventRow: EventRow,
  options: { readonly snapshotPayloads: "include" | "omit" } = { snapshotPayloads: "include" },
): Promise<EventPhaseGraph> {
  const [phaseRows, scenarioRows, variantRows, linkRows, snapshotRows] = await oneAfterAnother([
    db.select().from(eventPhases).where(eq(eventPhases.eventId, eventRow.id)).orderBy(eventPhases.sortOrder),
    db.select().from(eventScenarios).where(eq(eventScenarios.eventId, eventRow.id)).orderBy(eventScenarios.createdAt),
    db.select().from(layoutVariants).where(eq(layoutVariants.eventId, eventRow.id)).orderBy(layoutVariants.createdAt),
    db.select().from(eventConfigurationLinks).where(eq(eventConfigurationLinks.eventId, eventRow.id)).orderBy(eventConfigurationLinks.createdAt),
    db
      .select({ snapshot: {
        id: phaseLayoutSnapshots.id,
        eventPhaseId: phaseLayoutSnapshots.eventPhaseId,
        layoutVariantId: phaseLayoutSnapshots.layoutVariantId,
        configurationId: phaseLayoutSnapshots.configurationId,
        snapshotHash: phaseLayoutSnapshots.snapshotHash,
        status: phaseLayoutSnapshots.status,
        objectCount: phaseLayoutSnapshots.objectCount,
        guestCount: phaseLayoutSnapshots.guestCount,
        payload: options.snapshotPayloads === "omit" ? sql<null>`null` : phaseLayoutSnapshots.payload,
        createdAt: phaseLayoutSnapshots.createdAt,
        frozenAt: phaseLayoutSnapshots.frozenAt,
      } })
      .from(phaseLayoutSnapshots)
      .innerJoin(eventPhases, eq(phaseLayoutSnapshots.eventPhaseId, eventPhases.id))
      .where(eq(eventPhases.eventId, eventRow.id))
      .orderBy(phaseLayoutSnapshots.createdAt),
  ]);

  return EventPhaseGraphSchema.parse({
    event: serializeEvent(eventRow),
    phases: phaseRows.map(serializePhase),
    scenarios: scenarioRows.map(serializeScenario),
    layoutVariants: variantRows.map(serializeLayoutVariant),
    configurationLinks: linkRows.map(serializeConfigurationLink),
    phaseLayoutSnapshots: snapshotRows.map((row) => serializePhaseLayoutSnapshot(row.snapshot)),
  });
}

function forbidden(reply: FastifyReply): FastifyReply {
  return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
}

async function requireEventAccess(
  db: Database,
  request: FastifyRequest,
  reply: FastifyReply,
  eventId: string,
): Promise<EventRow | null> {
  const eventRow = await loadEvent(db, eventId);
  if (eventRow === null) {
    void reply.status(404).send({ error: "Event not found", code: "NOT_FOUND" });
    return null;
  }
  if (!canAccessInternalEvent(request.user, eventRow.venueId)) {
    void forbidden(reply);
    return null;
  }
  return eventRow;
}

function requireEventWriteRole(request: FastifyRequest, reply: FastifyReply): boolean {
  if (isEventWriteRole(request.user)) return true;
  void forbidden(reply);
  return false;
}

/** Load an event first, then authorize against its persisted venue. */
async function requireEventWriteAccess(
  db: Database,
  request: FastifyRequest,
  reply: FastifyReply,
  eventId: string,
): Promise<EventRow | null> {
  const eventRow = await loadEvent(db, eventId);
  if (eventRow === null) {
    void reply.status(404).send({ error: "Event not found", code: "NOT_FOUND" });
    return null;
  }
  if (!canWriteEvents(request.user, eventRow.venueId)) {
    void forbidden(reply);
    return null;
  }
  return eventRow;
}

function requiresHallkeeperAcknowledgement(surfaces: readonly EventPlanChangeSurface[]): boolean {
  return surfaces.some((surface) => (
    surface === "guest_count" ||
    surface === "timings" ||
    surface === "furniture" ||
    surface === "suppliers" ||
    surface === "accessibility" ||
    surface === "service_notes" ||
    surface === "ops_tasks" ||
    surface === "room_flip"
    || surface === "layout"
  ));
}

function changedSurfacesForPhasePatch(input: z.infer<typeof UpdateEventPhaseSchema>): EventPlanChangeSurface[] {
  const surfaces = new Set<EventPlanChangeSurface>();
  if (input.spaceId !== undefined) surfaces.add("layout");
  if (input.startsAt !== undefined || input.durationMinutes !== undefined) surfaces.add("timings");
  if (input.guestCount !== undefined) surfaces.add("guest_count");
  if (input.opsTasksCount !== undefined) surfaces.add("ops_tasks");
  if (input.reviewGatesCount !== undefined) surfaces.add("evidence");
  if (input.densityStatus !== undefined || input.densityLabel !== undefined) surfaces.add("guest_flow");
  if (input.staffConflictsStatus !== undefined || input.staffConflictsLabel !== undefined) surfaces.add("ops_tasks");
  if (input.name !== undefined || input.notes !== undefined) surfaces.add("service_notes");
  return [...surfaces];
}

async function eventVenueContainsSpace(
  db: Database,
  venueId: string,
  spaceId: string,
): Promise<boolean> {
  const [space] = await db.select({ id: spaces.id }).from(spaces).where(and(
    eq(spaces.id, spaceId),
    eq(spaces.venueId, venueId),
    isNull(spaces.deletedAt),
  )).limit(1);
  return space !== undefined;
}

/** The constraint an error names, on the driver's error or on drizzle's wrapper's cause. */
function constraintOf(error: unknown): string | null {
  const named = (value: unknown): string | null =>
    typeof value === "object" && value !== null && "constraint" in value && typeof value.constraint === "string"
      ? value.constraint
      : null;
  return named(error) ?? (error instanceof Error ? named(error.cause) : null);
}

/** A second phase of a kind (template) the event already has: only that
 *  constraint's unique violation, never another's. Exported for its test. */
export function violatesPhaseTemplateUnique(error: unknown): boolean {
  return sqlStateOf(error) === "23505" && constraintOf(error) === "event_phases_event_template_unique";
}

/** A layout that is already a variant of the event: it is linked as one only once. */
function violatesVariantLinkUnique(error: unknown): boolean {
  return sqlStateOf(error) === "23505" && constraintOf(error) === "event_configuration_links_unique";
}

function eventPhaseSpaceMismatch(reply: FastifyReply): FastifyReply {
  return reply.status(422).send({
    error: "Event phase room must be an active room at the event venue",
    code: "EVENT_PHASE_SPACE_MISMATCH",
  });
}

/** Whether a phase reads exactly as the planner's copy held it: the same
 *  instant (or both untimed), the same length and the same room. */
function readsAsHeld(row: EventPhaseRow, held: EventPhasePlacement): boolean {
  const rowMs = row.startsAt === null ? null : row.startsAt.getTime();
  const heldMs = held.startsAt === null ? null : Date.parse(held.startsAt);
  return rowMs === heldMs && row.durationMinutes === held.durationMinutes && row.spaceId === held.spaceId;
}

/** Whether the phase a move would make is already there: one of its kind
 *  (template), or a key-less one of its name (trimmed, any case) in its room
 *  or in none, the one the ribbon would have changed instead. A key-less
 *  phase in another room is that room's own. */
function makesSecondPhase(rows: readonly EventPhaseRow[], create: CreateEventPhase): boolean {
  const key = create.templateKey ?? null;
  if (key !== null) return rows.some((row) => row.templateKey === key);
  const name = create.name.trim().toLowerCase();
  const room = create.spaceId ?? null;
  return rows.some((row) => row.templateKey === null && row.name.trim().toLowerCase() === name
    && (row.spaceId === null || row.spaceId === room));
}

/** A live booking of the event: its room and span. */
interface LiveBooking {
  readonly id: string;
  readonly spaceId: string;
  readonly startsAt: Date;
  readonly endsAt: Date;
}

/** Whether a live booking stands where the planner's copy held it: the same
 *  room, and the same start and end instants however they were written. */
function bookingStandsAsHeld(row: LiveBooking, held: EventPhaseMoveBooking): boolean {
  return row.spaceId === held.spaceId
    && row.startsAt.getTime() === Date.parse(held.startsAt)
    && row.endsAt.getTime() === Date.parse(held.endsAt);
}

function bookingSpanOf(row: LiveBooking): BookingSpan {
  return { spaceId: row.spaceId, startMs: row.startsAt.getTime(), endMs: row.endsAt.getTime() };
}

/** A phase's room and span as stored; null when it has no time, so that no
 *  booking holds it. */
function phaseSpanOf(row: EventPhaseRow): PhaseSpan | null {
  if (row.startsAt === null) return null;
  const startMs = row.startsAt.getTime();
  return { spaceId: row.spaceId, startMs, endMs: startMs + row.durationMinutes * 60_000 };
}

/** Whether a phase, as stored, belongs to another live booking of the event
 *  and not to the one the move was planned from (bookingHoldsPhase, the rule
 *  the ribbon draws by). One booking's markers never take another's phase. */
function heldByAnotherBooking(row: EventPhaseRow, plannedFrom: LiveBooking, live: readonly LiveBooking[]): boolean {
  const phase = phaseSpanOf(row);
  if (phase === null || bookingHoldsPhase(bookingSpanOf(plannedFrom), phase)) return false;
  return live.some((other) => other.id !== plannedFrom.id && bookingHoldsPhase(bookingSpanOf(other), phase));
}

type PhaseConn = Database | EventLinkTransaction;

/** Every phase of the event, in its order. */
async function phasesOf(conn: PhaseConn, eventId: string): Promise<EventPhaseRow[]> {
  return conn.select().from(eventPhases).where(eq(eventPhases.eventId, eventId)).orderBy(eventPhases.sortOrder);
}

/** A well-formed move that wrote nothing: 409, why, and the event's phases as
 *  they stand, so the page can show them without another read. */
function moveRefused(
  reply: FastifyReply,
  code: EventPhaseMoveRefusal["code"],
  error: string,
  phases: readonly EventPhaseRow[],
): FastifyReply {
  return reply.status(409).send({ error, code, details: { phases: phases.map(serializePhase) } });
}

export async function eventRoutes(server: FastifyInstance, opts: { db: Database }): Promise<void> {
  const { db } = opts;

  server.post("/", { preHandler: [authenticate] }, async (request, reply) => {
    if (!requireEventWriteRole(request, reply)) return;
    const parsed = CreateEventSchema.safeParse(request.body);
    if (!parsed.success) return validationError(reply, parsed.error.issues);

    if (!canWriteEvents(request.user, parsed.data.venueId)) {
      return reply.status(403).send({
        error: "This session is scoped to another venue",
        code: "VENUE_SCOPE_MISMATCH",
      });
    }
    const startsAt = dateOrNull(parsed.data.startsAt), endsAt = dateOrNull(parsed.data.endsAt);
    // The same words as an edit's (updateEventCore), which refuses it too.
    if (startsAt !== null && endsAt !== null && endsAt <= startsAt) {
      return reply.status(400).send({ error: "Event end must be after its start", code: "VALIDATION_ERROR" });
    }
    if (!(await venueStands(db, request.user, parsed.data.venueId))) return reply.status(404).send(VENUE_NOT_FOUND);

    const created = await db.transaction(async (tx) => {
      const [eventRow] = await tx.insert(events).values({
        venueId: parsed.data.venueId,
        createdBy: request.user.id,
        name: parsed.data.name,
        eventType: parsed.data.eventType ?? null,
        status: parsed.data.status,
        startsAt,
        endsAt,
        guestCount: parsed.data.guestCount,
        clientName: parsed.data.clientName ?? null,
        notes: parsed.data.notes ?? null,
      }).returning();

      if (eventRow === undefined) return null;

      const defaultPhaseValues = defaultEventPhaseInputs().map((phase, index) => ({
        eventId: eventRow.id,
        templateKey: phase.templateKey,
        name: phase.name,
        sortOrder: index,
        startsAt: null,
        durationMinutes: phase.durationMinutes,
        guestCount: parsed.data.guestCount > 0 ? parsed.data.guestCount : null,
        opsTasksCount: phase.opsTasksCount,
        reviewGatesCount: phase.reviewGatesCount,
        densityStatus: "not_checked",
        densityLabel: "Density not checked",
        staffConflictsStatus: "not_checked",
        staffConflictsLabel: "Staff conflicts not checked",
        notes: phase.notes,
      }));
      await tx.insert(eventPhases).values(defaultPhaseValues);
      // The answer, read on the event's own connection before it commits. Read
      // after, it could be refused in a full pool: the event stood but was
      // answered 503, and sending it again made a second event.
      return buildPhaseGraph(tx, eventRow);
    });

    if (created === null) {
      return reply.status(500).send({ error: "Failed to create event", code: "EVENT_CREATE_FAILED" });
    }

    return reply.status(201).send({ data: created });
  });

  server.get("/:id", { preHandler: [authenticate] }, async (request, reply) => {
    const params = IdParam.safeParse(request.params);
    if (!params.success) return validationError(reply, params.error.issues);
    const eventRow = await requireEventAccess(db, request, reply, params.data.id);
    if (eventRow === null) return;
    return { data: serializeEvent(eventRow) };
  });

  server.patch("/:id", { preHandler: [authenticate] }, async (request, reply) => {
    const params = IdParam.safeParse(request.params);
    if (!params.success) return validationError(reply, params.error.issues);
    if (!requireEventWriteRole(request, reply)) return;
    const parsed = UpdateEventSchema.safeParse(request.body);
    if (!parsed.success) return validationError(reply, parsed.error.issues);
    let result: Awaited<ReturnType<typeof updateEventCore>>;
    try {
      result = await updateEventCore(db, request.user, params.data.id, parsed.data);
    } catch (error) {
      // A deadlock or serialisation failure rolled the whole change back: the
      // event, and the deal, enquiries and parts of the day it had reached.
      const pgCode = lockConflictOf(error);
      if (pgCode === null) throw error;
      request.log.warn({ event: "events.update.retry", eventId: params.data.id, pgCode }, "event change met a lock conflict");
      return reply.status(409).send(RETRY_ANSWER);
    }
    if (!result.ok) {
      return reply.status(result.status).send({ error: result.error, code: result.code, details: result.details });
    }
    return { data: serializeEvent(result.event), numbers: result.numbers };
  });

  // The event's numbers and everything beside it that holds one, for the page
  // that changes them. For the people who may: it names the deal, the client's
  // enquiry and the proposals.
  server.get("/:id/numbers", { preHandler: [authenticate] }, async (request, reply) => {
    const params = IdParam.safeParse(request.params);
    if (!params.success) return validationError(reply, params.error.issues);
    if (!requireEventWriteRole(request, reply)) return;
    const eventRow = await requireEventWriteAccess(db, request, reply, params.data.id);
    if (eventRow === null) return;
    return { data: await readEventNumbers(db, eventRow) };
  });

  server.post("/:id/phases", { preHandler: [authenticate] }, async (request, reply) => {
    const params = EventIdParam.safeParse(request.params);
    if (!params.success) return validationError(reply, params.error.issues);
    if (!requireEventWriteRole(request, reply)) return;
    const parsed = CreateEventPhaseSchema.safeParse(request.body);
    if (!parsed.success) return validationError(reply, parsed.error.issues);
    const eventRow = await requireEventWriteAccess(db, request, reply, params.data.id);
    if (eventRow === null) return;
    if (
      parsed.data.spaceId !== undefined
      && parsed.data.spaceId !== null
      && !await eventVenueContainsSpace(db, eventRow.venueId, parsed.data.spaceId)
    ) {
      return eventPhaseSpaceMismatch(reply);
    }

    const [lastPhase] = await db
      .select({ sortOrder: eventPhases.sortOrder })
      .from(eventPhases)
      .where(eq(eventPhases.eventId, eventRow.id))
      .orderBy(desc(eventPhases.sortOrder))
      .limit(1);

    // A phase given a room holds it until the phase is written, so a room
    // being deleted never takes it (admin-venues-3).
    const roomId = parsed.data.spaceId ?? null;
    // An event holds one phase of each kind (template): a second is refused
    // by event_phases_event_template_unique, and answered as a conflict.
    const phase = await db.transaction(async (tx) => {
      if (roomId !== null && !(await lockLiveRoom(tx, eventRow.venueId, roomId))) return "room_deleted" as const;
      const [row] = await tx.insert(eventPhases).values({
        eventId: eventRow.id,
        spaceId: parsed.data.spaceId ?? null,
        templateKey: parsed.data.templateKey ?? null,
        name: parsed.data.name,
        sortOrder: (lastPhase?.sortOrder ?? -1) + 1,
        startsAt: dateOrNull(parsed.data.startsAt),
        durationMinutes: parsed.data.durationMinutes,
        guestCount: parsed.data.guestCount ?? null,
        opsTasksCount: parsed.data.opsTasksCount,
        reviewGatesCount: parsed.data.reviewGatesCount,
        densityStatus: "not_checked",
        densityLabel: "Density not checked",
        staffConflictsStatus: "not_checked",
        staffConflictsLabel: "Staff conflicts not checked",
        notes: parsed.data.notes ?? null,
      }).returning();
      return row;
    }).catch((error: unknown) => {
      if (violatesPhaseTemplateUnique(error)) return "template_taken" as const;
      throw error;
    });

    if (phase === "room_deleted") return eventPhaseSpaceMismatch(reply);
    if (phase === "template_taken") {
      return reply.status(409).send({
        error: "This event already has a phase of that kind. Change that one instead.",
        code: "EVENT_PHASE_EXISTS",
      });
    }
    if (phase === undefined) {
      return reply.status(500).send({ error: "Failed to create event phase", code: "EVENT_PHASE_CREATE_FAILED" });
    }
    return reply.status(201).send({ data: serializePhase(phase) });
  });

  // A When ribbon marker move, saved whole or not at all. In one transaction
  // under the event's row lock (the lock a phase edit takes, and a Diary
  // change of a booking's time, room or standing takes before it commits),
  // later statements read the event's live bookings and its phases. The
  // booking the move was planned from must still be live on the event at the
  // room, start and end the planner's copy held: a booking moved since may
  // have taken its phases with it, or may have had none timed to take. Every
  // phase named must be this event's and read exactly as that copy held it,
  // and must not belong to another live booking of the event rather than the
  // one named; the phase to make must not be there already. Else nothing is
  // written and the answer carries the phases as they stand. Then every room
  // written into is held to the commit, as the phase routes hold it, and
  // every write is made. The change feed gets its rows after the commit.
  server.post("/:id/phase-moves", { preHandler: [authenticate] }, async (request, reply) => {
    const params = EventIdParam.safeParse(request.params);
    if (!params.success) return validationError(reply, params.error.issues);
    if (!requireEventWriteRole(request, reply)) return;
    const parsed = EventPhaseMoveSchema.safeParse(request.body);
    if (!parsed.success) return validationError(reply, parsed.error.issues);
    const eventRow = await requireEventWriteAccess(db, request, reply, params.data.id);
    if (eventRow === null) return;
    const { booking, changes, create } = parsed.data;

    const outcome = await db.transaction(async (tx) => {
      const [held] = await tx.select({ id: events.id }).from(events)
        .where(and(eq(events.id, eventRow.id), isNull(events.deletedAt))).limit(1).for("no key update");
      if (held === undefined) return { kind: "gone" } as const;
      const live: LiveBooking[] = await tx
        .select({ id: bookings.id, spaceId: bookings.spaceId, startsAt: bookings.startsAt, endsAt: bookings.endsAt })
        .from(bookings)
        .where(and(eq(bookings.eventId, eventRow.id), eq(bookings.status, "active"), isNull(bookings.deletedAt)));
      const current = await phasesOf(tx, eventRow.id);
      const plannedFrom = live.find((row) => row.id === booking.id);
      if (plannedFrom === undefined || !bookingStandsAsHeld(plannedFrom, booking)) return { kind: "booking_moved", phases: current } as const;
      const named: { readonly change: EventPhaseMoveChange; readonly row: EventPhaseRow }[] = [];
      for (const change of changes) {
        const row = current.find((candidate) => candidate.id === change.phaseId);
        if (row === undefined) return { kind: "unknown_phase" } as const;
        named.push({ change, row });
      }
      if (named.some(({ change, row }) => !readsAsHeld(row, change.before))) return { kind: "changed", phases: current } as const;
      if (named.some(({ row }) => heldByAnotherBooking(row, plannedFrom, live))) return { kind: "other_booking", phases: current } as const;
      if (create !== undefined && makesSecondPhase(current, create)) return { kind: "exists", phases: current } as const;
      // Every room written into is held before anything is written, so a
      // room being deleted refuses the whole move (admin-venues-3).
      const rooms = new Set<string>();
      for (const { change } of named) if (change.write.spaceId !== null) rooms.add(change.write.spaceId);
      const createRoom = create?.spaceId ?? null;
      if (createRoom !== null) rooms.add(createRoom);
      for (const room of [...rooms].sort()) {
        if (!(await lockLiveRoom(tx, eventRow.venueId, room))) return { kind: "room_deleted" } as const;
      }
      const writtenAt = new Date();
      for (const { change } of named) {
        await tx.update(eventPhases).set({
          startsAt: new Date(change.write.startsAt),
          durationMinutes: change.write.durationMinutes,
          spaceId: change.write.spaceId,
          updatedAt: writtenAt,
        }).where(eq(eventPhases.id, change.phaseId));
      }
      if (create !== undefined) {
        await tx.insert(eventPhases).values({
          eventId: eventRow.id,
          spaceId: createRoom,
          templateKey: create.templateKey ?? null,
          name: create.name,
          sortOrder: current.reduce((highest, row) => Math.max(highest, row.sortOrder), -1) + 1,
          startsAt: dateOrNull(create.startsAt),
          durationMinutes: create.durationMinutes,
          guestCount: create.guestCount ?? null,
          opsTasksCount: create.opsTasksCount,
          reviewGatesCount: create.reviewGatesCount,
          densityStatus: "not_checked",
          densityLabel: "Density not checked",
          staffConflictsStatus: "not_checked",
          staffConflictsLabel: "Staff conflicts not checked",
          notes: create.notes ?? null,
        });
      }
      const saved = await phasesOf(tx, eventRow.id);
      return { kind: "saved", named, saved } as const;
    }).catch(async (error: unknown) => {
      // The old phase POST made one of the kind this move makes after the move
      // read the phases: the event's one of each kind refuses the second, and
      // nothing of the move is written.
      if (!violatesPhaseTemplateUnique(error)) throw error;
      return { kind: "exists", phases: await phasesOf(db, eventRow.id) } as const;
    });

    if (outcome.kind === "gone") return reply.status(404).send({ error: "Event not found", code: "NOT_FOUND" });
    if (outcome.kind === "unknown_phase") return reply.status(404).send({ error: "Event phase not found", code: "NOT_FOUND" });
    if (outcome.kind === "room_deleted") return eventPhaseSpaceMismatch(reply);
    if (outcome.kind === "booking_moved") {
      return moveRefused(reply, "EVENT_BOOKING_MOVED",
        "The booking moved or left the Diary after the phases were planned on it. Nothing was saved.", outcome.phases);
    }
    if (outcome.kind === "changed") {
      return moveRefused(reply, "EVENT_PHASES_CHANGED", "The event's phases changed after they were read. Nothing was saved.", outcome.phases);
    }
    if (outcome.kind === "other_booking") {
      return moveRefused(reply, "EVENT_PHASE_OTHER_BOOKING",
        "A phase this move changes belongs to another booking of the event. Nothing was saved.", outcome.phases);
    }
    if (outcome.kind === "exists") {
      return moveRefused(reply, "EVENT_PHASE_EXISTS", "This event already has that phase. Nothing was saved.", outcome.phases);
    }

    // One row per phase whose time or room changed, as PATCH /event-phases/:id
    // writes for that change. A phase given a room when it had none (the
    // booking's, from its marker) has its times set, not its layout changed:
    // only a change of a room it had names the layout.
    // Written beside the request (db/connection-wait.ts), as the PATCH's is: the
    // move has committed, so a busy minute delays its rows rather than dropping
    // them, and they never hold the answer past the request's own time.
    await besideTheRequest(async () => {
      const actorRole = toEventPlanAudienceRole(request.user.role);
      for (const { change, row } of outcome.named) {
        const updated = outcome.saved.find((candidate) => candidate.id === row.id);
        if (updated === undefined) continue;
        const firstRoom = row.spaceId === null && change.write.spaceId !== null;
        const roomChanged = row.spaceId !== null && row.spaceId !== change.write.spaceId;
        const timeChanged = firstRoom || row.startsAt?.getTime() !== Date.parse(change.write.startsAt)
          || row.durationMinutes !== change.write.durationMinutes;
        const affectedSurfaces = changedSurfacesForPhasePatch({
          ...(roomChanged ? { spaceId: change.write.spaceId } : {}),
          ...(timeChanged ? { startsAt: change.write.startsAt, durationMinutes: change.write.durationMinutes } : {}),
        });
        if (affectedSurfaces.length === 0) continue;
        try {
          await recordEventPlanChange(db, {
            eventId: eventRow.id,
            venueId: eventRow.venueId,
            actorUserId: request.user.id,
            actorRole,
            actorLabel: request.user.email,
            sourceKind: "event",
            sourceId: updated.id,
            title: "Event phase updated",
            summary: `${updated.name} phase changed: ${affectedSurfaces.join(", ").replace(/_/g, " ")}.`,
            beforeSummary: `${row.name}, ${String(row.durationMinutes)} min`,
            afterSummary: `${updated.name}, ${String(updated.durationMinutes)} min`,
            affectedSurfaces,
            audienceRoles: ["staff", "hallkeeper"],
            riskLevel: requiresHallkeeperAcknowledgement(affectedSurfaces) ? "attention" : "info",
            requiresHallkeeperAcknowledgement: requiresHallkeeperAcknowledgement(affectedSurfaces),
            actionPath: `/ops/events/${eventRow.id}`,
          });
        } catch (error) {
          reportFailureAfterWrite(request.log, error, {
            event: "event_phase_move.change_feed_failed",
            message: "A saved phase move's change-feed row was not written",
            fields: { eventId: eventRow.id, phaseId: updated.id },
            tags: { "event.id": eventRow.id, "phase_move.stage": "change_feed" },
          });
        }
      }
    });
    return { data: { phases: outcome.saved.map(serializePhase) } };
  });

  server.post("/:id/scenarios", { preHandler: [authenticate] }, async (request, reply) => {
    const params = EventIdParam.safeParse(request.params);
    if (!params.success) return validationError(reply, params.error.issues);
    if (!requireEventWriteRole(request, reply)) return;
    const parsed = CreateEventScenarioSchema.safeParse(request.body);
    if (!parsed.success) return validationError(reply, parsed.error.issues);
    const eventRow = await requireEventWriteAccess(db, request, reply, params.data.id);
    if (eventRow === null) return;

    if (parsed.data.phaseId !== undefined && parsed.data.phaseId !== null) {
      const [phase] = await db.select({ id: eventPhases.id })
        .from(eventPhases)
        .where(and(
          eq(eventPhases.id, parsed.data.phaseId),
          eq(eventPhases.eventId, eventRow.id),
        ))
        .limit(1);
      if (phase === undefined) {
        return reply.status(422).send({
          error: "Scenario phase must belong to the event",
          code: "EVENT_PHASE_MISMATCH",
        });
      }
    }

    const [scenario] = await db.insert(eventScenarios).values({
      eventId: eventRow.id,
      phaseId: parsed.data.phaseId ?? null,
      name: parsed.data.name,
      status: parsed.data.status,
      assumptions: parsed.data.assumptions,
      seed: parsed.data.seed ?? null,
    }).returning();

    if (scenario === undefined) {
      return reply.status(500).send({ error: "Failed to create event scenario", code: "EVENT_SCENARIO_CREATE_FAILED" });
    }
    return reply.status(201).send({ data: serializeScenario(scenario) });
  });

  server.post("/:id/layout-variants", { preHandler: [authenticate] }, async (request, reply) => {
    const params = EventIdParam.safeParse(request.params);
    if (!params.success) return validationError(reply, params.error.issues);
    if (!requireEventWriteRole(request, reply)) return;
    const parsed = CreateLayoutVariantSchema.safeParse(request.body);
    if (!parsed.success) return validationError(reply, parsed.error.issues);
    const eventRow = await requireEventWriteAccess(db, request, reply, params.data.id);
    if (eventRow === null) return;

    const configurationId = parsed.data.configurationId ?? null;
    const created = await db.transaction(async (tx) => {
      // A variant's layout is linked to the event like any other (release
      // audit public-surface-1): the same checks, under the same lock.
      await holdEventForLink(tx, eventRow.id);
      if (configurationId !== null) {
        const layout = await lockLinkableLayout(tx, request.user, configurationId, eventRow.venueId,
          "A layout variant configuration must belong to the event venue");
        if (!layout.ok) return layout;
      }
      const [variant] = await tx.insert(layoutVariants).values({
        eventId: eventRow.id,
        configurationId: parsed.data.configurationId ?? null,
        name: parsed.data.name,
        status: parsed.data.status,
        guestCount: parsed.data.guestCount ?? null,
        notes: parsed.data.notes ?? null,
      }).returning();
      if (variant === undefined) return null;

      if (configurationId !== null) {
        await tx.insert(eventConfigurationLinks).values({
          eventId: eventRow.id,
          configurationId,
          layoutVariantId: variant.id,
          linkType: "variant_configuration",
        });
      }
      return variant;
    }).catch((error: unknown) => {
      if (!violatesVariantLinkUnique(error)) throw error;
      return { ok: false, status: 409, body: { error: "This layout is already one of this event's variants", code: "LAYOUT_ALREADY_A_VARIANT" } } as const;
    });
    if (created !== null && "ok" in created) return reply.status(created.status).send(created.body);

    if (created === null) {
      return reply.status(500).send({ error: "Failed to create layout variant", code: "LAYOUT_VARIANT_CREATE_FAILED" });
    }
    return reply.status(201).send({ data: serializeLayoutVariant(created) });
  });

  // The planner corridor: compiling an Ops handoff pack against an event link
  // records the binding the Ops compiler requires before a pack can carry an
  // eventId. Idempotent by the (event, configuration, link_type) unique
  // constraint rather than a read-then-write precheck, so two compiles racing
  // each other still leave exactly one row.
  //
  // TENANCY: a source_configuration link with no layout variant is also the
  // sole participation grant that admits a client or planner to an event's
  // schedule (services/client-event-schedule.ts). Linking a customer-owned
  // layout would therefore widen who can read the event, so it is refused
  // below. A distinct "compiled from this layout" link type would keep the two
  // meanings apart, but the link_type CHECK constraint (migration 0027) cannot
  // take a new value without a migration, and this lane owns no migration.
  server.post("/:id/configuration-links", { preHandler: [authenticate] }, async (request, reply) => {
    const params = EventIdParam.safeParse(request.params);
    if (!params.success) return validationError(reply, params.error.issues);
    if (!requireEventWriteRole(request, reply)) return;
    const parsed = CreateEventConfigurationLinkSchema.safeParse(request.body);
    if (!parsed.success) return validationError(reply, parsed.error.issues);
    const eventRow = await requireEventWriteAccess(db, request, reply, params.data.id);
    if (eventRow === null) return;

    const outcome = await db.transaction(async (tx) => {
      await holdEventForLink(tx, eventRow.id);
      const layout = await lockLinkableLayout(tx, request.user, parsed.data.configurationId, eventRow.venueId,
        "A linked configuration must belong to the event venue");
      if (!layout.ok) return layout;
      const [inserted] = await tx.insert(eventConfigurationLinks).values({
        eventId: eventRow.id,
        configurationId: layout.id,
        linkType: parsed.data.linkType,
      }).onConflictDoNothing({
        target: [
          eventConfigurationLinks.eventId,
          eventConfigurationLinks.configurationId,
          eventConfigurationLinks.linkType,
        ],
      }).returning();
      if (inserted !== undefined) return { ok: true as const, created: true, link: inserted };
      const [existing] = await tx.select().from(eventConfigurationLinks)
        .where(and(
          eq(eventConfigurationLinks.eventId, eventRow.id),
          eq(eventConfigurationLinks.configurationId, layout.id),
          eq(eventConfigurationLinks.linkType, parsed.data.linkType),
        ))
        .limit(1);
      return existing === undefined ? null : { ok: true as const, created: false, link: existing };
    });

    if (outcome === null) {
      return reply.status(500).send({ error: "Failed to link configuration", code: "EVENT_CONFIGURATION_LINK_FAILED" });
    }
    if (!outcome.ok) return reply.status(outcome.status).send(outcome.body);
    if (outcome.created) return reply.status(201).send({ data: serializeConfigurationLink(outcome.link) });
    return { data: serializeConfigurationLink(outcome.link) };
  });

  server.get("/:id/phase-graph", { preHandler: [authenticate] }, async (request, reply) => {
    const params = IdParam.safeParse(request.params);
    if (!params.success) return validationError(reply, params.error.issues);
    const query = PhaseGraphQuery.safeParse(request.query);
    if (!query.success) return validationError(reply, query.error.issues);
    const eventRow = await requireEventAccess(db, request, reply, params.data.id);
    if (eventRow === null) return;
    return { data: await buildPhaseGraph(db, eventRow, query.data) };
  });
}

export async function eventPhaseRoutes(server: FastifyInstance, opts: { db: Database }): Promise<void> {
  const { db } = opts;

  server.patch("/:id", { preHandler: [authenticate] }, async (request, reply) => {
    const params = IdParam.safeParse(request.params);
    if (!params.success) return validationError(reply, params.error.issues);
    if (!requireEventWriteRole(request, reply)) return;
    const parsed = UpdateEventPhaseSchema.safeParse(request.body);
    if (!parsed.success) return validationError(reply, parsed.error.issues);

    const [joined] = await db
      .select({ phase: eventPhases, event: events })
      .from(eventPhases)
      .innerJoin(events, eq(eventPhases.eventId, events.id))
      .where(and(eq(eventPhases.id, params.data.id), isNull(events.deletedAt)))
      .limit(1);

    if (joined === undefined) {
      return reply.status(404).send({ error: "Event phase not found", code: "NOT_FOUND" });
    }
    if (!canWriteEvents(request.user, joined.event.venueId)) {
      return forbidden(reply);
    }
    if (
      parsed.data.spaceId !== undefined
      && parsed.data.spaceId !== null
      && !await eventVenueContainsSpace(db, joined.event.venueId, parsed.data.spaceId)
    ) {
      return eventPhaseSpaceMismatch(reply);
    }

    // Written from the phase as it stands under its event's lock, the lock a
    // Diary move takes when it shifts phases (movePhasesWithBooking): a move
    // that lands between this request's first read and its write is kept, not
    // written over with the time read before it.
    const updated = await db.transaction(async (tx) => {
      await tx.select({ id: events.id }).from(events).where(eq(events.id, joined.event.id)).limit(1).for("no key update");
      const [current] = await tx.select().from(eventPhases).where(eq(eventPhases.id, params.data.id)).limit(1);
      if (current === undefined) return undefined;
      // A phase moved into a room, or in time, holds the room it lands in
      // until this commits, so a room being deleted never takes it
      // (admin-venues-3).
      const roomId = parsed.data.spaceId === undefined ? current.spaceId : parsed.data.spaceId;
      const placed = parsed.data.spaceId !== undefined || parsed.data.startsAt !== undefined || parsed.data.durationMinutes !== undefined;
      if (roomId !== null && placed && !(await lockLiveRoom(tx, joined.event.venueId, roomId))) return "room_deleted" as const;
      const [written] = await tx.update(eventPhases).set({
        spaceId: parsed.data.spaceId === undefined ? current.spaceId : parsed.data.spaceId,
        name: parsed.data.name ?? current.name,
        startsAt: parsed.data.startsAt === undefined ? current.startsAt : dateOrNull(parsed.data.startsAt),
        durationMinutes: parsed.data.durationMinutes ?? current.durationMinutes,
        guestCount: parsed.data.guestCount === undefined ? current.guestCount : parsed.data.guestCount,
        opsTasksCount: parsed.data.opsTasksCount ?? current.opsTasksCount,
        reviewGatesCount: parsed.data.reviewGatesCount ?? current.reviewGatesCount,
        densityStatus: parsed.data.densityStatus ?? current.densityStatus,
        densityLabel: parsed.data.densityLabel ?? current.densityLabel,
        staffConflictsStatus: parsed.data.staffConflictsStatus ?? current.staffConflictsStatus,
        staffConflictsLabel: parsed.data.staffConflictsLabel ?? current.staffConflictsLabel,
        notes: parsed.data.notes === undefined ? current.notes : parsed.data.notes,
        updatedAt: new Date(),
      }).where(eq(eventPhases.id, params.data.id)).returning();
      return written;
    });

    if (updated === "room_deleted") return eventPhaseSpaceMismatch(reply);
    if (updated === undefined) {
      return reply.status(500).send({ error: "Failed to update event phase", code: "EVENT_PHASE_UPDATE_FAILED" });
    }
    const affectedSurfaces = changedSurfacesForPhasePatch(parsed.data);
    if (affectedSurfaces.length > 0) {
      // The change feed's note of the phase, once the phase has committed: beside
      // the request (db/connection-wait.ts), so a busy minute delays it rather
      // than dropping it, and one that cannot be written is reported and
      // logged, never answered as a failed change (the phase stands).
      await besideTheRequest(async () => {
        try {
          const actorRole = toEventPlanAudienceRole(request.user.role);
          await recordEventPlanChange(db, {
            eventId: joined.event.id,
            venueId: joined.event.venueId,
            actorUserId: request.user.id,
            actorRole,
            actorLabel: request.user.email,
            sourceKind: "event",
            sourceId: updated.id,
            title: "Event phase updated",
            summary: `${updated.name} phase changed: ${affectedSurfaces.join(", ").replace(/_/g, " ")}.`,
            beforeSummary: `${joined.phase.name}, ${String(joined.phase.durationMinutes)} min`,
            afterSummary: `${updated.name}, ${String(updated.durationMinutes)} min`,
            affectedSurfaces,
            audienceRoles: ["staff", "hallkeeper"],
            riskLevel: requiresHallkeeperAcknowledgement(affectedSurfaces) ? "attention" : "info",
            requiresHallkeeperAcknowledgement: requiresHallkeeperAcknowledgement(affectedSurfaces),
            actionPath: `/ops/events/${joined.event.id}`,
          });
        } catch (err) {
          reportFailureAfterWrite(request.log, err, {
            event: "event.change_note_failed",
            message: "event phase updated but its change note could not be written",
            fields: { eventId: joined.event.id, phaseId: updated.id },
            tags: { "event.event": "event.change_note_failed", "event.id": joined.event.id },
          });
        }
      });
    }
    return { data: serializePhase(updated) };
  });
}
