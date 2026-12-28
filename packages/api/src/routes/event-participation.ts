import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { LetInToEventSchema } from "@omnitwin/types";
import type { Database } from "../db/client.js";
import { authenticate } from "../middleware/auth.js";
import { letIn, listParticipants, takeOff, takeUpInvitations } from "../services/event-participation.js";

// ---------------------------------------------------------------------------
// Who of the client's side may open an event's own page
//
//   GET  /events/:eventId/participants                       who is let in
//   POST /events/:eventId/participants                       let somebody in
//   POST /events/:eventId/participants/:participantId/removal  take them off
//   POST /me/event-invitations/take-up                       my own, taken up
//
// The first three are the office's. The last is asked by a client's own page
// before it reads anything: a row the office wrote for an address is taken up
// by the account that has proved that address, and by no other. Whether such
// an account exists is told to nobody. The rules live in
// services/event-participation.ts.
// ---------------------------------------------------------------------------

const EventParam = z.object({ eventId: z.uuid() });
const ParticipantParam = EventParam.extend({ participantId: z.uuid() });

/** The answers name people: no store on the way keeps one. */
function personal(reply: FastifyReply): FastifyReply {
  return reply.header("Cache-Control", "private, no-store").header("Vary", "Authorization");
}

function validationError(reply: FastifyReply, details: unknown): FastifyReply {
  return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details });
}

export async function eventParticipationRoutes(server: FastifyInstance, opts: { db: Database }): Promise<void> {
  const { db } = opts;

  server.get("/:eventId/participants", { preHandler: [authenticate] }, async (request, reply) => {
    const params = EventParam.safeParse(request.params);
    if (!params.success) return validationError(reply, params.error.issues);
    const result = await listParticipants(db, request.user, params.data.eventId);
    if (!result.ok) return reply.status(result.status).send({ error: result.error, code: result.code });
    return personal(reply).send({ data: { eventId: params.data.eventId, participants: result.participants } });
  });

  server.post("/:eventId/participants", { preHandler: [authenticate] }, async (request, reply) => {
    const params = EventParam.safeParse(request.params);
    if (!params.success) return validationError(reply, params.error.issues);
    const body = LetInToEventSchema.safeParse(request.body);
    if (!body.success) return validationError(reply, body.error.issues);
    const result = await letIn(db, request.user, params.data.eventId, body.data);
    if (!result.ok) return reply.status(result.status).send({ error: result.error, code: result.code });
    return personal(reply).status(result.created ? 201 : 200).send({ data: result.participant });
  });

  server.post("/:eventId/participants/:participantId/removal", { preHandler: [authenticate] }, async (request, reply) => {
    const params = ParticipantParam.safeParse(request.params);
    if (!params.success) return validationError(reply, params.error.issues);
    const result = await takeOff(db, request.user, params.data.eventId, params.data.participantId);
    if (!result.ok) return reply.status(result.status).send({ error: result.error, code: result.code });
    return personal(reply).send({ data: result.participant });
  });
}

export async function eventInvitationRoutes(server: FastifyInstance, opts: { db: Database }): Promise<void> {
  const { db } = opts;

  server.post("/take-up", { preHandler: [authenticate] }, async (request, reply) => {
    const takenUp = await takeUpInvitations(db, request.user.id);
    return personal(reply).send({ data: { takenUp: takenUp ?? 0, worksForAVenue: takenUp === null } });
  });
}
