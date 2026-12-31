import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { NextSetupSheets } from "@omnitwin/types";
import type { Database } from "../db/client.js";
import { authenticate } from "../middleware/auth.js";
import { loadDayVenue } from "../services/hallkeeper-day-data.js";
import { nextSetupSheets } from "../services/next-setup-sheets.js";
import { canManageVenue } from "../utils/query.js";

// ---------------------------------------------------------------------------
// GET /hallkeeper/venues/:venueId/next-sheets — the approved setup sheets of
// the venue's next seven days, for its team's first screen (T-1159).
//
// PRIVACY: it names the venue's events, so its own floor (or a platform
// admin) alone may ask, as for the day's print beside it
// (hallkeeper-day-sheet.ts), decided before anything is read: another venue's
// staff are refused in the same words whether or not the venue exists. Sales
// open no sheet, and are refused too.
// ---------------------------------------------------------------------------

const Params = z.object({ venueId: z.uuid() });

export async function nextSetupSheetRoutes(server: FastifyInstance, opts: { readonly db: Database }): Promise<void> {
  const { db } = opts;
  server.get("/venues/:venueId/next-sheets", { preHandler: [authenticate] }, async (request, reply) => {
    void reply.header("Cache-Control", "private, no-store");
    const params = Params.safeParse(request.params);
    if (!params.success) return reply.status(400).send({ error: "Invalid venue", code: "VALIDATION_ERROR", details: params.error.issues });
    const { venueId } = params.data;
    if (!canManageVenue(request.user, venueId)) return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    const venue = await loadDayVenue(db, venueId);
    if (venue === null) return reply.status(404).send({ error: "Venue not found", code: "VENUE_NOT_FOUND" });
    const data: NextSetupSheets = await nextSetupSheets(db, venue, new Date());
    return { data };
  });
}
