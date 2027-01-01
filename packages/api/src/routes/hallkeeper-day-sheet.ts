import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { Database } from "../db/client.js";
import { authenticate } from "../middleware/auth.js";
import { DAY_SHEET_RATE_PER_MINUTE, MAX_DAY_SHEETS, assembleDay, listDayUses, loadDayVenue } from "../services/hallkeeper-day-data.js";
import { generateDayPdf } from "../services/hallkeeper-day-pdf.js";
import { isCalendarDate } from "../services/public-discovery.js";
import { canManageVenue } from "../utils/query.js";

// ---------------------------------------------------------------------------
// GET /hallkeeper/venues/:venueId/days/:date/sheet — a venue day as one PDF:
// the day's cover, then every event's own setup sheet, in the day's order.
//
// PRIVACY: the sheets carry contacts and free-text allergy and access notes,
// so the venue's floor (or a platform admin) alone may have it, decided
// before anything is read: another venue's staff are refused in the same
// words whether or not the venue exists. As with one event's sheet
// (routes/hallkeeper-sheet.ts) the PDF is rendered for this request, never
// stored, and marked `private, no-store`.
//
// Every refusal is sent as a reply with a code of its own, never thrown: the
// error normaliser would rename a code it does not know, and the Day Board
// says each in its own words.
// ---------------------------------------------------------------------------

/** How long a day may take, from the request's arrival here. Past it the reader is told, and nothing more is drawn. */
export const DAY_RENDER_DEADLINE_MS = 30_000;
/**
 * How long this request's connection may stay silent. Nothing is written until
 * the whole PDF is ready, and the server's own limit for a silent connection
 * (SOCKET_IDLE_TIMEOUT_MS in index.ts) is as long as the deadline above, so it
 * would drop the reader just before they are told.
 */
export const DAY_REQUEST_SOCKET_TIMEOUT_MS = 45_000;

const DayParams = z.object({
  venueId: z.uuid(),
  date: z.string().refine(isCalendarDate, "A day is a real calendar date, YYYY-MM-DD."),
});
const DownloadQuery = z.object({ download: z.enum(["true", "false"]).default("false") });

const PRINT_EACH = "Print each event’s sheet from the Day Board.";

export interface HallkeeperDaySheetOptions {
  readonly db: Database;
  /** The most event sheets one day prints; a test sets its own. */
  readonly maxSheets?: number;
  /** A test's own deadline. */
  readonly renderDeadlineMs?: number;
}

function keepOpen(request: FastifyRequest): void {
  try {
    request.raw.setTimeout(DAY_REQUEST_SOCKET_TIMEOUT_MS);
  } catch (error: unknown) {
    // Fastify's in-memory injector has no socket to keep open.
    request.log.debug({ err: error }, "the day's PDF request could not extend its connection's timeout");
  }
}

function refuse(reply: FastifyReply, status: number, body: { readonly error: string; readonly code: string } & Readonly<Record<string, unknown>>): FastifyReply {
  return reply.status(status).header("Cache-Control", "private, no-store").send(body);
}

export async function hallkeeperDaySheetRoutes(server: FastifyInstance, opts: HallkeeperDaySheetOptions): Promise<void> {
  const { db } = opts;
  const maxSheets = opts.maxSheets ?? MAX_DAY_SHEETS;
  const deadlineMs = opts.renderDeadlineMs ?? DAY_RENDER_DEADLINE_MS;
  const frontendUrl = process.env["FRONTEND_URL"] ?? null;

  server.get("/venues/:venueId/days/:date/sheet", {
    preHandler: [authenticate],
    config: { rateLimit: { max: DAY_SHEET_RATE_PER_MINUTE, timeWindow: "1 minute" } },
  }, async (request, reply) => {
    const deadline = AbortSignal.timeout(deadlineMs);
    keepOpen(request);

    const params = DayParams.safeParse(request.params);
    if (!params.success) {
      return refuse(reply, 400, { error: "Invalid venue or day", code: "VALIDATION_ERROR", details: params.error.issues });
    }
    const { venueId, date } = params.data;
    if (!canManageVenue(request.user, venueId)) {
      return refuse(reply, 403, { error: "Insufficient permissions", code: "FORBIDDEN" });
    }

    // Closed by the reader before it was answered: nobody is waiting, so nothing more is read or drawn.
    const closed = new AbortController();
    const onClose = (): void => { if (!reply.raw.writableFinished) closed.abort(); };
    reply.raw.once("close", onClose);
    // Gone already, while the sign-in was checked: no close is still to come.
    if (reply.raw.destroyed) closed.abort();
    const signal = AbortSignal.any([closed.signal, deadline]);
    try {
      signal.throwIfAborted();
      const venue = await loadDayVenue(db, venueId);
      if (venue === null) return refuse(reply, 404, { error: "Venue not found", code: "VENUE_NOT_FOUND" });

      const listing = await listDayUses(db, venue, date);
      if (listing.overCeiling) {
        return refuse(reply, 422, { error: `This day has more bookings than one PDF can hold. ${PRINT_EACH}`, code: "DAY_TOO_LARGE", cap: maxSheets });
      }
      if (listing.sheetCount > maxSheets) {
        return refuse(reply, 422, {
          error: `This day has ${String(listing.sheetCount)} event sheets; the day’s PDF prints up to ${String(maxSheets)}. ${PRINT_EACH}`,
          code: "DAY_TOO_LARGE", sheets: listing.sheetCount, cap: maxSheets,
        });
      }

      const baseUrl = frontendUrl ?? `${request.protocol}://${request.hostname}`;
      const day = await assembleDay(db, listing, baseUrl, new Date(), signal);
      const pdf = await generateDayPdf(day, { signal });
      const isDownload = DownloadQuery.safeParse(request.query).data?.download === "true";
      const venueWords = venue.name.replace(/[^a-zA-Z0-9-_ ]/gu, "").trim().replace(/\s+/gu, "-");
      const filename = `the-day-${venueWords === "" ? "" : `${venueWords}-`}${date}.pdf`;
      return await reply
        .header("Content-Type", "application/pdf")
        .header("Cache-Control", "private, no-store")
        .header("Content-Disposition", isDownload ? `attachment; filename="${filename}"` : "inline")
        .header("Content-Length", pdf.length)
        .send(pdf);
    } catch (error) {
      if (!signal.aborted || error !== signal.reason) throw error;
      // The connection is gone: there is nobody to answer.
      if (closed.signal.aborted) return reply.hijack();
      return refuse(reply, 503, { error: `This day’s PDF took too long to prepare. ${PRINT_EACH}`, code: "DAY_RENDER_TIMEOUT" });
    } finally {
      reply.raw.off("close", onClose);
    }
  });
}
