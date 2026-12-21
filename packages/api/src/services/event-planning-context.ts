import { and, asc, eq, inArray, isNotNull, isNull, or } from "drizzle-orm";
import {
  EVENT_PLANNING_CONTEXT_ENVELOPE,
  EVENT_PLANNING_CONTEXT_UNAVAILABLE_CODES,
  EventPlanningContextDataSchema,
  EventPlanningContextSchema,
  canAdjustVenueInventory,
  eventPlanningContextDigest,
  type EventPlanningAssessment,
  type EventPlanningContext,
  type EventPlanningContextUnavailable,
  type EventPlanningContextWithheld,
  type InventoryAssessment,
  type InventoryWindow,
} from "@omnitwin/types";
import type { Database } from "../db/client.js";
import { bookings, eventPhases, events, spaces, venueInventoryStock, venues } from "../db/schema.js";
import { canReadInventory, isClientSideRole } from "../utils/query.js";
import { readEventScheduleGrant } from "./client-event-schedule.js";
import { InventoryDecisionError, loadInventorySources } from "./inventory-reservation-source.js";
import { buildInventoryAssessment, commitmentsFor } from "./inventory-reservations.js";

type Reader = Parameters<typeof loadInventorySources>[0];
interface Span { readonly start: number; readonly end: number }

/** The stock assessment's own limit on one window (InventoryAssessmentQuerySchema). */
const ASSESSMENT_WINDOW_LIMIT_MS = 31 * 86_400_000;
const HOUR_MS = 3_600_000;

/** The event's occupied time: its booked rooms and timed phases, merged where
 *  they touch or overlap. */
function mergedSpans(spans: readonly Span[]): Span[] {
  const merged: Span[] = [];
  for (const span of [...spans].sort((left, right) => left.start - right.start || left.end - right.end)) {
    const last = merged.at(-1);
    if (last !== undefined && span.start <= last.end) merged[merged.length - 1] = { start: last.start, end: Math.max(last.end, span.end) };
    else merged.push(span);
  }
  return merged;
}

/**
 * Stock is assessed forward from now only: a window that has begun is wholly
 * "historical" to the assessment. A window the event is part-way through is
 * cut at the first start or end of one of its own bookings or phases that is
 * still ahead, so what is left of the event is still assessed. Where none is
 * ahead (one booking with no timed phases, or the stretch after the last
 * phase), it is cut at the next whole hour UTC instead. Either cut is a fixed
 * instant, not the clock, so repeated reads give the same windows (and
 * digests) until that instant passes; the hour's cut holds for up to an hour.
 * Each part is then cut into stretches the assessment accepts.
 */
export function assessmentWindows(spans: readonly Span[], now: number): InventoryWindow[] {
  const boundaries = [...new Set(spans.flatMap((span) => [span.start, span.end]))].sort((left, right) => left - right);
  const parts = mergedSpans(spans).flatMap((span): Span[] => {
    if (span.start >= now || span.end <= now) return [span];
    const cut = boundaries.find((instant) => instant >= now && instant < span.end) ?? Math.ceil(now / HOUR_MS) * HOUR_MS;
    // In the window's last hour nothing is left to cut off.
    return cut >= span.end ? [span] : [{ start: span.start, end: cut }, { start: cut, end: span.end }];
  });
  return parts.flatMap((part) => {
    const windows: InventoryWindow[] = [];
    for (let start = part.start; start < part.end; start += ASSESSMENT_WINDOW_LIMIT_MS) {
      const end = Math.min(part.end, start + ASSESSMENT_WINDOW_LIMIT_MS);
      windows.push({ startsAt: new Date(start).toISOString(), endsAt: new Date(end).toISOString() });
    }
    return windows;
  });
}

/** What the planner may see of one assessment: the figures for items the
 *  venue has counted or this event asks for, with this event's own approved
 *  allocation in each stretch. Sources, issues, remedies and every other
 *  event's or commitment's identity stay on the server. */
function eventAssessment(assessment: InventoryAssessment, eventId: string): EventPlanningAssessment {
  const ownSources = assessment.sources.filter((source) => source.eventId === eventId);
  const own = new Map(ownSources.flatMap(commitmentsFor).map((commitment) => [commitment.id, commitment.quantity]));
  const asked = new Set(ownSources.flatMap((source) => [...source.demands, ...(source.approvedRelease?.demands ?? [])])
    .map((demand) => demand.assetDefinitionId));
  return {
    window: assessment.window,
    coverage: assessment.coverage,
    demandScope: assessment.demandScope,
    assessmentDigest: assessment.assessmentDigest,
    items: assessment.items.filter((item) => item.stockRevision !== null || asked.has(item.assetDefinitionId)).map((item) => ({
      assetDefinitionId: item.assetDefinitionId,
      stockRevision: item.stockRevision,
      unavailableReason: item.unavailableReason,
      segments: item.availability === null ? null : item.availability.segments.map((segment) => ({
        startsAt: segment.startsAt,
        endsAt: segment.endsAt,
        totalQuantity: segment.totalQuantity,
        usableQuantity: segment.usableQuantity,
        ownQuantity: segment.commitmentIds.reduce((sum, id) => sum + (own.get(id) ?? 0), 0),
        remainingQuantity: segment.remainingQuantity,
        shortageQuantity: segment.shortageQuantity,
      })),
    })),
  };
}

async function readStockAssessments(tx: Reader, venueId: string, eventId: string, spans: readonly Span[], now: Date) {
  const assessments: EventPlanningAssessment[] = [];
  for (const window of assessmentWindows(spans, now.getTime())) {
    const loaded = await loadInventorySources(tx, venueId, window);
    assessments.push(eventAssessment(buildInventoryAssessment(loaded, venueId, window, now.toISOString()), eventId));
  }
  return assessments;
}

/**
 * One event's planning context for the person asking, or null for every
 * refusal alike (no such event, another venue's, no live link, an unlinked
 * layout). The reader, the grant and every row are read in one read-only
 * repeatable-read transaction. The venue is the event's own; nothing the
 * caller sends names a venue or a time range. This read writes nothing.
 *
 * What each reader gets is today's permission, nothing wider: the house
 * (canManageVenue) sees a hold's rank and joint flag, the client's side does
 * not; stock holdings follow canReadInventory, except that the client's side
 * (a client or a legacy planner) is shown no stock here; stock assessments
 * follow canAdjustVenueInventory (the venue's administrators and managers).
 *
 * When the venue's stock assessment refuses to assess (more source records
 * than it verifies, or a stored reservation scope that does not add up), the
 * answer still goes out with everything else: its assessments are null and
 * `unavailable` names them with the refusal's code. `onAssessmentUnavailable`
 * is told, so the caller can log what a 200 would otherwise hide.
 */
export async function loadEventPlanningContext(
  db: Database,
  userId: string,
  eventId: string,
  configurationId?: string,
  onAssessmentUnavailable?: (error: InventoryDecisionError) => void,
): Promise<EventPlanningContext | null> {
  return db.transaction(async (tx) => {
    const grant = await readEventScheduleGrant(tx, userId, eventId, configurationId);
    if (grant === null) return null;
    const now = new Date();
    const venueId = grant.context.venue.id;
    const id = grant.context.event.id;

    const [record] = await tx.select({
      venue: { id: venues.id, slug: venues.slug, name: venues.name, timezone: venues.timezone, updatedAt: venues.updatedAt },
      event: {
        id: events.id, venueId: events.venueId, name: events.name, eventType: events.eventType, status: events.status,
        // The working guest count only. No read serves the guaranteed,
        // expected or set-for headcounts today; neither does this one.
        startsAt: events.startsAt, endsAt: events.endsAt, guestCount: events.guestCount, updatedAt: events.updatedAt,
      },
    }).from(events).innerJoin(venues, eq(venues.id, events.venueId))
      .where(and(eq(events.id, id), eq(events.venueId, venueId))).limit(1);
    if (record === undefined) return null;

    const room = { id: spaces.id, slug: spaces.slug, name: spaces.name };
    // Booked rooms: the event's active holds and ink in this venue's live rooms.
    const slotRows = await tx.select({
      bookingId: bookings.id, kind: bookings.kind, rank: bookings.rank, jointFlag: bookings.jointFlag,
      room, startsAt: bookings.startsAt, endsAt: bookings.endsAt, updatedAt: bookings.updatedAt,
    }).from(bookings)
      .innerJoin(spaces, and(eq(spaces.id, bookings.spaceId), eq(spaces.venueId, venueId), isNull(spaces.deletedAt)))
      .where(and(eq(bookings.eventId, id), eq(bookings.venueId, venueId), eq(bookings.status, "active"),
        isNull(bookings.deletedAt), inArray(bookings.kind, ["hold", "ink"])))
      .orderBy(asc(bookings.startsAt), asc(bookings.id));

    // Phases in sort order; a phase tied to a room that is gone or not this
    // venue's is left out, as the client schedule leaves it out.
    const phaseRows = await tx.select({
      id: eventPhases.id, room, name: eventPhases.name, templateKey: eventPhases.templateKey,
      startsAt: eventPhases.startsAt, durationMinutes: eventPhases.durationMinutes, updatedAt: eventPhases.updatedAt,
    }).from(eventPhases)
      .leftJoin(spaces, and(eq(spaces.id, eventPhases.spaceId), eq(spaces.venueId, venueId), isNull(spaces.deletedAt)))
      .where(and(eq(eventPhases.eventId, id), or(isNull(eventPhases.spaceId), isNotNull(spaces.id))))
      .orderBy(asc(eventPhases.sortOrder), asc(eventPhases.id));

    const showsRank = grant.managesVenue;
    // The client's side is shown no stock in this read. The venue's stock
    // read admits a legacy planner whose account carries the venue; a planner
    // and a client are meant to be alike, so here neither reads it.
    const readsStock = !isClientSideRole(grant.actor.role) && canReadInventory(grant.actor, venueId);
    const assesses = readsStock && canAdjustVenueInventory({ userId, role: grant.actor.role, venueId: grant.actor.venueId }, venueId);
    const withheld: EventPlanningContextWithheld[] = [
      ...(showsRank ? [] : ["rank" as const]),
      ...(readsStock ? [] : ["stock" as const]),
      ...(assesses ? [] : ["assessments" as const]),
    ];

    const spans: Span[] = [
      ...slotRows.map((slot) => ({ start: slot.startsAt.getTime(), end: slot.endsAt.getTime() })),
      ...phaseRows.flatMap((phase) => phase.startsAt === null || phase.durationMinutes <= 0 ? []
        : [{ start: phase.startsAt.getTime(), end: phase.startsAt.getTime() + phase.durationMinutes * 60_000 }]),
    ].filter((span) => span.start < span.end);

    const holdings = readsStock ? await tx.select({
      assetDefinitionId: venueInventoryStock.assetDefinitionId,
      revision: venueInventoryStock.revision,
      ownedQuantity: venueInventoryStock.ownedQuantity,
    }).from(venueInventoryStock).where(eq(venueInventoryStock.venueId, venueId))
      .orderBy(asc(venueInventoryStock.assetDefinitionId)) : null;

    let assessments: EventPlanningAssessment[] | null = null;
    const unavailable: EventPlanningContextUnavailable[] = [];
    if (assesses) {
      try {
        assessments = await readStockAssessments(tx, venueId, id, spans, now);
      } catch (error) {
        // The assessment's own two refusals take only the assessments from
        // the answer: both are raised by its checks between queries, so the
        // snapshot is intact and everything read above stands. Anything else
        // is passed on, a missing venue included (the grant found the venue
        // in this same snapshot, so that one cannot happen here).
        if (!(error instanceof InventoryDecisionError)) throw error;
        const refused = error.code;
        const code = EVENT_PLANNING_CONTEXT_UNAVAILABLE_CODES.find((known) => known === refused);
        if (code === undefined) throw error;
        onAssessmentUnavailable?.(error);
        unavailable.push({ part: "assessments", code });
      }
    }
    const stock = holdings === null ? null : { holdings, assessments };

    const data = EventPlanningContextDataSchema.parse({
      venue: { ...record.venue, updatedAt: record.venue.updatedAt.toISOString() },
      event: {
        ...record.event,
        startsAt: record.event.startsAt?.toISOString() ?? null,
        endsAt: record.event.endsAt?.toISOString() ?? null,
        // The stored count defaults to 0, so 0 cannot be told from "never
        // stated"; it is sent as unknown, never as a headcount of none.
        guestCount: record.event.guestCount > 0 ? record.event.guestCount : null,
        updatedAt: record.event.updatedAt.toISOString(),
      },
      slots: slotRows.map((slot) => ({
        kind: slot.kind,
        bookingId: slot.bookingId,
        room: slot.room,
        startsAt: slot.startsAt.toISOString(),
        endsAt: slot.endsAt.toISOString(),
        updatedAt: slot.updatedAt.toISOString(),
        rank: showsRank && slot.kind === "hold" ? slot.rank : null,
        jointFlag: showsRank && slot.kind === "hold" ? slot.jointFlag : null,
      })),
      phases: phaseRows.map((phase) => ({
        ...phase,
        startsAt: phase.startsAt?.toISOString() ?? null,
        endsAt: phase.startsAt === null ? null : new Date(phase.startsAt.getTime() + phase.durationMinutes * 60_000).toISOString(),
        updatedAt: phase.updatedAt.toISOString(),
      })),
      stock,
    });
    return EventPlanningContextSchema.parse({
      envelope: EVENT_PLANNING_CONTEXT_ENVELOPE,
      serverNow: now.toISOString(),
      digest: eventPlanningContextDigest(data, withheld),
      withheld,
      unavailable,
      data,
    });
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}
