import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { and, asc, eq, isNull } from "drizzle-orm";
import { EnquirySentenceRequestSchema, type EnquirySentenceReading } from "@omnitwin/types";
import type { Database } from "../db/client.js";
import { spaces, venues } from "../db/schema.js";
import { authenticate } from "../middleware/auth.js";
import { readEnquirySentence, venueToday } from "../services/enquiry-sentence.js";
import { isVenueCommercialMember } from "../utils/query.js";

// ---------------------------------------------------------------------------
// POST /venues/:venueId/enquiry-intake/read — a caller's sentence read into
// an enquiry's fields (T-941), for the venue's own team.
//
// The sentence is read by the deterministic reader (services/enquiry-sentence.ts)
// against the venue's today on its own clock and the venue's own rooms. It
// WRITES NOTHING: the person confirms or corrects the fields before anything
// is kept, which a later route does.
//
// Who may ask: the venue's own commercial team (admin, manager, staff, sales
// at this venue), the people who answer its enquiries; a Venviewer platform
// admin is not one of them unless they work at the venue. A member of another
// venue, a hallkeeper, a client or planner, and anyone asking about a venue
// that does not exist get the same refusal, so the answer never says whether a
// venue exists.
// ---------------------------------------------------------------------------

const VenueParam = z.object({ venueId: z.uuid() });

const REFUSED = { error: "Insufficient permissions", code: "FORBIDDEN" } as const;

/** The venue's today on its own clock; its clock as stored, or Glasgow's if that is not a time zone. */
function todayAt(now: Date, timeZone: string): { readonly today: string; readonly timeZone: string } {
  try {
    return { today: venueToday(now, timeZone), timeZone };
  } catch (err) {
    if (!(err instanceof RangeError)) throw err;
    return { today: venueToday(now, "Europe/London"), timeZone: "Europe/London" };
  }
}

export async function enquiryIntakeRoutes(
  server: FastifyInstance,
  opts: {
    readonly db: Database;
    /** The clock the venue's today is read from; tests fix it. */
    readonly now?: () => Date;
  },
): Promise<void> {
  const { db } = opts;
  const now = opts.now ?? (() => new Date());

  server.post("/:venueId/enquiry-intake/read", { preHandler: [authenticate] }, async (request, reply) => {
    const params = VenueParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid venue ID", code: "VALIDATION_ERROR" });
    }
    const { venueId } = params.data;
    if (!isVenueCommercialMember(request.user, venueId)) {
      return reply.status(403).send(REFUSED);
    }
    const body = EnquirySentenceRequestSchema.safeParse(request.body);
    if (!body.success) {
      return reply.status(400).send({ error: "Write the caller's sentence first", code: "VALIDATION_ERROR", details: body.error.issues });
    }
    const [venue] = await db.select({ timezone: venues.timezone }).from(venues)
      .where(and(eq(venues.id, venueId), isNull(venues.deletedAt)))
      .limit(1);
    if (venue === undefined) {
      return reply.status(403).send(REFUSED);
    }
    const rooms = await db.select({ spaceId: spaces.id, name: spaces.name }).from(spaces)
      .where(and(eq(spaces.venueId, venueId), isNull(spaces.deletedAt)))
      .orderBy(asc(spaces.sortOrder), asc(spaces.name));
    const clock = todayAt(now(), venue.timezone);
    const data: EnquirySentenceReading = readEnquirySentence(body.data.sentence, { ...clock, rooms });
    return { data };
  });
}
