import type { FastifyInstance, FastifyReply } from "fastify";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import {
  NUMBERS_TOLD_CHANGED, NumbersSaidOfSchema, NumbersSeenSchema, NumbersToPassOnSchema, NumbersToldStandingSchema, SaveNumbersToldSchema, SayTheyKnowSchema,
} from "@omnitwin/types";
import { venues } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { authenticate } from "../middleware/auth.js";
import { readNumbersSeen, readNumbersToPassOn, sayTheyKnow, takeBackSaid, type NumbersRefused } from "../services/numbers-seen.js";
import { readNumbersTold, saveNumbersTold } from "../services/numbers-told.js";
import { canEverAccessInternalEvent, canReadDiary, canSetNumbersTold } from "../utils/query.js";

// ---------------------------------------------------------------------------
// Who knows an event's guest numbers (T-1160)
//
//   GET  /events/numbers-to-pass-on                     how many events ahead have some, and the soonest
//   GET  /events/:eventId/numbers-seen                  the numbers, and who knows them
//   POST /events/:eventId/numbers-seen                  a department knows them
//   POST /events/:eventId/numbers-seen/:saidId/taking-back   it was said by mistake
//   GET  /venues/:venueId/numbers-told                  the departments the venue tells
//   PUT  /venues/:venueId/numbers-told                  the whole list, or null to take them all off
//
// The first four are for everybody who works the venue's floor, as an
// acknowledgement is. The list is read with the venue's other rules, and set by
// its administrators and managers. A save says which list it was made over: one
// changed since is refused with the list as it stands (409 NUMBERS_TOLD_CHANGED).
// ---------------------------------------------------------------------------

const EventParam = z.object({ eventId: z.uuid() });
const SaidParam = EventParam.extend({ saidId: z.uuid() });
const VenueParam = z.object({ venueId: z.uuid() });
const FORBIDDEN = { error: "Insufficient permissions", code: "FORBIDDEN" } as const;

/** The answers name colleagues: no store on the way keeps one. */
const personal = (reply: FastifyReply): FastifyReply => reply.header("Cache-Control", "private, no-store").header("Vary", "Authorization");
const invalid = (reply: FastifyReply, details: unknown): FastifyReply => reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details });
const refuse = (reply: FastifyReply, { status, error, code }: NumbersRefused): FastifyReply => reply.status(status).send({ error, code });

export async function eventNumbersSeenRoutes(server: FastifyInstance, opts: { db: Database }): Promise<void> {
  const { db } = opts;

  server.get("/numbers-to-pass-on", { preHandler: [authenticate] }, async (request, reply) => {
    if (!canEverAccessInternalEvent(request.user)) return reply.status(403).send(FORBIDDEN);
    const { venueId } = request.user;
    const waiting = venueId === null ? { events: 0, soonest: null } : await readNumbersToPassOn(db, venueId, Date.now());
    return personal(reply).send({ data: NumbersToPassOnSchema.parse(waiting) });
  });

  server.get("/:eventId/numbers-seen", { preHandler: [authenticate] }, async (request, reply) => {
    const params = EventParam.safeParse(request.params);
    if (!params.success) return invalid(reply, params.error.issues);
    const answer = await readNumbersSeen(db, request.user, params.data.eventId);
    return answer.ok ? personal(reply).send({ data: NumbersSeenSchema.parse(answer.data) }) : refuse(reply, answer);
  });

  server.post("/:eventId/numbers-seen", { preHandler: [authenticate] }, async (request, reply) => {
    const params = EventParam.safeParse(request.params);
    if (!params.success) return invalid(reply, params.error.issues);
    const said = SayTheyKnowSchema.safeParse(request.body);
    if (!said.success) return invalid(reply, said.error.issues);
    const answer = await sayTheyKnow(db, request.user, params.data.eventId, said.data);
    return answer.ok ? personal(reply).status(answer.data.first ? 201 : 200).send({ data: NumbersSaidOfSchema.parse(answer.data) }) : refuse(reply, answer);
  });

  server.post("/:eventId/numbers-seen/:saidId/taking-back", { preHandler: [authenticate] }, async (request, reply) => {
    const params = SaidParam.safeParse(request.params);
    if (!params.success) return invalid(reply, params.error.issues);
    const answer = await takeBackSaid(db, request.user, params.data.eventId, params.data.saidId);
    return answer.ok ? personal(reply).send({ data: NumbersSeenSchema.parse(answer.data) }) : refuse(reply, answer);
  });
}

export async function numbersToldRoutes(server: FastifyInstance, opts: { db: Database }): Promise<void> {
  const { db } = opts;

  server.get("", { preHandler: [authenticate] }, async (request, reply) => {
    const params = VenueParam.safeParse(request.params);
    if (!params.success) return invalid(reply, params.error.issues);
    if (!canReadDiary(request.user, params.data.venueId)) return reply.status(403).send(FORBIDDEN);
    return personal(reply).send({ data: NumbersToldStandingSchema.parse(await readNumbersTold(db, params.data.venueId)) });
  });

  server.put("", { preHandler: [authenticate] }, async (request, reply) => {
    const params = VenueParam.safeParse(request.params);
    if (!params.success) return invalid(reply, params.error.issues);
    const { venueId } = params.data;
    if (!canSetNumbersTold(request.user, venueId)) return reply.status(403).send(FORBIDDEN);
    const sent = SaveNumbersToldSchema.safeParse(request.body ?? {});
    if (!sent.success) return invalid(reply, sent.error.issues);
    const [venue] = await db.select({ id: venues.id }).from(venues).where(and(eq(venues.id, venueId), isNull(venues.deletedAt))).limit(1);
    if (venue === undefined) return reply.status(404).send({ error: "Venue not found", code: "NOT_FOUND" });
    const outcome = await saveNumbersTold(db, { venueId, changedBy: request.user.id, sent: sent.data });
    const standing = NumbersToldStandingSchema.parse(outcome.standing);
    if (outcome.saved) return personal(reply).send({ data: standing });
    return reply.status(409).send({
      error: "The list was changed after you opened it. Nothing of yours has been saved.", code: NUMBERS_TOLD_CHANGED, details: standing,
    });
  });
}
