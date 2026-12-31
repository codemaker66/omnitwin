import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { eq, and, inArray, isNull, lt, ne, sql } from "drizzle-orm";
import type { Database } from "../db/client.js";
import {
  configurations,
  events,
  hallkeeperProgress,
  hallkeeperUnticks,
  users,
} from "../db/schema.js";
import { assembleSheetDataV2, ApprovedSnapshotUnavailableError, eventOfHours, eventsGoingAhead, linkedEventIds, sheetAsServed, type SheetDataV2Internal } from "../services/hallkeeper-sheet-v2-data.js";
import { generateSheetPdfV2 } from "../services/hallkeeper-pdf-v2.js";
import { authenticate } from "../middleware/auth.js";
import type { JwtUser } from "../middleware/auth.js";
import { canAccessInternalEvent, canAccessResource, canChangeSheetLine, canManageVenue } from "../utils/query.js";
import { RETRY_ANSWER, isUniqueViolation, lockConflictOf } from "../utils/sql-state.js";
import { resolveProgressMutation, checkedStateAfter, progressEventFor, tickTurnKey, tickedBeforeUntick, type SheetRow } from "../lib/hallkeeper-progress.js";
import { FOR_THE_VENUE, givenToThisNote, layChangesOver, noteChangeOf, noteChangeSince, type ChangesHeld, type LineChangeRecord, type LineChangesReader } from "../lib/sheet-line-changes.js";
import { changeSheetLine, lookedAtLineChanges, type ChangeLineOutcome } from "../services/change-sheet-line.js";
import { changesInForce, changesOnOtherPlans, lineChangesFor } from "../services/sheet-line-changes.js";
import { summarizeSheet } from "../lib/hallkeeper-summary.js";
import { eventsLetInTo } from "../services/event-participation.js";
import { buildSheetPaperCheck } from "../services/sheet-paper-check.js";
import { changeoverBetween } from "../lib/changeover.js";
import { ChangeSheetLineSchema, ChangeoverQuerySchema, EVENT_ENDED_STATUSES, LookedAtLineChangesSchema, TICK_CHECKED_SINCE, TICK_CLEARED_SINCE, TICK_EVENT_NOT_SERVED, TICK_NOTE_CHANGED_SINCE, type HallkeeperSheetV2, type TickClearedSince, type TickNoteChangedSince } from "@omnitwin/types";

// ---------------------------------------------------------------------------
// Hallkeeper sheet routes — v2 end-to-end
//
// Endpoints (all authenticated):
//   GET   /hallkeeper/:configId/sheet     → portrait A4 PDF, rendered per request
//   GET   /hallkeeper/:configId/v2        → JSON HallkeeperSheetV2
//   GET   /hallkeeper/:configId/summary   → ready-by time and rows checked
//   GET   /hallkeeper/:configId/progress  → checked row keys
//   PATCH /hallkeeper/:configId/progress  → set or toggle a row's check state
//   GET   /hallkeeper/changeover?from=&to= → what moves between two layouts of one room
//   POST  /hallkeeper/:configId/line-changes        → change one line of the approved sheet
//   POST  /hallkeeper/:configId/line-changes/looked → somebody saw which changes of another plan this one has not
//
// SECURITY: these endpoints expose PII (contact name, email, phone,
// event details). Access is granted to:
//   - The config owner (the user who claimed it)
//   - Venue staff / hallkeepers for the config's venue
//   - Admin
// Anonymous access is blocked — punch list #4.
//
// The setup checklist (PATCH /progress) is the venue crew's record of its
// own work, read on the Day Board: the layout's owner reads it, and only the
// venue's floor (or a platform admin) ticks it (release audit tenancy-f-2).
//
// A line of an approved sheet is changed by whoever may approve a layout at
// the venue (utils/query.ts canChangeSheetLine). Every read here is given the
// sheet with those changes laid over it (hallkeeper-sheet-v2-data.ts
// sheetAsServed); a reader from outside the venue is told the numbers and notes
// that hold, and not who changed them or when.
//
// Paper that knows its version: both the JSON and the PDF carry a paper
// check (services/sheet-paper-check.ts) — the link the printout's QR code
// opens, which tells anyone holding the paper only whether it is current.
// ---------------------------------------------------------------------------

const ConfigIdParam = z.object({ configId: z.uuid() });
const DownloadQuery = z.object({ download: z.enum(["true", "false"]).default("false") });
/** Which event the hallkeeper arrived from. A layout can be reused across
 *  events; without this the sheet has to guess which one's hour to print, and
 *  a shared layout printed the earlier event's time whatever slot was tapped.
 *  Optional: a sheet opened directly still renders, on the union of its links,
 *  and so does one carrying an eventId this configuration is not linked to —
 *  see `resolveTiming`, which is where that contract is enforced. */
const SheetEventQuery = z.object({ eventId: z.uuid().optional() });

/** Ignore an unparseable eventId rather than 400 — the sheet is still useful
 *  without it, and a hallkeeper with a stale link should see the room, not an
 *  error. The union fallback then applies, exactly as it does for an id that
 *  parses but names an event this configuration is not linked to. */
function requestedEventId(query: unknown): string | null {
  const parsed = SheetEventQuery.safeParse(query);
  return parsed.success ? parsed.data.eventId ?? null : null;
}

/** The Day Board asks for when setup starts with `setupFrom=true` (#454), and
 *  the event's page for how many lines were changed with `changedLines=true`.
 *  The summary carries each only then: older web code reads the summary with a
 *  strict schema, and a Day Board left open on it must keep reading its line.
 *  Anything but "true" leaves it out, as an unparseable eventId is ignored. */
const SetupFromQuery = z.object({ setupFrom: z.literal("true") });
const ChangedLinesQuery = z.object({ changedLines: z.literal("true") });

/** The largest number the tick's column holds. */
const MAX_QUANTITY = 2_147_483_647;

// `checked` present → idempotent set-state (force the row); omitted → legacy
// toggle (flip). Unknown keys are stripped, so older `{ rowKey }`-only clients
// keep working and newer set-state clients are accepted by older servers.
const ProgressBody = z.object({
  rowKey: z.string().min(1).max(300),
  checked: z.boolean().optional(),
  /** What the row read when it was ticked. Without it the tick stands whatever
   *  the row reads, as every tick did (@omnitwin/types tickStandsFor). */
  quantity: z.number().int().nonnegative().max(MAX_QUANTITY).optional(),
  /** When it was pressed, by the server's clock as the device knew it.
   *  Without it, from a page of before, the press is made now, as every press
   *  was. */
  pressedAt: z.iso.datetime({ offset: true }).optional(),
  /** The event the sheet's ticks counted on when it was pressed, from a sheet
   *  opened for an event. Without it the tick counts where the server keeps
   *  that sheet's ticks now, as every tick did. */
  forEvent: z.uuid().optional(),
  /** What the sheet on the page had of the row's changes: its approved version,
   *  and the number of the last change of this row, 0 for none. Without it,
   *  from a page of before, the moment of the press answers for the note. */
  lineRead: z.object({ version: z.number().int().min(1), last: z.number().int().nonnegative() }).optional(),
});

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

/** Takes a tick's write back, with what it is answered. */
class TickClearedSinceError extends Error {
  constructor(readonly answer: TickClearedSince["details"]) {
    super("The row was cleared after this tick was pressed.");
    this.name = "TickClearedSinceError";
  }
}

/** Refuses a check of a row whose note is another now than the one its reader had, with what it is answered. */
class TickNoteChangedError extends Error {
  constructor(readonly answer: TickNoteChangedSince["details"]) {
    super("The note on the row was changed after this tick's reader had read it.");
    this.name = "TickNoteChangedError";
  }
}

/** The change that gave a row another note than the one this press was made on, or null. */
function unreadNoteChange(
  changes: ChangesHeld & { readonly version: number | null },
  rowKey: string,
  read: { readonly version: number; readonly last: number } | undefined,
  pressedAt: Date | null,
): LineChangeRecord | null {
  // A page that had another version has read none of this one's changes.
  if (read !== undefined) return noteChangeSince(changes, rowKey, read.version === changes.version ? read.last : 0);
  return pressedAt === null || givenToThisNote(changes, rowKey, pressedAt) ? null : noteChangeOf(changes, rowKey);
}

/**
 * Lightweight ownership probe for the progress routes — these routes
 * don't need the full sheet assembly, just the auth pivot. Returns the
 * (venueId, ownerId) pair the canAccessResource helper expects, or
 * `null` when the config does not exist.
 *
 * Security fix (2026-04-17): before this helper existed, the progress
 * GET/PATCH routes skipped `canAccessResource` entirely — any
 * authenticated user with a valid `configId` UUID could read or mutate
 * another venue's checkbox state. Adding this probe + the guard below
 * closes that path.
 */
async function loadConfigAuthPivot(
  db: Database,
  configId: string,
): Promise<{ venueId: string; ownerId: string | null } | null> {
  const [row] = await db.select({
    venueId: configurations.venueId,
    ownerId: configurations.userId,
  })
    .from(configurations)
    .where(and(eq(configurations.id, configId), isNull(configurations.deletedAt)))
    .limit(1);
  return row === undefined ? null : row;
}

/** The reader where they are not one of this venue's own people. The plan is
 *  theirs, but what the sheet says of an event is said to them only of one they
 *  are let in to (services/event-participation.ts): to a client, and as little
 *  to a colleague from another venue who once planned a room here. */
function outsiderAt(user: JwtUser, venueId: string): string | null {
  return canManageVenue(user, venueId) ? null : user.id;
}

/** How this reader is told of the lines the venue changed (lib/sheet-line-changes.ts). */
function readerAt(user: JwtUser, venueId: string): LineChangesReader {
  return outsiderAt(user, venueId) === null
    ? { kind: "venue", userId: user.id, mayChange: canChangeSheetLine(user, venueId) }
    : { kind: "outside" };
}

/** The event this request's ticks belong to (lib/hallkeeper-progress.ts
 *  progressEventFor), chosen from the events the layout serves exactly as the
 *  sheet's times are, and how many those are, so a sheet keeping eventless
 *  ticks on a reused layout can say they count on no Day Board. And the event
 *  whose changed lines the sheet shows: the ticks' own, or for eventless ticks
 *  the one that gives the sheet its hours. */
async function progressEventOf(
  db: Database,
  configId: string,
  query: unknown,
  outsider: string | null = null,
): Promise<{ readonly eventId: string | null; readonly linkedEvents: number; readonly sheetEventId: string | null }> {
  // Only events going ahead count, as for the sheet's times
  // (eventsGoingAhead). A cancelled or lost event the layout still links is
  // read as one it does not serve: opened for it, the ticks are those of the
  // one live event beside it, or the layout's own eventless ticks when no
  // event or several go ahead; and it never makes a layout with one live
  // event read as serving two.
  const goingAhead = await eventsGoingAhead(db, await linkedEventIds(db, configId));
  // Somebody from outside the venue reads the ticks of the events they are let
  // in to, as they read their hours: opened for one that they are not let in
  // to, never another's.
  const served = outsider === null ? goingAhead : await eventsLetInTo(db, outsider, goingAhead);
  const requested = requestedEventId(query);
  const withheld = requested !== null && goingAhead.includes(requested) && !served.includes(requested);
  const eventId = withheld ? null : progressEventFor({ linkedEventIds: served, requestedEventId: requested });
  return {
    eventId,
    linkedEvents: served.length,
    sheetEventId: eventId ?? (withheld ? null : await eventOfHours(db, configId, served)),
  };
}

/** Whether the event a sheet was opened for is cancelled or lost, for the PDF
 *  to say what the page says of it. Any event of the layout's venue counts,
 *  linked to the layout or not, as on the page. False, with nothing read, when
 *  no event was named or the reader may not read the venue's events: the page
 *  reads none for them either (web useHallkeeperContext.ts), so a customer who
 *  owns the layout is not told by the paper what the screen does not say. */
async function openedForEndedEvent(
  db: Database,
  eventId: string | null,
  user: JwtUser,
  venueId: string,
): Promise<boolean> {
  if (eventId === null || !canAccessInternalEvent(user, venueId)) return false;
  const [ended] = await db.select({ id: events.id })
    .from(events)
    .where(and(
      eq(events.id, eventId),
      eq(events.venueId, venueId),
      isNull(events.deletedAt),
      inArray(events.status, [...EVENT_ENDED_STATUSES]),
    ))
    .limit(1);
  return ended !== undefined;
}

/** One event's ticks on a layout, or the layout's eventless ticks — never
 *  another event's. */
function progressScope(configId: string, eventId: string | null) {
  return and(
    eq(hallkeeperProgress.configId, configId),
    eventId === null ? isNull(hallkeeperProgress.eventId) : eq(hallkeeperProgress.eventId, eventId),
  );
}

/** The last time a row was taken off, in the same place as its tick. */
function untickOf(configId: string, eventId: string | null, rowKey: string) {
  return and(
    eq(hallkeeperUnticks.configId, configId),
    eventId === null ? isNull(hallkeeperUnticks.eventId) : eq(hallkeeperUnticks.eventId, eventId),
    eq(hallkeeperUnticks.rowKey, rowKey),
  );
}

/**
 * "read": the layout's owner or the venue's floor. "tick": the venue's floor
 * only. A customer who owns the layout reads its checklist but never writes
 * it: their tick would read on the Day Board as the crew's work, and their
 * untick would erase it.
 */
async function requireConfigAccess(
  db: Database,
  configId: string,
  user: JwtUser,
  access: "read" | "tick" = "read",
): Promise<
  | { ok: true; venueId: string }
  | { ok: false; status: 404 | 403; error: string; code: string }
> {
  const pivot = await loadConfigAuthPivot(db, configId);
  if (pivot === null) {
    return { ok: false, status: 404, error: "Configuration not found", code: "NOT_FOUND" };
  }
  const allowed = access === "tick"
    ? canManageVenue(user, pivot.venueId)
    : canAccessResource(user, pivot.ownerId, pivot.venueId);
  if (!allowed) {
    return { ok: false, status: 403, error: "Insufficient permissions", code: "FORBIDDEN" };
  }
  return { ok: true, venueId: pivot.venueId };
}

export async function hallkeeperSheetRoutes(
  server: FastifyInstance,
  opts: { db: Database },
): Promise<void> {
  const { db } = opts;

  /** One write of a sheet row at a time: a tick and a clearing that arrive at
   *  one moment wait for each other, also where the row has nothing yet that
   *  either could hold. The turn is an advisory lock on the row's place, taken
   *  before anything else is held. Nobody but these writes takes it, and each
   *  takes one, so whoever deletes the layout or its event never waits for it.
   *
   *  A tick's row names its layout and its event, and its foreign keys take
   *  the layout first. The event is held first (FOR KEY SHARE, which the key
   *  takes anyway), the house order an erasure and a layout link keep
   *  (people-erasure.ts, routes/events.ts), so a tick and an erasure never
   *  wait on each other.
   *
   *  A change of the line itself takes the same turn, in the place of the event
   *  it belongs to (services/change-sheet-line.ts). An eventless tick of a row
   *  is kept in another place than its changes, so it takes that turn as well,
   *  after its own; a change takes that one alone. */
  async function inRowTurn<T>(
    row: SheetRow,
    write: (tx: Transaction) => Promise<T>,
    changesEventId: string | null = row.eventId,
  ): Promise<T> {
    const { eventId } = row;
    return db.transaction(async (tx) => {
      const turns = changesEventId === eventId ? [row] : [row, { ...row, eventId: changesEventId }];
      for (const turn of turns) await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${tickTurnKey(turn)}, 0))`);
      if (eventId !== null) await tx.select({ id: events.id }).from(events).where(eq(events.id, eventId)).for("key share");
      return write(tx);
    });
  }

  /**
   * Takes a row's tick off, and keeps who did and when: a tick that still
   * waits on somebody's device is held against it when it comes
   * (refuseIfClearedSince). Kept also where no tick stood, since the person
   * has said that the row is not set. A tick given after the clearing was
   * pressed stays, and nothing is written. Resolves whether the row is clear.
   *
   * The layout is held before the tick, as whoever deletes a layout holds it,
   * so the two never wait on each other.
   */
  async function takeOff(
    row: SheetRow,
    by: string,
    pressedAt: Date | null,
  ): Promise<boolean> {
    const now = new Date();
    // A press that says it is still to come is one made now.
    const untickedAt = pressedAt !== null && pressedAt.getTime() < now.getTime() ? pressedAt : now;
    const itsTick = and(progressScope(row.configId, row.eventId), eq(hallkeeperProgress.rowKey, row.rowKey));
    return inRowTurn(row, async (tx) => {
      await tx.select({ id: configurations.id }).from(configurations).where(eq(configurations.id, row.configId)).for("key share");
      const [standing] = await tx.select({ at: hallkeeperProgress.checkedAt }).from(hallkeeperProgress).where(itsTick).limit(1);
      if (pressedAt !== null && standing !== undefined && standing.at.getTime() > untickedAt.getTime()) return false;
      await tx.delete(hallkeeperProgress).where(itsTick);
      await tx.insert(hallkeeperUnticks).values({ ...row, untickedBy: by, untickedAt }).onConflictDoUpdate({
        target: [hallkeeperUnticks.configId, hallkeeperUnticks.eventId, hallkeeperUnticks.rowKey],
        set: { untickedBy: by, untickedAt, recordedAt: sql`now()` },
        // One that waited and comes after a later one is not the last.
        setWhere: lt(hallkeeperUnticks.untickedAt, untickedAt),
      });
      return true;
    });
  }

  /**
   * Refuses a tick where the row was taken off after it was pressed. Asked in
   * the row's turn, once the tick is written and before it is committed: a
   * clearing that came first is done by then, and this reading sees it; one
   * that comes now waits, and takes the tick off.
   */
  async function refuseIfClearedSince(tx: Transaction, configId: string, eventId: string | null, rowKey: string, pressedAt: Date): Promise<void> {
    const [last] = await tx.select({ at: hallkeeperUnticks.untickedAt, by: users.name })
      .from(hallkeeperUnticks)
      .leftJoin(users, eq(users.id, hallkeeperUnticks.untickedBy))
      .where(untickOf(configId, eventId, rowKey))
      .limit(1);
    if (last !== undefined && tickedBeforeUntick(pressedAt, last.at, new Date())) {
      throw new TickClearedSinceError({ clearedBy: last.by, clearedAt: last.at.toISOString() });
    }
  }

  const frontendUrl = process.env["FRONTEND_URL"] ?? null;

  /** An assembled sheet as whoever asked is served it, with the link that its printout carries. Whoever may change a line reads too what other plans of the room have for this event and this one has not. */
  async function sheetFor(request: FastifyRequest, configId: string, baseUrl: string, result: SheetDataV2Internal): Promise<HallkeeperSheetV2> {
    const paperCheck = await buildSheetPaperCheck(baseUrl, configId, result.issue, result.payload.timing, result.lineChanges);
    const reader = readerAt(request.user, result.authPivot.venueId);
    const { eventId } = result.lineChanges;
    const otherPlans = reader.kind === "venue" && reader.mayChange && eventId !== null
      ? await changesOnOtherPlans(db, { configId, eventId, read: result.issue, userId: reader.userId })
      : [];
    const sheet = sheetAsServed(result, reader, otherPlans);
    return paperCheck === null ? sheet : { ...sheet, paperCheck };
  }

  // GET /hallkeeper/:configId/sheet — the PDF, rendered for this request
  //
  // Every copy is rendered when it is asked for, because each copy prints
  // its own time ("v7, issued 16 Oct 14:02, printed 17 Oct 06:02") and a QR
  // code carrying that time. Rendering costs a few hundred milliseconds of
  // pdfkit per download, which a venue's handful of sheets a day affords.
  //
  // PRIVACY: the sheet can carry free-text allergy and access notes, which
  // are health data. It is never stored in a bucket and this route never
  // redirects; the bytes leave only in this signed-in response, marked
  // `private, no-store` so no shared cache keeps a copy. A legacy
  // `snapshot.pdfUrl` left in the database is ignored.
  server.get("/:configId/sheet", { preHandler: [authenticate] }, async (request, reply) => {
    const params = ConfigIdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid config ID", code: "VALIDATION_ERROR" });
    }

    const query = DownloadQuery.safeParse(request.query);
    const isDownload = query.success && query.data.download === "true";

    const baseUrl = frontendUrl ?? `${request.protocol}://${request.hostname}`;

    // Deny foreign access before revealing whether approved evidence is damaged.
    const gate = await requireConfigAccess(db, params.data.configId, request.user);
    if (!gate.ok) {
      return reply.status(gate.status).send({ error: gate.error, code: gate.code });
    }

    let result;
    try {
      result = await assembleSheetDataV2(db, params.data.configId, baseUrl, requestedEventId(request.query), { outsider: (venueId) => outsiderAt(request.user, venueId) });
    } catch (error) {
      if (!(error instanceof ApprovedSnapshotUnavailableError)) throw error;
      return reply.status(503).header("Cache-Control", "private, no-store")
        .send({ error: error.message, code: error.code });
    }
    if (result === null) {
      return reply.status(404).send({ error: "Configuration not found", code: "NOT_FOUND" });
    }

    if (!canAccessResource(request.user, result.authPivot.configUserId, result.authPivot.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }

    const payload = await sheetFor(request, params.data.configId, baseUrl, result);
    const eventNotGoingAhead = await openedForEndedEvent(db, requestedEventId(request.query), request.user, result.authPivot.venueId);
    const pdfBuffer = await generateSheetPdfV2(payload, { eventNotGoingAhead });
    const filename = `hallkeeper-sheet-${payload.config.name.replace(/[^a-zA-Z0-9-_ ]/g, "").replace(/\s+/g, "-")}.pdf`;

    void reply
      .header("Content-Type", "application/pdf")
      .header("Cache-Control", "private, no-store")
      .header("Content-Disposition", isDownload ? `attachment; filename="${filename}"` : "inline")
      .header("Content-Length", pdfBuffer.length)
      .send(pdfBuffer);
  });

  // GET /hallkeeper/:configId/v2 — JSON HallkeeperSheetV2 payload
  server.get("/:configId/v2", { preHandler: [authenticate] }, async (request, reply) => {
    const params = ConfigIdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid config ID", code: "VALIDATION_ERROR" });
    }

    const baseUrl = frontendUrl ?? `${request.protocol}://${request.hostname}`;

    // Deny foreign access before revealing whether approved evidence is damaged.
    const gate = await requireConfigAccess(db, params.data.configId, request.user);
    if (!gate.ok) {
      return reply.status(gate.status).send({ error: gate.error, code: gate.code });
    }

    let result;
    try {
      result = await assembleSheetDataV2(db, params.data.configId, baseUrl, requestedEventId(request.query), { outsider: (venueId) => outsiderAt(request.user, venueId) });
    } catch (error) {
      if (!(error instanceof ApprovedSnapshotUnavailableError)) throw error;
      return reply.status(503).header("Cache-Control", "private, no-store")
        .send({ error: error.message, code: error.code });
    }
    if (result === null) {
      return reply.status(404).send({ error: "Configuration not found", code: "NOT_FOUND" });
    }

    if (!canAccessResource(request.user, result.authPivot.configUserId, result.authPivot.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }

    return { data: await sheetFor(request, params.data.configId, baseUrl, result) };
  });

  // GET /hallkeeper/:configId/summary — the Day Board's line about a sheet:
  // when setup must be done and how many rows are checked, counted from the
  // same sheet the v2 route serves and behind the same gates.
  server.get("/:configId/summary", { preHandler: [authenticate] }, async (request, reply) => {
    const params = ConfigIdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid config ID", code: "VALIDATION_ERROR" });
    }

    const gate = await requireConfigAccess(db, params.data.configId, request.user);
    if (!gate.ok) {
      return reply.status(gate.status).send({ error: gate.error, code: gate.code });
    }

    const baseUrl = frontendUrl ?? `${request.protocol}://${request.hostname}`;
    let result;
    try {
      result = await assembleSheetDataV2(db, params.data.configId, baseUrl, requestedEventId(request.query), { outsider: (venueId) => outsiderAt(request.user, venueId) });
    } catch (error) {
      if (!(error instanceof ApprovedSnapshotUnavailableError)) throw error;
      return reply.status(503).header("Cache-Control", "private, no-store")
        .send({ error: error.message, code: error.code });
    }
    if (result === null) {
      return reply.status(404).send({ error: "Configuration not found", code: "NOT_FOUND" });
    }

    if (!canAccessResource(request.user, result.authPivot.configUserId, result.authPivot.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }

    // Tonight's ticks only: a layout reused from an earlier event must not
    // arrive on the Day Board already counted as set.
    const { eventId } = await progressEventOf(db, params.data.configId, request.query, outsiderAt(request.user, result.authPivot.venueId));
    const marks = await db.select({ rowKey: hallkeeperProgress.rowKey, quantity: hallkeeperProgress.quantity, checkedAt: hallkeeperProgress.checkedAt })
      .from(hallkeeperProgress)
      .where(progressScope(params.data.configId, eventId));
    // Counted from the lines as they are now: a check of another number, or of another note, does not stand for them.
    const changes = { sheet: result.payload, made: result.lineChanges.made };
    const standing = marks.filter((mark) => givenToThisNote(changes, mark.rowKey, mark.checkedAt));

    return {
      data: summarizeSheet(params.data.configId, sheetAsServed(result, FOR_THE_VENUE), standing,
        { setupFrom: SetupFromQuery.safeParse(request.query).success, changedLines: ChangedLinesQuery.safeParse(request.query).success }),
    };
  });

  // GET /hallkeeper/changeover?from=&to= — what moves when a room goes from
  // one booking's layout to the next one's (lib/changeover.ts): what stays,
  // what goes back to store, what comes from it, and which pieces move within
  // the room. Both layouts are read as their sheets are, behind the sheet's
  // own gate, and must be of one room; `to` may be `from` again, when the
  // next booking keeps the layout. The answer carries counts and pieces only,
  // never a sheet's contacts, notes or hours, so the sheets are read without
  // their hours. A refusal names the layouts it is about (`details.configIds`),
  // so the floor can say whose sheet to ask the office about.
  //
  // With `fromEvent` and `toEvent`, the two bookings' own events, the counts
  // are those of the lines as the venue has changed them for those events, and
  // the answer says how many lines that is. It says so only when asked: a page
  // of before reads the answer with a strict schema.
  server.get("/changeover", { preHandler: [authenticate] }, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const query = ChangeoverQuerySchema.safeParse(request.query);
    if (!query.success) {
      return reply.status(400).send({ error: "Invalid changeover", code: "VALIDATION_ERROR", details: query.error.issues });
    }
    const { from, to } = query.data;
    const layouts = from === to ? [from] : [from, to];
    for (const configId of layouts) {
      const gate = await requireConfigAccess(db, configId, request.user);
      if (!gate.ok) return reply.status(gate.status).send({ error: gate.error, code: gate.code, details: { configIds: [configId] } });
    }
    const rooms = await db.select({ id: configurations.id, spaceId: configurations.spaceId })
      .from(configurations)
      .where(and(inArray(configurations.id, layouts), isNull(configurations.deletedAt)));
    const roomOf = (configId: string): string | undefined => rooms.find((row) => row.id === configId)?.spaceId;
    const gone = layouts.filter((configId) => roomOf(configId) === undefined);
    if (gone.length > 0) {
      return reply.status(404).send({ error: "Configuration not found", code: "NOT_FOUND", details: { configIds: gone } });
    }
    if (roomOf(from) !== roomOf(to)) {
      return reply.status(409).send({ error: "A changeover runs between two layouts of one room", code: "NOT_ONE_ROOM", details: { configIds: [from, to] } });
    }
    const baseUrl = frontendUrl ?? `${request.protocol}://${request.hostname}`;
    const reads = await Promise.allSettled(layouts.map((configId) => assembleSheetDataV2(db, configId, baseUrl, null, { timing: false })));
    const unreadable: string[] = [];
    const sheets = new Map<string, SheetDataV2Internal | null>();
    for (const [index, read] of reads.entries()) {
      const configId = layouts[index];
      if (configId === undefined) continue;
      if (read.status === "fulfilled") sheets.set(configId, read.value);
      else if (read.reason instanceof ApprovedSnapshotUnavailableError) unreadable.push(configId);
      else throw read.reason;
    }
    if (unreadable.length > 0) {
      const error = new ApprovedSnapshotUnavailableError();
      return reply.status(503).send({ error: error.message, code: error.code, details: { configIds: unreadable } });
    }
    const before = sheets.get(from) ?? null;
    const after = sheets.get(to) ?? null;
    if (before === null || after === null) {
      const missing = layouts.filter((configId) => (sheets.get(configId) ?? null) === null);
      return reply.status(404).send({ error: "Configuration not found", code: "NOT_FOUND", details: { configIds: missing } });
    }
    // As the sibling sheet routes do, gate again on what the assembly read.
    for (const [configId, sheet] of [[from, before], [to, after]] as const) {
      if (!canAccessResource(request.user, sheet.authPivot.configUserId, sheet.authPivot.venueId)) {
        return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN", details: { configIds: [configId] } });
      }
    }
    const { fromEvent, toEvent } = query.data;
    // Whose lines they are is the venue's to say: a reader from outside it is given the two plans.
    if ((fromEvent === undefined && toEvent === undefined) || outsiderAt(request.user, after.authPivot.venueId) !== null) {
      return { data: changeoverBetween({ configId: from }, { configId: to }, before.payload, after.payload) };
    }
    const asChanged = async (configId: string, eventId: string | undefined, sheet: SheetDataV2Internal): Promise<HallkeeperSheetV2> => {
      const changes = await lineChangesFor(db, configId, eventId ?? null, sheet.issue);
      return layChangesOver(sheet.payload, { ...changes, version: sheet.issue?.version ?? null, reader: FOR_THE_VENUE });
    };
    return {
      data: changeoverBetween(
        { configId: from }, { configId: to }, await asChanged(from, fromEvent, before), await asChanged(to, toEvent, after),
        { sayChangedLines: true },
      ),
    };
  });

  // -------------------------------------------------------------------------
  // One line of the approved sheet, changed by the venue
  //
  // A change is a record of its own, laid over the sheet when it is read;
  // nothing of the plan is written (services/change-sheet-line.ts). It needs an
  // Idempotency-Key, a uuid for each press: the same press sent again after a
  // lost answer makes no second change and is answered as the first was. The
  // answer carries the sheet as it reads now, so the page shows what is on
  // record and not what it sent; null when that could not be read, and then the
  // change is made all the same.
  // -------------------------------------------------------------------------
  server.post("/:configId/line-changes", { preHandler: [authenticate] }, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const params = ConfigIdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid config ID", code: "VALIDATION_ERROR" });
    }
    const { configId } = params.data;
    const pivot = await loadConfigAuthPivot(db, configId);
    if (pivot === null) {
      return reply.status(404).send({ error: "Configuration not found", code: "NOT_FOUND" });
    }
    if (!canChangeSheetLine(request.user, pivot.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }
    const key = z.uuid().safeParse(request.headers["idempotency-key"]);
    if (!key.success) {
      return reply.status(400).send({ error: "Send an Idempotency-Key: a uuid for this press", code: "VALIDATION_ERROR", details: [{ path: ["idempotency-key"], message: "Send an Idempotency-Key: a uuid for this press" }] });
    }
    const body = ChangeSheetLineSchema.safeParse(request.body ?? {});
    if (!body.success) {
      return reply.status(400).send({ error: "Invalid body", code: "VALIDATION_ERROR", details: body.error.issues });
    }

    let outcome: ChangeLineOutcome;
    try {
      outcome = await changeSheetLine(db, {
        configId,
        venueId: pivot.venueId,
        actor: { id: request.user.id, role: request.user.role, name: request.user.name },
        pressKey: key.data.toLowerCase(),
        change: body.data,
      });
    } catch (error) {
      // Rolled back whole: a deadlock, a serialisation failure, or this key used in the same moment for another event.
      if (lockConflictOf(error) === null && !isUniqueViolation(error)) throw error;
      return reply.status(409).send(RETRY_ANSWER);
    }
    if (outcome.kind === "refused") return reply.status(outcome.status).send(outcome.body);

    let sheet: HallkeeperSheetV2 | null = null;
    try {
      const baseUrl = frontendUrl ?? `${request.protocol}://${request.hostname}`;
      const result = await assembleSheetDataV2(db, configId, baseUrl, requestedEventId(request.query), { outsider: (venueId) => outsiderAt(request.user, venueId) });
      if (result !== null) sheet = await sheetFor(request, configId, baseUrl, result);
    } catch (error) {
      // The change is on record. An answer that failed here would say that it is not.
      request.log.warn({ err: error, configId }, "a sheet could not be read after one of its lines was changed");
    }
    reply.header("idempotency-replay", String(outcome.replay));
    return reply.status(outcome.replay ? 200 : 201).send({ data: { change: outcome.number, sheet } });
  });

  // A plan approved after a line was changed on another one for the same event
  // does not have that change, and says so until somebody who may change a line
  // has looked at it. The body names the sheet it was made on. Pressed twice,
  // the first stands.
  server.post("/:configId/line-changes/looked", { preHandler: [authenticate] }, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const params = ConfigIdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid config ID", code: "VALIDATION_ERROR" });
    }
    const pivot = await loadConfigAuthPivot(db, params.data.configId);
    if (pivot === null) {
      return reply.status(404).send({ error: "Configuration not found", code: "NOT_FOUND" });
    }
    if (!canChangeSheetLine(request.user, pivot.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }
    const body = LookedAtLineChangesSchema.safeParse(request.body ?? {});
    if (!body.success) {
      return reply.status(400).send({ error: "Invalid body", code: "VALIDATION_ERROR", details: body.error.issues });
    }
    try {
      await lookedAtLineChanges(db, { venueId: pivot.venueId, snapshotId: body.data.snapshotId, eventId: body.data.forEvent, last: body.data.last, by: request.user.id });
    } catch (error) {
      if (lockConflictOf(error) === null) throw error;
      return reply.status(409).send(RETRY_ANSWER);
    }
    return reply.status(204).send();
  });

  // -------------------------------------------------------------------------
  // Progress endpoints — server-backed checkbox state
  //
  // The hallkeeper_progress table stores which rows are checked for a given
  // config and event: both routes take the sheet's ?eventId= and keep to that
  // event's ticks (progressEventOf). GET returns all checked keys. Multiple
  // hallkeepers share the same state — no localStorage isolation.
  //
  // PATCH has two modes (see `resolveProgressMutation`):
  //   - `{ rowKey, checked }` → idempotent SET-STATE: force the row to
  //     `checked` (INSERT if absent, DELETE if present, no-op if already
  //     there). Safe to replay — the offline sync queue relies on this so a
  //     lost response or a concurrent device can't flip the row to the wrong
  //     value. With `quantity`, the number the row read: a tick that stood
  //     at another number of the row's pieces is this person's from now on.
  //     With `pressedAt`, the moment of the press: what it leaves is kept at
  //     that moment, a tick is refused (409, TICK_CLEARED_SINCE, with who and
  //     when) where the row was taken off after it, and a clearing (409,
  //     TICK_CHECKED_SINCE) where the row was ticked after it. A tick's answer
  //     says when the tick that stands was given and its number, which are not
  //     this one's where another number was given later. With `forEvent`, the
  //     event it was pressed for: it is refused (409, TICK_EVENT_NOT_SERVED)
  //     where the sheet's address leads to another event's ticks by now, or to
  //     none. With `lineRead`, what the page had read of the row's changes: it
  //     is refused (409, TICK_NOTE_CHANGED_SINCE, with who and when) where the
  //     row's note is another by now. A changed number is never refused: the
  //     tick keeps the number it was given to, and does not stand for another.
  //   - `{ rowKey }`          → legacy TOGGLE: flip the current state. Kept
  //     for backward compatibility with older clients.
  // -------------------------------------------------------------------------

  // GET /hallkeeper/:configId/progress — list all checked row keys
  server.get("/:configId/progress", { preHandler: [authenticate] }, async (request, reply) => {
    const params = ConfigIdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid config ID", code: "VALIDATION_ERROR" });
    }

    const gate = await requireConfigAccess(db, params.data.configId, request.user);
    if (!gate.ok) {
      return reply.status(gate.status).send({ error: gate.error, code: gate.code });
    }

    const { eventId, linkedEvents, sheetEventId } = await progressEventOf(db, params.data.configId, request.query, outsiderAt(request.user, gate.venueId));
    const rows = await db.select({
      rowKey: hallkeeperProgress.rowKey,
      checkedAt: hallkeeperProgress.checkedAt,
      quantity: hallkeeperProgress.quantity,
    })
      .from(hallkeeperProgress)
      .where(progressScope(params.data.configId, eventId));

    const changes = await changesInForce(db, params.data.configId, sheetEventId);
    const checked: Record<string, string> = {};
    const quantities: Record<string, number> = {};
    const beforeNote: Record<string, string> = {};
    for (const row of rows) {
      if (!givenToThisNote(changes, row.rowKey, row.checkedAt)) {
        beforeNote[row.rowKey] = row.checkedAt.toISOString();
        continue;
      }
      checked[row.rowKey] = row.checkedAt.toISOString();
      if (row.quantity !== null) quantities[row.rowKey] = row.quantity;
    }

    // eventId is the scope these ticks belong to; the sheet pins it for its
    // writes. linkedEvents lets it say when eventless ticks count on no board.
    // quantities stand beside `checked`, for the ticks that carry a number: a
    // page from before them reads the same `checked` and passes them by.
    // beforeNote names the ticks given before the row's note was changed. They
    // do not stand, so they are not among `checked`: a page from before shows
    // those rows open, which is right, and one from now says why.
    return { data: { configId: params.data.configId, eventId, linkedEvents, checked, quantities, ...(Object.keys(beforeNote).length === 0 ? {} : { beforeNote }) } };
  });

  // PATCH /hallkeeper/:configId/progress — set or toggle a row's check state
  // (the venue's floor only; see requireConfigAccess)
  server.patch("/:configId/progress", { preHandler: [authenticate] }, async (request, reply) => {
    const params = ConfigIdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid config ID", code: "VALIDATION_ERROR" });
    }

    const body = ProgressBody.safeParse(request.body);
    if (!body.success) {
      return reply.status(400).send({ error: "Invalid body", code: "VALIDATION_ERROR", details: body.error.issues });
    }

    const gate = await requireConfigAccess(db, params.data.configId, request.user, "tick");
    if (!gate.ok) {
      return reply.status(gate.status).send({ error: gate.error, code: gate.code });
    }

    const { configId } = params.data;
    const { rowKey, checked: desired, quantity } = body.data;
    const pressedAt = body.data.pressedAt === undefined ? null : new Date(body.data.pressedAt);
    const { eventId, sheetEventId } = await progressEventOf(db, configId, request.query);

    // Pressed for an event that this address no longer leads to: cancelled, or
    // the layout is not its any more. The next event's room has not been set
    // because the last one's was, so the tick is not given to it.
    if (body.data.forEvent !== undefined && body.data.forEvent !== eventId) {
      return reply.status(409).send({
        error: "This layout no longer serves the event this was pressed for, so nothing was saved.",
        code: TICK_EVENT_NOT_SERVED,
      });
    }

    // Idempotent set-state path. Avoid select-then-insert races: two devices
    // replaying "checked: true" for the same row must converge, not surface a
    // duplicate-key 500 from the unique (config_id, event_id, row_key) key.
    if (desired !== undefined) {
      let stands: { readonly checkedAt: Date; readonly quantity: number | null } | undefined;
      if (desired) {
        // Kept at its press, as a clearing is (takeOff): of two the later
        // stands, whichever arrives first. A press that says it is still to
        // come is one made now.
        const givenAt = pressedAt === null ? null : new Date(Math.min(pressedAt.getTime(), Date.now()));
        try {
          stands = await inRowTurn({ configId, eventId, rowKey }, async (tx) => {
            const changes = await changesInForce(tx, configId, sheetEventId);
            const unread = unreadNoteChange(changes, rowKey, body.data.lineRead, pressedAt);
            if (unread !== null) throw new TickNoteChangedError({ changedBy: unread.by, changedAt: unread.at.toISOString() });
            // The note was read, so the press was made after it was written, whatever a device's clock says.
            const noteAt = noteChangeOf(changes, rowKey)?.at;
            const at = noteAt === undefined || (givenAt ?? new Date()).getTime() > noteAt.getTime() ? givenAt : noteAt;
            const [ticked] = await tx.insert(hallkeeperProgress).values({
              configId,
              eventId,
              rowKey,
              checkedBy: request.user.id,
              quantity: quantity ?? null,
              ...(at === null ? {} : { checkedAt: at }),
            }).onConflictDoNothing({
              target: [hallkeeperProgress.configId, hallkeeperProgress.eventId, hallkeeperProgress.rowKey],
            }).returning({ id: hallkeeperProgress.id });
            if (ticked !== undefined) {
              if (pressedAt !== null) await refuseIfClearedSince(tx, configId, eventId, rowKey, pressedAt);
            } else {
              // The row has a tick. One given to this number, or that carries
              // none, stands and stays whose it was; one given to another
              // number, or before the row's note was changed, left the row
              // open, and this press is what sets it, unless the one that
              // stands was given after it.
              const itsTick = and(progressScope(configId, eventId), eq(hallkeeperProgress.rowKey, rowKey));
              const [standing] = await tx.select({ at: hallkeeperProgress.checkedAt }).from(hallkeeperProgress).where(itsTick).limit(1);
              const ofAnotherNote = standing !== undefined && !givenToThisNote(changes, rowKey, standing.at);
              if (quantity !== undefined || ofAnotherNote) {
                await tx.update(hallkeeperProgress)
                  .set({ quantity: quantity ?? null, checkedBy: request.user.id, checkedAt: at ?? sql`now()` })
                  .where(and(
                    itsTick,
                    ofAnotherNote || quantity === undefined ? undefined : ne(hallkeeperProgress.quantity, quantity),
                    ofAnotherNote || pressedAt === null ? undefined : lt(hallkeeperProgress.checkedAt, pressedAt),
                  ));
              }
            }
            const [tickNow] = await tx.select({ checkedAt: hallkeeperProgress.checkedAt, quantity: hallkeeperProgress.quantity })
              .from(hallkeeperProgress)
              .where(and(progressScope(configId, eventId), eq(hallkeeperProgress.rowKey, rowKey)))
              .limit(1);
            return tickNow;
          }, sheetEventId);
        } catch (error) {
          if (error instanceof TickNoteChangedError) {
            return reply.status(409).send({
              error: "The note on this row was changed after you read it, so your check was not saved. Read it and check the row again.",
              code: TICK_NOTE_CHANGED_SINCE,
              details: error.answer,
            });
          }
          if (!(error instanceof TickClearedSinceError)) throw error;
          return reply.status(409).send({
            error: "This row was cleared after you checked it, so your check was not saved.",
            code: TICK_CLEARED_SINCE,
            details: error.answer,
          });
        }
      } else if (!await takeOff({ configId, eventId, rowKey }, request.user.id, pressedAt)) {
        return reply.status(409).send({
          error: "This row was checked after you cleared it, so it stays checked.",
          code: TICK_CHECKED_SINCE,
        });
      }

      return { data: { configId, eventId, rowKey, checked: desired, ...stands } };
    }

    // Legacy toggle path for older clients that omit `checked`.
    const [existing] = await db.select({ id: hallkeeperProgress.id })
      .from(hallkeeperProgress)
      .where(and(progressScope(configId, eventId), eq(hallkeeperProgress.rowKey, rowKey)))
      .limit(1);

    const exists = existing !== undefined;
    const mutation = resolveProgressMutation(exists, undefined);

    if (mutation === "insert") {
      await inRowTurn({ configId, eventId, rowKey }, (tx) => tx.insert(hallkeeperProgress).values({
        configId,
        eventId,
        rowKey,
        checkedBy: request.user.id,
        quantity: quantity ?? null,
      }));
    } else if (mutation === "delete") {
      await takeOff({ configId, eventId, rowKey }, request.user.id, null);
    }
    // mutation === "noop" → server already in the desired state; nothing to do.

    return { data: { configId, eventId, rowKey, checked: checkedStateAfter(mutation, exists) } };
  });
}
