import type { FastifyBaseLogger, FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { LetInToEventSchema, type EventParticipant } from "@omnitwin/types";
import type { Database } from "../db/client.js";
import { authenticate } from "../middleware/auth.js";
import { sendInvitation } from "../services/event-invitations.js";
import { letIn, mayWriteAgain, readEventClient, readEventClients, takeOff, takeUpInvitations } from "../services/event-participation.js";

// ---------------------------------------------------------------------------
// Who of the client's side may open an event's own page
//
//   GET  /events/:eventId/participants                       who is let in
//   POST /events/:eventId/participants                       let somebody in
//   POST /events/:eventId/participants/:participantId/letter   write to them again
//   POST /events/:eventId/participants/:participantId/removal  take them off
//   POST /me/event-invitations/take-up                       my own, taken up
//
// The first four are the office's, but the venue's other people read who can
// open the page, by name. Letting somebody in writes the row and then sends the
// one letter that tells them; the answer says what is known of it by then. A
// name put right for somebody who is in already sends none. The last is asked by
// a client's own page before it reads anything: a row the office wrote for an
// address is taken up by the account that has proved that address, and by no
// other. Whether such an account exists is told to nobody.
// The rules live in services/event-participation.ts, and the letter's in
// services/event-invitations.ts.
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

  /** Somebody let in, once their letter has been handed over where it may go: a new one, or one that did not go. */
  const written = async (log: FastifyBaseLogger, eventId: string, participant: EventParticipant): Promise<EventParticipant> => {
    if (!participant.takenUp && (participant.letter?.state === "going" || participant.letter?.canSendAgain === true)) {
      return await sendInvitation(db, log, eventId, participant, readEventClient);
    }
    return participant;
  };

  server.get("/:eventId/participants", { preHandler: [authenticate] }, async (request, reply) => {
    const params = EventParam.safeParse(request.params);
    if (!params.success) return validationError(reply, params.error.issues);
    const result = await readEventClients(db, request.user, params.data.eventId);
    if (!result.ok) return reply.status(result.status).send({ error: result.error, code: result.code });
    return personal(reply).send({ data: result.clients });
  });

  server.post("/:eventId/participants", { preHandler: [authenticate] }, async (request, reply) => {
    const params = EventParam.safeParse(request.params);
    if (!params.success) return validationError(reply, params.error.issues);
    const body = LetInToEventSchema.safeParse(request.body);
    if (!body.success) return validationError(reply, body.error.issues);
    const result = await letIn(db, request.user, params.data.eventId, body.data);
    if (!result.ok) return reply.status(result.status).send({ error: result.error, code: result.code });
    const participant = result.toTell ? await written(request.log, params.data.eventId, result.participant) : result.participant;
    return personal(reply).status(result.created ? 201 : 200).send({ data: participant });
  });

  // The letter of somebody who is let in, once more: only where it did not go,
  // or where nobody can tell and the email service would still know it again.
  server.post("/:eventId/participants/:participantId/letter", { preHandler: [authenticate] }, async (request, reply) => {
    const params = ParticipantParam.safeParse(request.params);
    if (!params.success) return validationError(reply, params.error.issues);
    const result = await mayWriteAgain(db, request.user, params.data.eventId, params.data.participantId);
    if (!result.ok) return reply.status(result.status).send({ error: result.error, code: result.code });
    return personal(reply).send({ data: await written(request.log, params.data.eventId, result.participant) });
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
