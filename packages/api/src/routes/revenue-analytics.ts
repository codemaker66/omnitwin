import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { and, desc, eq, gt, isNull, lt, or, sql } from "drizzle-orm";
import { z } from "zod";
import {
  ComfortConstraintSchema,
  CreateRevenueScenarioSchema,
  PricingAssumptionSchema,
  RevenueScenarioBundleSchema,
  RevenueScenarioSchema,
  RoomUtilisationRowSchema,
  resolveRotaTimeZone,
  type ComfortConstraint,
  type PricingAssumption,
  type RevenueScenario,
} from "@omnitwin/types";
import type { Database } from "../db/client.js";
import { oneAfterAnother } from "../db/one-after-another.js";
import {
  bookings,
  comfortConstraints,
  configurations,
  enquiries,
  events,
  pricingAssumptions,
  proposals,
  proposalStatusHistory,
  quotes,
  revenueScenarios,
  spaces,
  venues,
} from "../db/schema.js";
import { authenticate, isPlatformAdmin } from "../middleware/auth.js";
import { outerColumn } from "../utils/outer-column.js";
import { canAccessInternalEvent, canEverManageCommercial, canManageCommercial, canWriteEvents } from "../utils/query.js";
import { VENUE_NOT_FOUND, venueStands } from "../services/venue-stands.js";
import { loadPipelineValueMinor } from "../services/commercial-pipeline.js";
import {
  buildPipelineSummary,
  buildRoomUtilisationRows,
  buildVenueDashboardAnalytics,
  roomUtilisationWindow,
  summarizeRevenueScenarios,
} from "../services/revenue-analytics.js";

const IdParam = z.object({ id: z.uuid() });
const AnalyticsQuery = z.object({ venueId: z.uuid().optional() });

type RevenueScenarioRow = typeof revenueScenarios.$inferSelect;
type PricingAssumptionRow = typeof pricingAssumptions.$inferSelect;
type ComfortConstraintRow = typeof comfortConstraints.$inferSelect;

function validationError(reply: FastifyReply, details: unknown): FastifyReply {
  return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details });
}

function toIso(value: Date): string {
  return value.toISOString();
}

// Two analytics surfaces, two capabilities. A payload carrying money —
// pipelineValueMinor, quote totals, revenue scenarios — is a price surface,
// and hallkeepers never see prices (goal 18 §6 decision 6b). Room utilisation
// carries no money at all (RoomUtilisationRowSchema is room names, counts and
// a percentage), and reading how busy the rooms are is the hallkeeper's own
// job, so it keeps the venue-operations policy it has always had. Neither
// customer role name grants venue-wide analytics authority on either.
type VenueScopeCapability = (
  user: FastifyRequest["user"],
  venueId: string,
) => boolean;

function resolveVenueScope(
  request: FastifyRequest,
  reply: FastifyReply,
  requestedVenueId: string | undefined,
  capability: VenueScopeCapability,
): string | null {
  const user = request.user;
  if (isPlatformAdmin(user)) {
    if (requestedVenueId === undefined) {
      void reply.status(400).send({
        error: "Admin analytics requests must provide venueId",
        code: "VENUE_REQUIRED",
      });
      return null;
    }
    return requestedVenueId;
  }
  if (user.venueId === null) {
    void reply.status(403).send({ error: "User has no venue scope", code: "FORBIDDEN" });
    return null;
  }
  if (!capability(user, user.venueId)) {
    void reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    return null;
  }
  if (requestedVenueId !== undefined && requestedVenueId !== user.venueId) {
    void reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    return null;
  }
  return user.venueId;
}

function serializeScenario(row: RevenueScenarioRow): RevenueScenario {
  return RevenueScenarioSchema.parse({
    id: row.id,
    venueId: row.venueId,
    eventId: row.eventId,
    configurationId: row.configurationId,
    quoteId: row.quoteId,
    name: row.name,
    scenarioKind: row.scenarioKind,
    status: row.status,
    currency: row.currency,
    plannedGuestCount: row.plannedGuestCount,
    estimatedRevenueMinor: row.estimatedRevenueMinor,
    estimatedCostMinor: row.estimatedCostMinor,
    estimatedMarginMinor: row.estimatedMarginMinor,
    comfortStatus: row.comfortStatus,
    reviewGateCount: row.reviewGateCount,
    createdBy: row.createdBy,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  });
}

function serializePricingAssumption(row: PricingAssumptionRow): PricingAssumption {
  return PricingAssumptionSchema.parse({
    ...row.payload,
    id: row.id,
    revenueScenarioId: row.revenueScenarioId,
    createdAt: toIso(row.createdAt),
  });
}

function serializeComfortConstraint(row: ComfortConstraintRow): ComfortConstraint {
  return ComfortConstraintSchema.parse({
    ...row.payload,
    id: row.id,
    revenueScenarioId: row.revenueScenarioId,
    createdAt: toIso(row.createdAt),
  });
}

async function loadRevenueScenarioBundle(
  db: Pick<Database, "select">,
  scenarioRow: RevenueScenarioRow,
): Promise<z.infer<typeof RevenueScenarioBundleSchema>> {
  const [assumptions, constraints] = await oneAfterAnother([
    db.select().from(pricingAssumptions).where(eq(pricingAssumptions.revenueScenarioId, scenarioRow.id)),
    db.select().from(comfortConstraints).where(eq(comfortConstraints.revenueScenarioId, scenarioRow.id)),
  ]);
  return RevenueScenarioBundleSchema.parse({
    scenario: serializeScenario(scenarioRow),
    pricingAssumptions: assumptions.map(serializePricingAssumption),
    comfortConstraints: constraints.map(serializeComfortConstraint),
  });
}

async function assertLinkedRecordsVenueCoherent(
  db: Database,
  input: {
    readonly venueId: string;
    readonly eventId?: string | null;
    readonly configurationId?: string | null;
    readonly quoteId?: string | null;
  },
): Promise<"ok" | "event" | "configuration" | "quote" | "venue_mismatch"> {
  if (input.eventId !== undefined && input.eventId !== null) {
    const [eventRow] = await db.select({ venueId: events.venueId })
      .from(events)
      .where(and(eq(events.id, input.eventId), isNull(events.deletedAt)))
      .limit(1);
    if (eventRow === undefined) return "event";
    if (eventRow.venueId !== input.venueId) return "venue_mismatch";
  }
  if (input.configurationId !== undefined && input.configurationId !== null) {
    const [configRow] = await db.select({ venueId: configurations.venueId })
      .from(configurations)
      .where(and(eq(configurations.id, input.configurationId), isNull(configurations.deletedAt)))
      .limit(1);
    if (configRow === undefined) return "configuration";
    if (configRow.venueId !== input.venueId) return "venue_mismatch";
  }
  if (input.quoteId !== undefined && input.quoteId !== null) {
    const [quoteRow] = await db.select({ venueId: quotes.venueId })
      .from(quotes)
      .where(and(eq(quotes.id, input.quoteId), isNull(quotes.deletedAt)))
      .limit(1);
    if (quoteRow === undefined) return "quote";
    if (quoteRow.venueId !== input.venueId) return "venue_mismatch";
  }
  return "ok";
}

export async function revenueScenarioRoutes(server: FastifyInstance, opts: { db: Database }): Promise<void> {
  const { db } = opts;

  server.post("/", { preHandler: [authenticate] }, async (request, reply) => {
    const parsed = CreateRevenueScenarioSchema.safeParse(request.body);
    if (!parsed.success) return validationError(reply, parsed.error.issues);
    if (!canWriteEvents(request.user, parsed.data.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }

    const linked = await assertLinkedRecordsVenueCoherent(db, parsed.data);
    if (linked !== "ok") {
      const code = linked === "venue_mismatch" ? "VENUE_MISMATCH" : "NOT_FOUND";
      return reply.status(linked === "venue_mismatch" ? 422 : 404).send({
        error: linked === "venue_mismatch" ? "Linked record belongs to a different venue" : `Linked ${linked} not found`,
        code,
      });
    }
    if (!(await venueStands(db, request.user, parsed.data.venueId))) return reply.status(404).send(VENUE_NOT_FOUND);

    const created = await db.transaction(async (tx) => {
      const [scenario] = await tx.insert(revenueScenarios).values({
        venueId: parsed.data.venueId,
        eventId: parsed.data.eventId ?? null,
        configurationId: parsed.data.configurationId ?? null,
        quoteId: parsed.data.quoteId ?? null,
        name: parsed.data.name,
        scenarioKind: parsed.data.scenarioKind,
        status: "draft",
        currency: parsed.data.currency,
        plannedGuestCount: parsed.data.plannedGuestCount,
        estimatedRevenueMinor: parsed.data.estimatedRevenueMinor,
        estimatedCostMinor: parsed.data.estimatedCostMinor,
        estimatedMarginMinor: parsed.data.estimatedRevenueMinor - parsed.data.estimatedCostMinor,
        comfortStatus: parsed.data.comfortStatus,
        reviewGateCount: parsed.data.reviewGateCount,
        createdBy: request.user.id,
      }).returning();
      if (scenario === undefined) return null;

      if (parsed.data.pricingAssumptions.length > 0) {
        await tx.insert(pricingAssumptions).values(parsed.data.pricingAssumptions.map((assumption) => ({
          revenueScenarioId: scenario.id,
          key: assumption.key,
          label: assumption.label,
          valueMinor: assumption.valueMinor ?? null,
          valueNumber: assumption.valueNumber === undefined || assumption.valueNumber === null
            ? null
            : assumption.valueNumber.toString(),
          valueText: assumption.valueText ?? null,
          source: assumption.source,
          payload: assumption,
        })));
      }

      if (parsed.data.comfortConstraints.length > 0) {
        await tx.insert(comfortConstraints).values(parsed.data.comfortConstraints.map((constraint) => ({
          revenueScenarioId: scenario.id,
          constraintType: constraint.constraintType,
          label: constraint.label,
          threshold: constraint.threshold === undefined || constraint.threshold === null ? null : constraint.threshold.toString(),
          actualValue: constraint.actualValue === undefined || constraint.actualValue === null ? null : constraint.actualValue.toString(),
          status: constraint.status,
          reviewRequired: constraint.reviewRequired,
          note: constraint.note ?? null,
          payload: constraint,
        })));
      }

      // The answer, read on the scenario's own connection before it commits.
      // Read after, it could be refused in a full pool: the scenario stood but
      // was answered 503, and sending it again made a second scenario.
      return loadRevenueScenarioBundle(tx, scenario);
    });

    if (created === null) {
      return reply.status(500).send({ error: "Failed to create revenue scenario", code: "REVENUE_SCENARIO_CREATE_FAILED" });
    }
    return reply.status(201).send({ data: created });
  });
}

export async function eventRevenueRoutes(server: FastifyInstance, opts: { db: Database }): Promise<void> {
  const { db } = opts;

  server.get("/:id/revenue-summary", { preHandler: [authenticate] }, async (request, reply) => {
    const params = IdParam.safeParse(request.params);
    if (!params.success) return validationError(reply, params.error.issues);
    if (!canEverManageCommercial(request.user)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }
    const [eventRow] = await db.select().from(events)
      .where(and(eq(events.id, params.data.id), isNull(events.deletedAt)))
      .limit(1);
    if (eventRow === undefined) {
      return reply.status(404).send({ error: "Event not found", code: "NOT_FOUND" });
    }
    if (!canManageCommercial(request.user, eventRow.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }

    const scenarioRows = await db.select()
      .from(revenueScenarios)
      .where(eq(revenueScenarios.eventId, eventRow.id))
      .orderBy(desc(revenueScenarios.updatedAt));
    return { data: summarizeRevenueScenarios({ eventId: eventRow.id, scenarios: scenarioRows.map(serializeScenario) }) };
  });
}

export async function analyticsRoutes(server: FastifyInstance, opts: { db: Database }): Promise<void> {
  const { db } = opts;

  server.get("/pipeline-summary", { preHandler: [authenticate] }, async (request, reply) => {
    const query = AnalyticsQuery.safeParse(request.query);
    if (!query.success) return validationError(reply, query.error.issues);
    const venueId = resolveVenueScope(request, reply, query.data.venueId, canManageCommercial);
    if (venueId === null) return;
    const pipeline = await loadPipelineSummary(db, venueId);
    return { data: pipeline };
  });

  server.get("/room-utilisation", { preHandler: [authenticate] }, async (request, reply) => {
    const query = AnalyticsQuery.safeParse(request.query);
    if (!query.success) return validationError(reply, query.error.issues);
    const venueId = resolveVenueScope(request, reply, query.data.venueId, canAccessInternalEvent);
    if (venueId === null) return;
    const rows = await loadRoomUtilisation(db, venueId);
    return { data: rows };
  });

  server.get("/venue-dashboard", { preHandler: [authenticate] }, async (request, reply) => {
    const query = AnalyticsQuery.safeParse(request.query);
    if (!query.success) return validationError(reply, query.error.issues);
    const venueId = resolveVenueScope(request, reply, query.data.venueId, canManageCommercial);
    if (venueId === null) return;
    const [pipeline, roomUtilisation, scenarioRows, constraintRows] = await Promise.all([
      loadPipelineSummary(db, venueId),
      loadRoomUtilisation(db, venueId),
      db.select().from(revenueScenarios).where(eq(revenueScenarios.venueId, venueId)).orderBy(desc(revenueScenarios.updatedAt)).limit(8),
      db
        .select({ constraint: comfortConstraints })
        .from(comfortConstraints)
        .innerJoin(revenueScenarios, eq(comfortConstraints.revenueScenarioId, revenueScenarios.id))
        .where(eq(revenueScenarios.venueId, venueId))
        .limit(20),
    ]);
    return {
      data: buildVenueDashboardAnalytics({
        generatedAt: new Date().toISOString(),
        pipeline,
        roomUtilisation,
        revenueScenarios: scenarioRows.map(serializeScenario),
        comfortConstraints: constraintRows.map((row) => serializeComfortConstraint(row.constraint)),
      }),
    };
  });
}

// Counted in PostgreSQL: the dashboard needs a venue's totals, not every
// proposal and enquiry row. Pipeline value comes from the SHARED definition
// (services/commercial-pipeline.ts, open opportunities), the same figure the
// Pipeline tab reads, rather than from quote totals.
async function loadPipelineSummary(db: Database, venueId: string) {
  const live = and(eq(proposals.venueId, venueId), isNull(proposals.deletedAt));
  const [pipelineValueMinor, proposalRows, [enquiryTotal], [acceptedTotal]] = await Promise.all([
    loadPipelineValueMinor(db, venueId),
    db.select({ status: proposals.status, count: sql<number>`count(*)`.mapWith(Number) })
      .from(proposals).where(live)
      .groupBy(proposals.status).orderBy(proposals.status),
    db.select({ count: sql<number>`count(*)`.mapWith(Number) }).from(enquiries).where(eq(enquiries.venueId, venueId)),
    // Proposals whose answer was acceptance: accepted now, or archived
    // straight from accepted (the office files a won proposal with Archive).
    // An archived proposal's answer is read as migration 0083 and a client's
    // link read it (routes/proposals.ts presentedStatus): the status its
    // newest move into archived came from. One a platform admin moved out of
    // accepted (to declined, withdrawn or sent) does not count, archived later
    // or not. This differs on purpose from everAccepted (routes/proposals.ts),
    // the delete lock, where any acceptance ever recorded is the safe rule.
    db.select({ count: sql<number>`count(*)`.mapWith(Number) }).from(proposals).where(and(live, or(
      eq(proposals.status, "accepted"),
      and(eq(proposals.status, "archived"), sql`(SELECT ${proposalStatusHistory.fromStatus} FROM ${proposalStatusHistory}
        WHERE ${proposalStatusHistory.proposalId} = ${outerColumn(proposals.id)} AND ${proposalStatusHistory.toStatus} = 'archived'
        ORDER BY ${proposalStatusHistory.createdAt} DESC LIMIT 1) = 'accepted'`),
    ))),
  ]);
  return buildPipelineSummary({
    pipelineValueMinor,
    enquiryCount: enquiryTotal?.count ?? 0,
    proposalStatusCounts: Object.fromEntries(proposalRows.map((row) => [row.status, row.count])),
    acceptedProposalCount: acceptedTotal?.count ?? 0,
  });
}

async function loadRoomUtilisation(db: Database, venueId: string): Promise<readonly z.infer<typeof RoomUtilisationRowSchema>[]> {
  // The window the utilisation figure is measured over: 90 of the venue's own
  // Diary days (04:00 to 04:00 on its clock) from its operational today, so
  // the same request made twice in one day returns the same denominator and
  // an evening past midnight is one day, not two.
  const [venueRow] = await db.select({ timezone: venues.timezone }).from(venues)
    .where(eq(venues.id, venueId)).limit(1);
  const timeZone = resolveRotaTimeZone(venueRow?.timezone);
  const window = roomUtilisationWindow(Date.now(), timeZone);

  const [roomRows, bookingRows, bottleneckRows] = await Promise.all([
    db.select({ spaceId: spaces.id, roomName: spaces.name }).from(spaces).where(and(eq(spaces.venueId, venueId), isNull(spaces.deletedAt))),
    // Only ACTIVE bookings overlapping the window. A released hold or a
    // cancelled booking is not demand, and a booking that ended last year is
    // not this quarter's utilisation. The window bounds the rows read; the
    // distinct-day count needs each booking's span, so it is taken here.
    db.select({
      spaceId: bookings.spaceId,
      kind: bookings.kind,
      startsAt: bookings.startsAt,
      endsAt: bookings.endsAt,
    }).from(bookings).where(and(
      eq(bookings.venueId, venueId),
      eq(bookings.status, "active"),
      isNull(bookings.deletedAt),
      lt(bookings.startsAt, window.endsAt),
      gt(bookings.endsAt, window.startsAt),
    )),
    // A scenario's review gates count against its layout's room; the layout
    // must belong to this venue (a soft-deleted layout still counts).
    db.select({
      spaceId: configurations.spaceId,
      reviewGateCount: sql<number>`sum(${revenueScenarios.reviewGateCount})`.mapWith(Number),
    }).from(revenueScenarios)
      .innerJoin(configurations, and(
        eq(configurations.id, revenueScenarios.configurationId),
        eq(configurations.venueId, venueId),
      ))
      .where(eq(revenueScenarios.venueId, venueId))
      .groupBy(configurations.spaceId),
  ]);

  return buildRoomUtilisationRows({
    rooms: roomRows.length > 0 ? roomRows : [{ spaceId: null, roomName: "Unassigned room" }],
    bookings: bookingRows,
    windowDates: window.dates,
    timeZone,
    reviewBottlenecksBySpaceId: new Map(bottleneckRows.map((row) => [row.spaceId, row.reviewGateCount])),
  });
}
