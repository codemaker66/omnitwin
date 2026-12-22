import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { EVENT_PLANNING_CONTEXT_NOT_FOUND, EventPlanningContextQuerySchema } from "@omnitwin/types";
import type { Database } from "../db/client.js";
import { authenticate } from "../middleware/auth.js";
import { loadEventPlanningContext } from "../services/event-planning-context.js";

const EventParamSchema = z.object({ eventId: z.uuid() });

/** GET /events/:eventId/planning-context: one event's booked rooms and times,
 *  its phases, and the stock its reader may see today, answered as
 *  `{ data }`. Read-only. */
export async function eventPlanningContextRoutes(server: FastifyInstance, options: { db: Database }): Promise<void> {
  server.get("/:eventId/planning-context", { preHandler: [authenticate] }, async (request, reply) => {
    // Bookings and stock for one signed-in reader: never in a shared cache.
    reply.header("Cache-Control", "private, no-store");
    const params = EventParamSchema.safeParse(request.params);
    const query = EventPlanningContextQuerySchema.safeParse(request.query);
    if (!params.success || !query.success) {
      return reply.status(400).send({ error: "Invalid planning context request", code: "VALIDATION_ERROR" });
    }
    const context = await loadEventPlanningContext(options.db, request.user.id, params.data.eventId, query.data.configurationId,
      (error) => {
        // The venue's stock assessment refused to assess. The answer still
        // goes out, with its assessments named as unavailable; the refusal is
        // logged here at the level its own status had, so a 200 hides nothing.
        const record = { err: error, code: error.code, eventId: params.data.eventId };
        if (error.status >= 500) request.log.error(record, "planning context: the stock assessment failed");
        else request.log.warn(record, "planning context: the stock assessment was refused");
      });
    if (context === null) {
      // One answer for a missing event, another venue's, one this reader has
      // no live link to, and an unlinked layout: existence is never confirmed.
      return reply.status(404).send({ error: "Event not found", code: EVENT_PLANNING_CONTEXT_NOT_FOUND });
    }
    return { data: context };
  });
}
