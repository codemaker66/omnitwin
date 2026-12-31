import type { FastifyInstance } from "fastify";
import type { Database } from "../db/client.js";
import { authenticate } from "../middleware/auth.js";
import { readVenueZone } from "../services/venue-operating-settings.js";

// ---------------------------------------------------------------------------
// Auth session routes
//
// Clerk proves identity. This endpoint returns Venviewer authorization state
// from our database-resolved request.user, including platformRole. Frontend
// consumers may use it for navigation, but API routes remain the authority.
//
// With it goes the time zone of their venue, so that a page of its staff has
// the venue's clock before it draws its first hour: a clock learned later
// would first show one time and then another. Where it cannot be read the
// question fails, as when the person cannot be read: hours written down by the
// wrong clock would be worse than being asked to try again.
// ---------------------------------------------------------------------------

export async function authRoutes(server: FastifyInstance, { db }: { readonly db: Database }): Promise<void> {
  server.get("/me", { preHandler: [authenticate] }, async (request) => ({
    data: {
      id: request.user.id,
      email: request.user.email,
      name: request.user.name,
      role: request.user.role,
      platformRole: request.user.platformRole,
      venueId: request.user.venueId,
      venueTimeZone: request.user.venueId === null ? null
        : await readVenueZone(db, request.user.venueId),
    },
  }));
}
