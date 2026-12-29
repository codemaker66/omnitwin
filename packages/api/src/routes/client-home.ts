import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Database } from "../db/client.js";
import { authenticate } from "../middleware/auth.js";
import { loadClientHome } from "../services/client-home.js";

/**
 * GET /client-home — the signed-in person's own events and plans, where a
 * client or planner lands after sign-in (fix-first 12). It reads by the
 * caller's id alone, so there is nothing to point at someone else's work.
 *
 * `review=true` asks how each plan stands with the venue as well. The answer
 * carries it only then: older web code reads the home with a strict schema,
 * and a page left open on it must keep reading its plans. Anything but "true"
 * leaves it out.
 */
const HomeQuery = z.object({ review: z.enum(["true", "false"]).default("false") });

export async function clientHomeRoutes(server: FastifyInstance, options: { db: Database }): Promise<void> {
  server.get("/", { preHandler: [authenticate] }, async (request, reply) => {
    // A person's own list must never enter a shared HTTP cache.
    reply.header("Cache-Control", "private, no-store");
    const query = HomeQuery.safeParse(request.query);
    return { data: await loadClientHome(options.db, request.user.id, { review: query.success && query.data.review === "true" }) };
  });
}
