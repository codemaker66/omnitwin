import type { FastifyInstance } from "fastify";
import { GuestFindRequestSchema, GuestRemoveRequestSchema } from "@omnitwin/types/plan-guests";
import type { Database } from "../db/client.js";
import { authenticate, type JwtUser } from "../middleware/auth.js";
import { findPlanGuests, removePlanGuests } from "../services/plan-guest-erasure.js";
import { canErasePeople } from "../utils/query.js";
import { RETRY_ANSWER, lockConflictOf } from "../utils/sql-state.js";

// ---------------------------------------------------------------------------
// A guest who asks for their name to be taken away (docs/operations/
// erasure-requests.md): the venue finds their card by name, in every plan at
// the venue or in one, and takes it away with the needs on it.
//
//   POST /guest-cards/find    { name, planId | null }
//   POST /guest-cards/remove  { guests: [{ planId, seated, key, guestName, guestParty, take }] }
//
// For the venue's administrators and managers, who erase people
// (POST /people/:id/erase), and for their own venue alone. A platform
// administrator is shown no guest, here as in a plan, unless they have one of
// those roles at the venue. Both work whether or not keeping guests is open.
//
// Both are posts, so that a name stands in no address, and a log line says how
// many were found and how many went, never for whom.
// ---------------------------------------------------------------------------

/** Somebody looking for one guest asks a few times; nobody reads a venue's guests through this. */
const FINDER_ALLOWANCE = { max: 60, timeWindow: "1 minute" } as const;
const BODY_LIMIT_BYTES = 160_000;

const FORBIDDEN = { error: "Only the venue's administrators and managers can look for a guest", code: "FORBIDDEN" } as const;
const NOT_FOUND = { error: "One of these plans was not found at your venue. Nothing was taken away.", code: "PLAN_NOT_FOUND" } as const;
/** The office looks again before it presses: who asked may have another seat now, and somebody else theirs. */
const CHANGED = { error: "These guests have changed since you looked for them. Nobody was taken away. Look for the name again.", code: "GUESTS_CHANGED" } as const;
/** Without what was sent, or where in it: it is a name. */
const INVALID = { error: "This request could not be read", code: "VALIDATION_ERROR" } as const;

/** The venue whose guests this account may look for, or null. What the account is on the platform says nothing here. */
function finderVenue(user: JwtUser): string | null {
  return user.venueId !== null && canErasePeople({ role: user.role, venueId: user.venueId, platformRole: "none" }, user.venueId) ? user.venueId : null;
}

export async function guestCardRoutes(server: FastifyInstance, { db }: { readonly db: Database }): Promise<void> {
  const options = { preHandler: [authenticate], bodyLimit: BODY_LIMIT_BYTES, config: { rateLimit: FINDER_ALLOWANCE } };

  server.post("/find", options, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const venueId = finderVenue(request.user);
    if (venueId === null) return reply.status(403).send(FORBIDDEN);
    const body = GuestFindRequestSchema.safeParse(request.body);
    if (!body.success) return reply.status(400).send(INVALID);
    const answer = await findPlanGuests(db, venueId, body.data);
    request.log.info({ event: "guest_cards.searched", venueId, found: answer.found.length, more: answer.more }, "guests were looked for by name");
    return { data: answer };
  });

  server.post("/remove", options, async (request, reply) => {
    const venueId = finderVenue(request.user);
    if (venueId === null) return reply.status(403).send(FORBIDDEN);
    const body = GuestRemoveRequestSchema.safeParse(request.body);
    if (!body.success) return reply.status(400).send(INVALID);
    try {
      const { kind, ...went } = await removePlanGuests(db, venueId, request.user.id, body.data);
      if (kind === "not-there") return await reply.status(404).send(NOT_FOUND);
      if (kind === "changed") return await reply.status(409).send(CHANGED);
      request.log.info({ event: "guest_cards.removed", venueId, ...went }, "guests were taken away for somebody who asked");
      return { data: went };
    } catch (error) {
      if (lockConflictOf(error) === null) throw error;
      return reply.status(409).send(RETRY_ANSWER);
    }
  });
}
