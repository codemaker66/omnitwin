import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { and, asc, eq, isNull } from "drizzle-orm";
import {
  EnquirySentenceRequestSchema,
  KnownCallersRequestSchema,
  KnownCallersSchema,
  LogCallRequestSchema,
  LoggedCallSchema,
  type EnquirySentenceReading,
} from "@omnitwin/types";
import type { Database } from "../db/client.js";
import { besideTheRequest } from "../db/connection-wait.js";
import { spaces, venues } from "../db/schema.js";
import { authenticate } from "../middleware/auth.js";
import { reportFailureAfterWrite } from "../observability/report-failure.js";
import { notifyCommercialTeam } from "../services/commercial-notifications.js";
import { findKnownCallers, logCall, loggedCallNotice } from "../services/enquiry-intake.js";
import { readEnquirySentence, venueToday } from "../services/enquiry-sentence.js";
import { isVenueCommercialMember } from "../utils/query.js";

// ---------------------------------------------------------------------------
// A caller's sentence, and the call it becomes, for the venue's own team.
//
// POST /venues/:venueId/enquiry-intake/read — the sentence read into an
// enquiry's fields (T-941) by the deterministic reader
// (services/enquiry-sentence.ts) against the venue's today on its own clock
// and the venue's own rooms. It WRITES NOTHING: the person confirms or
// corrects the fields before anything is kept.
//
// POST /venues/:venueId/enquiry-intake/known-callers — the venue's own people
// who hold the number or the address, so that a known caller joins their own
// record (T-1024). It writes nothing, and is a POST so that nobody's number is
// ever part of an address a log or a browser's history keeps.
//
// POST /venues/:venueId/enquiry-intake — the call, kept as an enquiry
// (services/enquiry-intake.ts). Every press carries an Idempotency-Key: a
// press whose answer was lost is pressed again and answered with the enquiry
// the first one made (200, idempotency-replay: true), never a second one.
// Nothing is sent to the caller; the venue's team is told in the app.
//
// Who may ask: the venue's own commercial team (admin, manager, staff, sales
// at this venue), the people who answer its enquiries; a Venviewer platform
// admin is not one of them unless they work at the venue. A member of another
// venue, a hallkeeper, a client or planner, and anyone asking about a venue
// that does not exist get the same refusal, so the answer never says whether a
// venue exists.
// ---------------------------------------------------------------------------

const VenueParam = z.object({ venueId: z.uuid() });

const IdempotencyKeyHeader = z.uuid();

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

  /** The venue asked about, while the asker is on its commercial team and it
   *  is in use; null for every refusal, which all read the same. */
  async function venueOf(request: FastifyRequest, venueId: string): Promise<{ readonly timezone: string } | null> {
    if (!isVenueCommercialMember(request.user, venueId)) return null;
    const [venue] = await db.select({ timezone: venues.timezone }).from(venues)
      .where(and(eq(venues.id, venueId), isNull(venues.deletedAt)))
      .limit(1);
    return venue ?? null;
  }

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
    const venue = await venueOf(request, venueId);
    if (venue === null) {
      return reply.status(403).send(REFUSED);
    }
    const rooms = await db.select({ spaceId: spaces.id, name: spaces.name }).from(spaces)
      .where(and(eq(spaces.venueId, venueId), isNull(spaces.deletedAt)))
      .orderBy(asc(spaces.sortOrder), asc(spaces.name));
    const clock = todayAt(now(), venue.timezone);
    const data: EnquirySentenceReading = readEnquirySentence(body.data.sentence, { ...clock, rooms });
    return { data };
  });

  server.post("/:venueId/enquiry-intake/known-callers", { preHandler: [authenticate] }, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const params = VenueParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid venue ID", code: "VALIDATION_ERROR" });
    }
    const { venueId } = params.data;
    if (await venueOf(request, venueId) === null) {
      return reply.status(403).send(REFUSED);
    }
    const body = KnownCallersRequestSchema.safeParse(request.body);
    if (!body.success) {
      return reply.status(400).send({ error: "Give a phone number or an email", code: "VALIDATION_ERROR", details: body.error.issues });
    }
    return { data: KnownCallersSchema.parse(await findKnownCallers(db, venueId, body.data)) };
  });

  server.post("/:venueId/enquiry-intake", { preHandler: [authenticate] }, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const params = VenueParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid venue ID", code: "VALIDATION_ERROR" });
    }
    const { venueId } = params.data;
    if (await venueOf(request, venueId) === null) {
      return reply.status(403).send(REFUSED);
    }
    const key = IdempotencyKeyHeader.safeParse(request.headers["idempotency-key"]);
    if (!key.success) {
      return reply.status(400).send({
        error: "The call could not be logged safely: its Idempotency-Key must be a uuid",
        code: "VALIDATION_ERROR",
        details: [{ path: ["idempotency-key"], message: "Idempotency-Key must be a uuid" }],
      });
    }
    const body = LogCallRequestSchema.safeParse(request.body);
    if (!body.success) {
      return reply.status(400).send({ error: "Some of the call's details cannot be kept as they are", code: "VALIDATION_ERROR", details: body.error.issues });
    }

    const result = await logCall(db, { venueId, actorId: request.user.id, key: key.data, call: body.data });
    if (!result.ok) {
      return reply.status(result.status).send({
        error: result.error,
        code: result.code,
        ...(result.enquiryId === undefined ? {} : { enquiryId: result.enquiryId }),
      });
    }
    const { logged, replay, roomName } = result;
    // Ids only: never the caller's name, number, address or words.
    request.log.info(
      { event: "enquiry.call_logged", enquiryId: logged.enquiryId, venueId, replay, linked: logged.person !== null, answered: logged.answered },
      "enquiry.call_logged",
    );
    if (!replay) {
      // The call is kept; telling the team of it is not what the press waits
      // for, and a notice that fails never turns a kept call into a failed one.
      await besideTheRequest(async () => {
        try {
          await notifyCommercialTeam(db, loggedCallNotice({
            venueId, call: body.data, roomName, actor: { id: request.user.id, name: request.user.name },
          }));
        } catch (err) {
          reportFailureAfterWrite(request.log, err, {
            event: "enquiry.notification_failed",
            message: "call logged but the in-app notification could not be written",
            fields: { enquiryId: logged.enquiryId, venueId },
            tags: { "enquiry.event": "enquiry.notification_failed", "enquiry.id": logged.enquiryId, "enquiry.venue": venueId },
          });
        }
      });
    }
    reply.header("idempotency-replay", String(replay));
    return reply.status(replay ? 200 : 201).send({ data: LoggedCallSchema.parse(logged) });
  });
}
