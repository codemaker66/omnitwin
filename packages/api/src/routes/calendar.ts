import type { FastifyInstance, FastifyReply } from "fastify";
import { and, asc, eq, gt, inArray, isNotNull, isNull, lt, notInArray, sql } from "drizzle-orm";
import {
  CalendarQuerySchema,
  CalendarResponseSchema,
  CONTESTED_HORIZON_DAYS,
  CONTESTED_LIMIT,
  DECISIONS_DUE_HORIZON_DAYS,
  DECISIONS_DUE_LIMIT,
  EVENT_ENDED_STATUSES,
  NEXT_ACTIONS_DUE_HORIZON_DAYS,
  NEXT_ACTIONS_DUE_LIMIT,
  READY_TO_CONFIRM_LIMIT,
  deriveBookingState,
  eventDisplayName,
  resolveRotaTimeZone,
  type CalendarBookingEntry,
  type CalendarEntry,
  type CalendarPhaseEventBooking,
  type CalendarQuery,
  type CalendarResponse,
} from "@omnitwin/types";
import { bookings, eventPhases, events, spaces, turnaroundRules, users, venues } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { authenticate } from "../middleware/auth.js";
import { outerColumn } from "../utils/outer-column.js";
import { canReadDiary } from "../utils/query.js";
import { userDisplayName } from "../utils/user-display-name.js";
import {
  detectCalendarConflicts,
  type ConflictBookingInput,
  type ConflictPhaseInput,
} from "../services/calendar-conflicts.js";
import { readyBookings } from "../services/booking-readiness.js";
import { confirmRuleOf } from "../services/confirm-rule.js";
import { contestedDates } from "../services/contested-dates.js";

// ---------------------------------------------------------------------------
// GET /calendar — the Diary's shared read model (T-489; Canon §12 P0).
//
// One endpoint every view shares (board, day, week, avails): the venue's
// rooms as lanes, entries (bookings of every kind/status in range plus
// room-scoped timed phases — the Occupancy Footprint), and the conflict
// engine's report computed over the same data in the same request. Rendering
// choices (hiding exits, collapsing prospects) belong to views, not to this
// truth surface; only soft-deleted rows are excluded.
//
// Overlap semantics are half-open: an entry appears iff
// startsAt < to AND endsAt > from.
// ---------------------------------------------------------------------------

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

/** A bound on the live bookings the contested read scans: far above a
 *  venue's year. They come soonest first, so the dates listed stay whole;
 *  only the total could fall short past it. */
const CONTESTED_SCAN_LIMIT = 5000;

// Explicit column map, NOT db.select().from(...): adding a join to a bare
// select() silently changes Drizzle's row shape to nested
// { bookings: {...}, events: {...} } and every flat row.* read would break.
// The left joins enrich each booking with its event's card-face fields (name,
// client, guest count) and its owner's name in the same round-trip — the
// route's own latency rule. Shared by the range read and the decisions list,
// so both carry exactly the same entry.
const BOOKING_ENTRY_COLUMNS = {
  id: bookings.id,
  spaceId: bookings.spaceId,
  kind: bookings.kind,
  status: bookings.status,
  title: bookings.title,
  eventType: bookings.eventType,
  startsAt: bookings.startsAt,
  endsAt: bookings.endsAt,
  rank: bookings.rank,
  jointFlag: bookings.jointFlag,
  decisionAt: bookings.decisionAt,
  ownerUserId: bookings.ownerUserId,
  nextAction: bookings.nextAction,
  nextActionDueAt: bookings.nextActionDueAt,
  eventId: bookings.eventId,
  seriesId: bookings.seriesId,
  notes: bookings.notes,
  deletedAt: bookings.deletedAt,
  eventName: events.name,
  // What the event is called when it was stored without a name (eventNameFor).
  eventOccasion: events.eventType,
  eventStartsAt: events.startsAt,
  eventClientName: events.clientName,
  eventGuestCount: events.guestCount,
  ownerName: userDisplayName,
};

interface BookingEntryRow {
  readonly id: string;
  readonly spaceId: string;
  readonly kind: CalendarBookingEntry["kind"];
  readonly status: CalendarBookingEntry["status"];
  readonly title: string;
  readonly eventType: string | null;
  readonly startsAt: Date;
  readonly endsAt: Date;
  readonly rank: number | null;
  readonly jointFlag: boolean;
  readonly decisionAt: Date | null;
  readonly ownerUserId: string | null;
  readonly nextAction: string | null;
  readonly nextActionDueAt: Date | null;
  readonly eventId: string | null;
  readonly seriesId: string | null;
  readonly notes: string | null;
  readonly eventName: string | null;
  readonly eventOccasion: string | null;
  readonly eventStartsAt: Date | null;
  readonly eventClientName: string | null;
  readonly eventGuestCount: number | null;
  readonly ownerName: string | null;
}

/**
 * What a phase's event has on the Diary, across all its bookings whatever
 * their dates: "ink" while a confirmed booking of it is live, else "hold"
 * while a provisional option is, else null. The Day Board's building reads
 * it for a phase whose booking is not on the board (tomorrow's setup
 * tonight): an event with neither needs no building, and one only held is
 * provisional. Live is the Diary's rule (isLiveBooking). The subqueries
 * alias their table, so each column binds to the row meant
 * (utils/outer-column.ts); bookings_event_idx serves them.
 */
const PHASE_EVENT_BOOKING = sql<string | null>`case
  when exists (select 1 from "bookings" as live where live."event_id" = ${outerColumn(events.id)}
    and live."kind" = 'ink' and live."status" = 'active' and live."deleted_at" is null) then 'ink'
  when exists (select 1 from "bookings" as live where live."event_id" = ${outerColumn(events.id)}
    and live."kind" = 'hold' and live."status" = 'active' and live."deleted_at" is null) then 'hold'
end`;

function phaseEventBooking(value: string | null): CalendarPhaseEventBooking | null {
  return value === "ink" || value === "hold" ? value : null;
}

function toBookingEntry(row: BookingEntryRow, timeZone: string): CalendarBookingEntry {
  return {
    entryType: "booking",
    id: row.id,
    spaceId: row.spaceId,
    kind: row.kind,
    status: row.status,
    state: deriveBookingState(row.kind, row.status),
    title: row.title,
    eventType: row.eventType,
    startsAt: row.startsAt.toISOString(),
    endsAt: row.endsAt.toISOString(),
    rank: row.rank,
    jointFlag: row.jointFlag,
    decisionAt: row.decisionAt === null ? null : row.decisionAt.toISOString(),
    ownerUserId: row.ownerUserId,
    nextAction: row.nextAction,
    nextActionDueAt: row.nextActionDueAt === null ? null : row.nextActionDueAt.toISOString(),
    eventId: row.eventId,
    seriesId: row.seriesId,
    // Command Centre card face (C1): the joined event's name/client/guests
    // (null when the booking has no live event) and the booking's own
    // margin note. All optional on the schema — older clients strip them.
    // An event stored without a name (made before eventNameFor named every
    // new one) is named by its occasion and the venue's day, for display
    // only: the Diary's rows do not carry the event's own start to name it by.
    eventName: row.eventName === null
      ? null
      : eventDisplayName({ name: row.eventName, eventType: row.eventOccasion, startsAt: row.eventStartsAt }, timeZone),
    clientName: row.eventClientName,
    guestCount: row.eventGuestCount,
    notes: row.notes,
    // The owner as a person, not a uuid (T-619). Null when the booking has
    // no owner or that user row is gone — the drawer then says so rather
    // than printing an identifier nobody can act on.
    ownerName: row.ownerName,
  };
}

function validationError(reply: FastifyReply, details: unknown): FastifyReply {
  return reply.status(400).send({
    error: "Validation failed",
    code: "VALIDATION_ERROR",
    details,
  });
}

/** Fastify query strings arrive as strings; spaceIds may be comma-separated
 *  or repeated. Normalise before Zod sees it. */
function normaliseQuery(raw: unknown): Record<string, unknown> {
  if (typeof raw !== "object" || raw === null) return {};
  const query = { ...(raw as Record<string, unknown>) };
  const spaceIds = query["spaceIds"];
  if (typeof spaceIds === "string") {
    query["spaceIds"] = spaceIds
      .split(",")
      .map((value) => value.trim())
      .filter((value) => value.length > 0);
  }
  return query;
}

export async function calendarRoutes(
  server: FastifyInstance,
  opts: { db: Database },
): Promise<void> {
  const { db } = opts;

  server.get("", { preHandler: [authenticate] }, async (request, reply) => {
    const parsed = CalendarQuerySchema.safeParse(normaliseQuery(request.query));
    if (!parsed.success) return validationError(reply, parsed.error.issues);
    const query: CalendarQuery = parsed.data;

    if (!canReadDiary(request.user, query.venueId)) {
      return reply.status(403).send({ error: "Forbidden", code: "FORBIDDEN" });
    }

    const from = new Date(query.from);
    const to = new Date(query.to);

    const [venueSpaces, [venue]] = await Promise.all([
      db
        .select({
          id: spaces.id,
          name: spaces.name,
          slug: spaces.slug,
          sortOrder: spaces.sortOrder,
        })
        .from(spaces)
        .where(and(eq(spaces.venueId, query.venueId), isNull(spaces.deletedAt)))
        .orderBy(asc(spaces.sortOrder), asc(spaces.name)),
      // The venue's own days decide which of an event's bookings in a room
      // are one stay there (services/calendar-conflicts.ts).
      db.select({ slug: venues.slug, timeZone: venues.timezone }).from(venues).where(eq(venues.id, query.venueId)).limit(1),
    ]);
    // A zone no clock knows is read as the house's, as the rota reads it (review Y4).
    const timeZone = resolveRotaTimeZone(venue?.timeZone);

    const knownSpaceIds = new Set(venueSpaces.map((space) => space.id));
    const requestedSpaceIds = query.spaceIds?.filter((id) => knownSpaceIds.has(id));
    if (query.spaceIds !== undefined && (requestedSpaceIds?.length ?? 0) === 0) {
      return validationError(reply, [
        { path: ["spaceIds"], message: "No requested space belongs to this venue." },
      ]);
    }
    const laneSpaceIds =
      requestedSpaceIds === undefined ? [...knownSpaceIds] : requestedSpaceIds;
    const rooms =
      requestedSpaceIds === undefined
        ? venueSpaces
        : venueSpaces.filter((space) => requestedSpaceIds.includes(space.id));

    if (laneSpaceIds.length === 0) {
      const emptyResponse: CalendarResponse = CalendarResponseSchema.parse({
        venueId: query.venueId,
        venueSlug: venue?.slug,
        range: { from: from.toISOString(), to: to.toISOString() },
        rooms: [],
        entries: [],
        conflicts: detectCalendarConflicts({ bookings: [], phases: [], turnaroundRules: [], timeZone }),
        decisionsDue: { holds: [], total: 0 },
      });
      return { data: emptyResponse };
    }

    // The venue-wide decisions list (T-619): every active provisional hold in
    // the venue's rooms whose decision date has passed or falls within the
    // horizon, WHATEVER the booking's own date — a hold six months out whose
    // decision is due on Friday belongs on this week's board. Not narrowed by
    // `spaceIds`: the list is the venue's, not the lanes'. Served by
    // bookings_venue_decision_idx.
    const decisionHorizon = new Date(Date.now() + DECISIONS_DUE_HORIZON_DAYS * DAY_MS);
    // Needs attention, venue-wide (roadmap N3): the same, for holds whose next
    // action is overdue or due within the horizon. Served by
    // bookings_venue_next_action_idx.
    const nextActionHorizon = new Date(Date.now() + NEXT_ACTIONS_DUE_HORIZON_DAYS * DAY_MS);
    // Contested dates, venue-wide (roadmap N3): the live holds and confirmed
    // bookings from now to the horizon, read lean in one scan and grouped by
    // contestedDates(); full entries are read after for the dates shown. A
    // correlated lookup for crossing bookings would have scanned each room's
    // whole history once per booking, on the endpoint every view polls.
    const contestedFrom = new Date();
    const contestedHorizon = new Date(contestedFrom.getTime() + CONTESTED_HORIZON_DAYS * DAY_MS);
    const liveContestConditions = and(
      eq(bookings.venueId, query.venueId),
      isNull(bookings.deletedAt),
      inArray(bookings.spaceId, [...knownSpaceIds]),
      eq(bookings.status, "active"),
      inArray(bookings.kind, ["hold", "ink"]),
      gt(bookings.endsAt, contestedFrom),
      lt(bookings.startsAt, contestedHorizon),
    );

    // The reads are independent — one round-trip of latency, not seven
    // (review finding: this is the endpoint every calendar view polls).
    const [bookingRows, phaseRows, ruleRows, decisionRows, nextActionRows, liveRows, confirmRule] = await Promise.all([
      db
        .select(BOOKING_ENTRY_COLUMNS)
        .from(bookings)
        .leftJoin(events, and(eq(bookings.eventId, events.id), isNull(events.deletedAt)))
        .leftJoin(users, eq(bookings.ownerUserId, users.id))
        .where(
          and(
            eq(bookings.venueId, query.venueId),
            isNull(bookings.deletedAt),
            inArray(bookings.spaceId, laneSpaceIds),
            lt(bookings.startsAt, to),
            gt(bookings.endsAt, from),
          ),
        )
        .orderBy(asc(bookings.startsAt), asc(bookings.id)),
      // Room-scoped, timed phases joined to their event: endsAt is derived
      // from durationMinutes in SQL so the overlap window stays half-open
      // and exact. An event that ended (lost: every option went; cancelled)
      // occupies no room, so its phases neither paint nor conflict: since
      // the bind, a released hold's event is lost the moment it goes.
      db
        .select({
          id: eventPhases.id,
          spaceId: eventPhases.spaceId,
          templateKey: eventPhases.templateKey,
          name: eventPhases.name,
          sortOrder: eventPhases.sortOrder,
          startsAt: eventPhases.startsAt,
          durationMinutes: eventPhases.durationMinutes,
          eventId: events.id,
          eventName: events.name,
          eventType: events.eventType,
          eventBooking: PHASE_EVENT_BOOKING,
          eventStartsAt: events.startsAt,
        })
        .from(eventPhases)
        .innerJoin(events, eq(eventPhases.eventId, events.id))
        .where(
          and(
            eq(events.venueId, query.venueId),
            isNull(events.deletedAt),
            notInArray(events.status, [...EVENT_ENDED_STATUSES]),
            isNotNull(eventPhases.spaceId),
            isNotNull(eventPhases.startsAt),
            inArray(eventPhases.spaceId, laneSpaceIds),
            lt(eventPhases.startsAt, to),
            gt(
              sql`${eventPhases.startsAt} + make_interval(mins => ${eventPhases.durationMinutes})`,
              from,
            ),
          ),
        )
        .orderBy(asc(eventPhases.startsAt), asc(eventPhases.id)),
      db
        .select({
          spaceId: turnaroundRules.spaceId,
          eventType: turnaroundRules.eventType,
          name: turnaroundRules.name,
          minutes: turnaroundRules.minutes,
          isActive: turnaroundRules.isActive,
        })
        .from(turnaroundRules)
        .where(and(eq(turnaroundRules.venueId, query.venueId), isNull(turnaroundRules.deletedAt))),
      db
        .select({
          ...BOOKING_ENTRY_COLUMNS,
          // Window functions run before LIMIT, so this is every matching
          // hold, not just the page that travels.
          total: sql<number>`count(*) over ()`.mapWith(Number),
        })
        .from(bookings)
        .leftJoin(events, and(eq(bookings.eventId, events.id), isNull(events.deletedAt)))
        .leftJoin(users, eq(bookings.ownerUserId, users.id))
        .where(
          and(
            eq(bookings.venueId, query.venueId),
            isNull(bookings.deletedAt),
            inArray(bookings.spaceId, [...knownSpaceIds]),
            eq(bookings.kind, "hold"),
            eq(bookings.status, "active"),
            isNotNull(bookings.decisionAt),
            lt(bookings.decisionAt, decisionHorizon),
          ),
        )
        .orderBy(asc(bookings.decisionAt), asc(bookings.id))
        .limit(DECISIONS_DUE_LIMIT),
      db
        .select({
          ...BOOKING_ENTRY_COLUMNS,
          total: sql<number>`count(*) over ()`.mapWith(Number),
        })
        .from(bookings)
        .leftJoin(events, and(eq(bookings.eventId, events.id), isNull(events.deletedAt)))
        .leftJoin(users, eq(bookings.ownerUserId, users.id))
        .where(
          and(
            eq(bookings.venueId, query.venueId),
            isNull(bookings.deletedAt),
            inArray(bookings.spaceId, [...knownSpaceIds]),
            eq(bookings.kind, "hold"),
            eq(bookings.status, "active"),
            isNotNull(bookings.nextActionDueAt),
            lt(bookings.nextActionDueAt, nextActionHorizon),
          ),
        )
        .orderBy(asc(bookings.nextActionDueAt), asc(bookings.id))
        .limit(NEXT_ACTIONS_DUE_LIMIT),
      db
        .select({
          id: bookings.id,
          spaceId: bookings.spaceId,
          kind: bookings.kind,
          status: bookings.status,
          startsAt: bookings.startsAt,
          endsAt: bookings.endsAt,
          rank: bookings.rank,
        })
        .from(bookings)
        .where(liveContestConditions)
        .orderBy(asc(bookings.startsAt), asc(bookings.id))
        .limit(CONTESTED_SCAN_LIMIT),
      confirmRuleOf(db, query.venueId),
    ]);
    // Names read the venue's clock too, read once above: an event stored without
    // a name is named by the venue's own day of its start (eventNameFor).

    // The dates found among the lean rows; full entries only for those shown.
    const contestedFound = contestedDates(liveRows.map((row) => ({
      ...row,
      startsAt: row.startsAt.toISOString(),
      endsAt: row.endsAt.toISOString(),
    })));
    const shownIds = contestedFound.slice(0, CONTESTED_LIMIT).flatMap((date) => date.bookings.map((booking) => booking.id));
    const contestedRows = shownIds.length === 0 ? [] : await db
      .select(BOOKING_ENTRY_COLUMNS)
      .from(bookings)
      .leftJoin(events, and(eq(bookings.eventId, events.id), isNull(events.deletedAt)))
      .leftJoin(users, eq(bookings.ownerUserId, users.id))
      .where(and(liveContestConditions, inArray(bookings.id, shownIds)));

    const conflictBookings: ConflictBookingInput[] = bookingRows.map((row) => ({
      id: row.id,
      spaceId: row.spaceId,
      kind: row.kind,
      status: row.status,
      title: row.title,
      eventType: row.eventType,
      startsAt: row.startsAt,
      endsAt: row.endsAt,
      rank: row.rank,
      jointFlag: row.jointFlag,
      eventId: row.eventId,
      deletedAt: row.deletedAt,
    }));

    // Ready to confirm, venue-wide (T-1116), whatever each booking's own date:
    // only where the venue has set a rule. Where it has none the answer has no
    // such list, and nothing is called ready.
    const ready = confirmRule === null ? null : await readyBookings(db, query.venueId, confirmRule, new Date());
    const readyIds = (ready ?? []).slice(0, READY_TO_CONFIRM_LIMIT).map((booking) => booking.id);
    const readyRows = readyIds.length === 0 ? [] : await db
      .select(BOOKING_ENTRY_COLUMNS)
      .from(bookings)
      .leftJoin(events, and(eq(bookings.eventId, events.id), isNull(events.deletedAt)))
      .leftJoin(users, eq(bookings.ownerUserId, users.id))
      // One released or confirmed in between simply leaves the list.
      .where(and(
        inArray(bookings.id, readyIds),
        isNull(bookings.deletedAt),
        eq(bookings.status, "active"),
        inArray(bookings.kind, ["hold", "prospect"]),
      ))
      .orderBy(asc(bookings.startsAt), asc(bookings.id));

    const conflictPhases: ConflictPhaseInput[] = [];
    const phaseEntries: CalendarEntry[] = [];
    for (const row of phaseRows) {
      if (row.spaceId === null || row.startsAt === null) continue;
      const endsAt = new Date(row.startsAt.getTime() + row.durationMinutes * MINUTE_MS);
      // As on a booking's card: an event stored without a name is named by
      // its occasion and the venue's day, here and in the conflicts' words.
      const eventName = eventDisplayName({ name: row.eventName, eventType: row.eventType, startsAt: row.eventStartsAt }, timeZone);
      conflictPhases.push({
        id: row.id,
        spaceId: row.spaceId,
        eventId: row.eventId,
        eventName,
        name: row.name,
        eventType: row.eventType,
        startsAt: row.startsAt,
        endsAt,
        eventBooking: phaseEventBooking(row.eventBooking),
      });
      phaseEntries.push({
        entryType: "phase",
        id: row.id,
        spaceId: row.spaceId,
        eventId: row.eventId,
        eventName,
        eventType: row.eventType,
        name: row.name,
        startsAt: row.startsAt.toISOString(),
        endsAt: endsAt.toISOString(),
        sortOrder: row.sortOrder,
        eventBooking: phaseEventBooking(row.eventBooking),
        // The day board reads a clear-down as one by this, never by its name.
        templateKey: row.templateKey,
      });
    }

    const bookingEntries: CalendarEntry[] = bookingRows.map((row) => toBookingEntry(row, timeZone));
    // Grouped again from the full entries: a booking released in between
    // simply leaves its date, as the next read would show.
    const contested = contestedDates(contestedRows.map((row) => toBookingEntry(row, timeZone)));

    const entries = [...bookingEntries, ...phaseEntries].sort((a, b) => {
      if (a.startsAt !== b.startsAt) return a.startsAt < b.startsAt ? -1 : 1;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });

    const conflicts = detectCalendarConflicts({
      bookings: conflictBookings,
      phases: conflictPhases,
      turnaroundRules: ruleRows,
      timeZone,
    });

    const response: CalendarResponse = CalendarResponseSchema.parse({
      venueId: query.venueId,
      venueSlug: venue?.slug,
      range: { from: from.toISOString(), to: to.toISOString() },
      rooms,
      entries,
      conflicts,
      // The same rows the conflict engine just resolved — exposed so clients
      // can draw guideline buffers for positions that don't exist yet (the
      // When ribbon). Guidance for the team's judgement, never an enforced
      // gap; the engine's advisory-only stance is unchanged.
      turnaroundRules: ruleRows,
      decisionsDue: {
        holds: decisionRows.map((row) => toBookingEntry(row, timeZone)),
        total: decisionRows[0]?.total ?? 0,
      },
      nextActionsDue: {
        holds: nextActionRows.map((row) => toBookingEntry(row, timeZone)),
        total: nextActionRows[0]?.total ?? 0,
      },
      contested: {
        dates: contested.slice(0, CONTESTED_LIMIT),
        total: Math.max(contestedFound.length, contested.length),
      },
      ...(ready === null ? {} : {
        readyToConfirm: {
          bookings: readyRows.map((row) => toBookingEntry(row, timeZone)),
          total: Math.max(ready.length - (readyIds.length - readyRows.length), readyRows.length),
        },
      }),
    });
    return { data: response };
  });
}
