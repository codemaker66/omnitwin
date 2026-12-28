import type { FastifyInstance } from "fastify";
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
import { assembleSheetDataV2, ApprovedSnapshotUnavailableError, eventsGoingAhead, linkedEventIds, withEventNumbers, type SheetDataV2Internal } from "../services/hallkeeper-sheet-v2-data.js";
import { generateSheetPdfV2 } from "../services/hallkeeper-pdf-v2.js";
import { authenticate } from "../middleware/auth.js";
import type { JwtUser } from "../middleware/auth.js";
import { canAccessInternalEvent, canAccessResource, canManageVenue } from "../utils/query.js";
import { resolveProgressMutation, checkedStateAfter, progressEventFor, tickedBeforeUntick } from "../lib/hallkeeper-progress.js";
import { summarizeSheet } from "../lib/hallkeeper-summary.js";
import { eventsLetInTo } from "../services/event-participation.js";
import { buildSheetPaperCheck } from "../services/sheet-paper-check.js";
import { changeoverBetween } from "../lib/changeover.js";
import { ChangeoverQuerySchema, EVENT_ENDED_STATUSES, TICK_CHECKED_SINCE, TICK_CLEARED_SINCE, TICK_EVENT_NOT_SERVED, type TickClearedSince } from "@omnitwin/types";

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

/** The Day Board asks for when setup starts with `setupFrom=true` (#454). The
 *  summary carries it only then: older web code reads the summary with a
 *  strict schema, and a Day Board left open on it must keep reading its line.
 *  Anything but "true" leaves it out, as an unparseable eventId is ignored. */
const SummaryQuery = z.object({ setupFrom: z.enum(["true", "false"]).default("false") });

function asksForSetupFrom(query: unknown): boolean {
  const parsed = SummaryQuery.safeParse(query);
  return parsed.success && parsed.data.setupFrom === "true";
}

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
});

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

/** A row of a sheet, in the place where its tick is kept. */
interface SheetRow { readonly configId: string; readonly eventId: string | null; readonly rowKey: string }

/** Takes a tick's write back, with what it is answered. */
class TickClearedSinceError extends Error {
  constructor(readonly answer: TickClearedSince["details"]) {
    super("The row was cleared after this tick was pressed.");
    this.name = "TickClearedSinceError";
  }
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

/** The event this request's ticks belong to (lib/hallkeeper-progress.ts
 *  progressEventFor), chosen from the events the layout serves exactly as the
 *  sheet's times are, and how many those are, so a sheet keeping eventless
 *  ticks on a reused layout can say they count on no Day Board. */
async function progressEventOf(
  db: Database,
  configId: string,
  query: unknown,
  outsider: string | null = null,
): Promise<{ readonly eventId: string | null; readonly linkedEvents: number }> {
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
  return {
    eventId: withheld ? null : progressEventFor({ linkedEventIds: served, requestedEventId: requested }),
    linkedEvents: served.length,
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
   *  wait on each other. */
  async function inRowTurn<T>(
    { configId, eventId, rowKey }: SheetRow,
    write: (tx: Transaction) => Promise<T>,
  ): Promise<T> {
    return db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`sheet-tick:${configId.toLowerCase()}:${eventId ?? ""}:${rowKey}`}, 0))`);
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

    const paperCheck = await buildSheetPaperCheck(baseUrl, params.data.configId, result.issue, result.payload.timing);
    const sheet = withEventNumbers(result);
    const payload = paperCheck === null ? sheet : { ...sheet, paperCheck };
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

    const paperCheck = await buildSheetPaperCheck(baseUrl, params.data.configId, result.issue, result.payload.timing);
    const sheet = withEventNumbers(result);
    return { data: paperCheck === null ? sheet : { ...sheet, paperCheck } };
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
    const marks = await db.select({ rowKey: hallkeeperProgress.rowKey, quantity: hallkeeperProgress.quantity })
      .from(hallkeeperProgress)
      .where(progressScope(params.data.configId, eventId));

    return {
      data: summarizeSheet(params.data.configId, result.payload, marks,
        { setupFrom: asksForSetupFrom(request.query) }),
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
    return { data: changeoverBetween({ configId: from }, { configId: to }, before.payload, after.payload) };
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
  //     none.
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

    const { eventId, linkedEvents } = await progressEventOf(db, params.data.configId, request.query, outsiderAt(request.user, gate.venueId));
    const rows = await db.select({
      rowKey: hallkeeperProgress.rowKey,
      checkedAt: hallkeeperProgress.checkedAt,
      quantity: hallkeeperProgress.quantity,
    })
      .from(hallkeeperProgress)
      .where(progressScope(params.data.configId, eventId));

    const checked: Record<string, string> = {};
    const quantities: Record<string, number> = {};
    for (const row of rows) {
      checked[row.rowKey] = row.checkedAt.toISOString();
      if (row.quantity !== null) quantities[row.rowKey] = row.quantity;
    }

    // eventId is the scope these ticks belong to; the sheet pins it for its
    // writes. linkedEvents lets it say when eventless ticks count on no board.
    // quantities stand beside `checked`, for the ticks that carry a number: a
    // page from before them reads the same `checked` and passes them by.
    return { data: { configId: params.data.configId, eventId, linkedEvents, checked, quantities } };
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
    const { eventId } = await progressEventOf(db, configId, request.query);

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
            const [ticked] = await tx.insert(hallkeeperProgress).values({
              configId,
              eventId,
              rowKey,
              checkedBy: request.user.id,
              quantity: quantity ?? null,
              ...(givenAt === null ? {} : { checkedAt: givenAt }),
            }).onConflictDoNothing({
              target: [hallkeeperProgress.configId, hallkeeperProgress.eventId, hallkeeperProgress.rowKey],
            }).returning({ id: hallkeeperProgress.id });
            if (ticked !== undefined) {
              if (pressedAt !== null) await refuseIfClearedSince(tx, configId, eventId, rowKey, pressedAt);
            } else if (quantity !== undefined) {
              // The row has a tick. One given to this number, or that carries
              // none, stands and stays whose it was; one given to another
              // number left the row open, and this press is what sets it,
              // unless the one that stands was given after it.
              await tx.update(hallkeeperProgress)
                .set({ quantity, checkedBy: request.user.id, checkedAt: givenAt ?? sql`now()` })
                .where(and(
                  progressScope(configId, eventId),
                  eq(hallkeeperProgress.rowKey, rowKey),
                  ne(hallkeeperProgress.quantity, quantity),
                  pressedAt === null ? undefined : lt(hallkeeperProgress.checkedAt, pressedAt),
                ));
            }
            const [tickNow] = await tx.select({ checkedAt: hallkeeperProgress.checkedAt, quantity: hallkeeperProgress.quantity })
              .from(hallkeeperProgress)
              .where(and(progressScope(configId, eventId), eq(hallkeeperProgress.rowKey, rowKey)))
              .limit(1);
            return tickNow;
          });
        } catch (error) {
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
