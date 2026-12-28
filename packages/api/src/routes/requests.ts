import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import {
  HandoverShiftResultSchema,
  HandoverShiftSchema,
  CreateVenueRequestSchema,
  EventClientSchema,
  RequestListQuerySchema,
  RequestStatusHistoryEntrySchema,
  RequestTransitionSchema,
  RequestsWaitingSchema,
  VenueHandlerSchema,
  VenueRequestSchema,
  type ConversationCommand,
  type ConversationCommandAck,
  type RequestTransition,
} from "@omnitwin/types";
import { requestStatusHistory } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { authenticate, isPlatformAdmin } from "../middleware/auth.js";
import { canHandleRequests, canManageVenue } from "../utils/query.js";
import {
  announceEscalation,
  announceRequestMade,
  announceRequestStep,
  pushRequestMade,
  pushRequestStep,
} from "../services/request-announcements.js";
import { executeConversationCommand } from "../services/conversation-commands.js";
import {
  handoverShiftCore,
  createRequestCore,
  listBookingClients,
  listRequestHandlers,
  listRequestsForVenue,
  readRequest,
  requestsWaiting,
  runRequestEscalationPass,
  transitionRequestCore,
  type RequestActor,
  type RequestDeny,
} from "../services/requests.js";

// ---------------------------------------------------------------------------
// The request surface (Ship Friday slice 10, gate line 22).
//
// Thin on purpose: parse, delegate to services/requests.ts, shape the reply,
// and announce the change AFTER the core has committed, through
// services/request-announcements.ts, as every other door does. The
// tenancy gate, the audience rule, the idempotency guard and the ladder all
// live in the core, so any future caller gets the same answers HTTP does.
// ---------------------------------------------------------------------------

const VenueParam = z.object({ venueId: z.uuid() });
const IdParam = z.object({ id: z.uuid() });
const BookingQuery = z.object({ bookingId: z.uuid() });
const IdempotencyKeyHeader = z.uuid();

function validationError(reply: FastifyReply, details: unknown): FastifyReply {
  return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details });
}

function sendDeny(reply: FastifyReply, result: RequestDeny): FastifyReply {
  // A refused "I'll take this" carries who has it, so the screen can say so.
  return reply.status(result.status).send(
    result.ownerName === undefined
      ? { error: result.error, code: result.code }
      : { error: result.error, code: result.code, ownerName: result.ownerName },
  );
}

function isDeny(value: unknown): value is RequestDeny {
  return typeof value === "object"
    && value !== null
    && "ok" in value
    && (value as { readonly ok: unknown }).ok === false;
}

function actorOf(request: FastifyRequest): RequestActor {
  return {
    id: request.user.id,
    name: request.user.name,
    role: request.user.role,
    venueId: request.user.venueId,
    platformRole: request.user.platformRole,
  };
}

// --- Keyed steps (L9: the offline queue's replay) ----------------------------
// A step pressed with no connection is replayed later with the key it was
// pressed with. Through the ledger, a step the server already took (its
// answer lost on the way back) replays its first outcome rather than meeting
// the ladder again, and a step someone else's move overtook is refused once
// and refused the same way on every resend. The ledger re-checks that the
// person sending it may still see the recorded venue, and the core checks
// they may still handle the floor, so a queued press from someone whose
// access has gone is refused, never applied in their old name.

/** The command a step is on the conversation ledger, with the state, owner
 *  and round it was pressed against when the press says (a replay from the
 *  offline queue). */
function stepCommand(requestId: string, commandId: string, transition: RequestTransition): ConversationCommand {
  const expected = {
    ...(transition.expectedState === undefined ? {} : { expectedState: transition.expectedState }),
    ...(transition.expectedOwnerUserId === undefined ? {} : { expectedOwnerUserId: transition.expectedOwnerUserId }),
    ...(transition.expectedRoundStartedAt === undefined ? {} : { expectedRoundStartedAt: transition.expectedRoundStartedAt }),
  };
  switch (transition.to) {
    case "acknowledged":
      return { kind: "request.acknowledge", commandId, requestId, ...expected, payload: {} };
    case "accepted":
      return { kind: "request.accept", commandId, requestId, ...expected, payload: {} };
    case "underway":
      return { kind: "request.underway", commandId, requestId, ...expected, payload: {} };
    case "handed-over":
      return { kind: "request.handover", commandId, requestId, ...expected, payload: { toUserId: transition.toUserId } };
    case "resolved":
      return { kind: "request.resolve", commandId, requestId, ...expected, payload: { outcome: transition.outcome, note: transition.note } };
    case "reopened":
      return { kind: "request.reopen", commandId, requestId, ...expected, payload: { note: transition.note } };
    default: {
      const exhausted: never = transition;
      throw new Error(`Unhandled transition ${String(exhausted)}`);
    }
  }
}

/** A replayed refusal carries its code but not its words: say them again
 *  from the request as it stands, naming who has it where that is the point. */
function refusalWords(ack: ConversationCommandAck): { readonly error: string; readonly ownerName?: string } {
  const ownerName = ack.ownerName ?? ack.request?.ownerName ?? undefined;
  const named = ownerName === undefined ? {} : { ownerName };
  if (ack.error !== undefined) return { error: ack.error, ...named };
  switch (ack.code) {
    case "REQUEST_TAKEN":
    case "NOT_OWNER":
      return { error: `${ownerName ?? "Somebody else"} has this.`, ...named };
    case "REQUEST_STATE_CONFLICT":
      return { error: "That was not the next step for this request when it arrived.", ...named };
    case "FORBIDDEN":
      return { error: "Forbidden" };
    case "NOT_FOUND":
      return { error: "Request not found" };
    default:
      return { error: "This step was refused when it first arrived.", ...named };
  }
}

async function runKeyedStep(
  db: Database,
  request: FastifyRequest,
  reply: FastifyReply,
  command: ConversationCommand,
): Promise<FastifyReply> {
  // The ledger records the actor's venue scope, as the socket's door does.
  const actorVenueId = request.user.venueId;
  if (actorVenueId === null) {
    return reply.status(400).send({
      error: "Keyed request steps require a venue-scoped session",
      code: "IDEMPOTENCY_REQUIRES_VENUE",
    });
  }
  const execution = await executeConversationCommand(db, actorOf(request), actorVenueId, command, undefined, request.log);
  const { ack } = execution;
  if (execution.changed !== null && execution.changed.kind === "request.updated") {
    // Committed now → announced; a replay announces nothing.
    announceRequestStep(request.log, execution.changed.request, execution.changed.notificationIds, request.user.id, execution.changed.said);
  }
  reply.header("idempotency-replay", String(ack.replay));
  if (ack.outcome === "rejected") {
    return reply.status(ack.status).send({ code: ack.code ?? "REJECTED", ...refusalWords(ack) });
  }
  if (ack.request === undefined) {
    // Recorded as applied, but the row is gone: nothing is invented.
    return reply.status(404).send({ error: "Request not found", code: "NOT_FOUND" });
  }
  return reply.status(200).send({ data: VenueRequestSchema.parse(ack.request) });
}

// ---------------------------------------------------------------------------
// /venues/:venueId/requests
// ---------------------------------------------------------------------------

export async function venueRequestRoutes(
  server: FastifyInstance,
  opts: { db: Database },
): Promise<void> {
  const { db } = opts;

  server.post("/:venueId/requests", { preHandler: [authenticate] }, async (request, reply) => {
    const params = VenueParam.safeParse(request.params);
    if (!params.success) return validationError(reply, params.error.issues);

    // The key may arrive in the body (the slab mints one per press) or in the
    // house Idempotency-Key header. Both are accepted; disagreeing is a 400
    // rather than a silent choice between them.
    const rawBody: unknown = request.body ?? {};
    const header = request.headers["idempotency-key"];
    let body: unknown = rawBody;
    if (header !== undefined) {
      const parsedHeader = IdempotencyKeyHeader.safeParse(header);
      if (!parsedHeader.success) {
        return validationError(reply, [
          { path: ["idempotency-key"], message: "Idempotency-Key must be a uuid" },
        ]);
      }
      if (typeof rawBody === "object" && rawBody !== null) {
        const record = rawBody as Record<string, unknown>;
        const inBody = record["idempotencyKey"];
        if (inBody !== undefined && inBody !== parsedHeader.data) {
          return validationError(reply, [
            { path: ["idempotencyKey"], message: "The body and the Idempotency-Key header disagree" },
          ]);
        }
        body = { ...record, idempotencyKey: parsedHeader.data };
      }
    }

    const parsed = CreateVenueRequestSchema.safeParse(body);
    if (!parsed.success) return validationError(reply, parsed.error.issues);

    const result = await createRequestCore(db, actorOf(request), params.data.venueId, parsed.data);
    if (isDeny(result)) return sendDeny(reply, result);

    // Committed → announced. A replay announces nothing: the same request is
    // already on every board that was listening the first time.
    if (!result.replay) {
      announceRequestMade(request.log, result.request, result.notificationIds, request.user.id);
      pushRequestMade(db, request.log, result.request, request.user.id);
    }

    return reply
      .status(result.replay ? 200 : 201)
      .header("idempotency-replay", String(result.replay))
      .send({ data: VenueRequestSchema.parse(result.request) });
  });

  server.get("/:venueId/requests", { preHandler: [authenticate] }, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const params = VenueParam.safeParse(request.params);
    if (!params.success) return validationError(reply, params.error.issues);
    const query = RequestListQuerySchema.safeParse(request.query ?? {});
    if (!query.success) return validationError(reply, query.error.issues);

    const result = await listRequestsForVenue(db, actorOf(request), params.data.venueId, query.data);
    if (isDeny(result)) return sendDeny(reply, result);
    return { data: z.array(VenueRequestSchema).parse(result) };
  });

  // Goal 19 S4: who on the floor a request can be handed to, for the picker
  // on the slab. Name and role only; the core decides who is admitted.
  server.get("/:venueId/handlers", { preHandler: [authenticate] }, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const params = VenueParam.safeParse(request.params);
    if (!params.success) return validationError(reply, params.error.issues);
    const result = await listRequestHandlers(db, actorOf(request), params.data.venueId);
    if (isDeny(result)) return sendDeny(reply, result);
    return { data: z.array(VenueHandlerSchema).parse(result) };
  });

  // Whose event a booking is, for the form that writes down what its client
  // asked for by phone. Names only; the core decides who may ask.
  server.get("/:venueId/requests/clients", { preHandler: [authenticate] }, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const params = VenueParam.safeParse(request.params);
    if (!params.success) return validationError(reply, params.error.issues);
    const query = BookingQuery.safeParse(request.query ?? {});
    if (!query.success) return validationError(reply, query.error.issues);
    const result = await listBookingClients(db, actorOf(request), params.data.venueId, query.data.bookingId);
    if (isDeny(result)) return sendDeny(reply, result);
    return { data: z.array(EventClientSchema).parse(result) };
  });

  // Goal 19 S7: hand every open request the signed-in person holds to one
  // named relief. The core applies the slab's own handover step to each.
  server.post("/:venueId/requests/handover", { preHandler: [authenticate] }, async (request, reply) => {
    const params = VenueParam.safeParse(request.params);
    if (!params.success) return validationError(reply, params.error.issues);
    const actor = actorOf(request);
    if (!isPlatformAdmin(actor) && !canHandleRequests(actor, params.data.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }
    const body = HandoverShiftSchema.safeParse(request.body);
    if (!body.success) return validationError(reply, body.error.issues);

    const result = await handoverShiftCore(db, actor, params.data.venueId, body.data.toUserId);
    if (isDeny(result)) return sendDeny(reply, result);
    for (const changed of result.handedOver) {
      announceRequestStep(request.log, changed, [], request.user.id);
    }
    return { data: HandoverShiftResultSchema.parse({ handedOver: result.handedOver, refused: result.refused, toName: result.toName }) };
  });

  // The escalation sweep as an endpoint, for an external cron and for a
  // rehearsal on a disposable stack. The API also sweeps on its own, waking
  // when something is due (services/escalation-scheduler.ts, started in
  // ws/diary-live.ts); both are safe to run together because the claim is a
  // conditional UPDATE, not a schedule. This endpoint shares neither the
  // scheduler's per-request floors nor its report cadence (#495's review,
  // LQ5): every call tries every due request, and any it fails on makes the
  // call an error, so a cron calling it often retries a request that keeps
  // failing at every call.
  server.post("/:venueId/requests/escalation-pass", { preHandler: [authenticate] }, async (request, reply) => {
    const params = VenueParam.safeParse(request.params);
    if (!params.success) return validationError(reply, params.error.issues);
    const actor = actorOf(request);
    if (!canManageVenue(actor, params.data.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }
    if (!isPlatformAdmin(actor) && actor.role !== "admin") {
      return reply.status(403).send({
        error: "Only a venue administrator can run the escalation pass.",
        code: "FORBIDDEN",
      });
    }

    // The pass is house-wide (the claim is per request); every escalation it
    // made is announced to its own venue's boards, and this venue's are counted.
    const pass = await runRequestEscalationPass(db, { logger: request.log });
    for (const item of pass.escalated) announceEscalation(db, request.log, item);
    // Every escalation is announced first. A request the pass failed on (at
    // its claim, or at its email) makes the run an error, so the caller (a
    // cron) and Sentry hear of it (T-768).
    if (pass.failed.length > 0) {
      const claims = pass.failed.filter((failure) => failure.step === "claim").length;
      throw new AggregateError(
        pass.failed.map((failure) => failure.error),
        `the escalation pass failed on ${String(pass.failed.length)} request(s): ${String(claims)} at the claim, ${String(pass.failed.length - claims)} at the email`,
      );
    }
    const mine = pass.escalated.filter((item) => item.request.venueId === params.data.venueId);
    return { data: { escalated: mine.length } };
  });
}

// ---------------------------------------------------------------------------
// /requests/:id
// ---------------------------------------------------------------------------

export async function requestRoutes(
  server: FastifyInstance,
  opts: { db: Database },
): Promise<void> {
  const { db } = opts;

  // How many wait for the reader to answer, at their own venue: the first
  // screen's one number. A path of its own, so `/:id` below never sees it.
  server.get("/waiting", { preHandler: [authenticate] }, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const result = await requestsWaiting(db, actorOf(request));
    if (isDeny(result)) return sendDeny(reply, result);
    return { data: RequestsWaitingSchema.parse(result) };
  });

  server.get("/:id", { preHandler: [authenticate] }, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const params = IdParam.safeParse(request.params);
    if (!params.success) return validationError(reply, params.error.issues);
    const result = await readRequest(db, actorOf(request), params.data.id);
    if (isDeny(result)) return sendDeny(reply, result);
    return { data: VenueRequestSchema.parse(result) };
  });

  server.patch("/:id", { preHandler: [authenticate] }, async (request, reply) => {
    const params = IdParam.safeParse(request.params);
    if (!params.success) return validationError(reply, params.error.issues);
    const parsed = RequestTransitionSchema.safeParse(request.body);
    if (!parsed.success) return validationError(reply, parsed.error.issues);

    // A keyed step (a press that may be sent again: the slab's, and the
    // offline queue's replay of it) runs through the conversation command
    // path, so it shares the socket's diary_commands ledger. Keyless steps
    // take the path they always took.
    const header = request.headers["idempotency-key"];
    if (header !== undefined) {
      const key = IdempotencyKeyHeader.safeParse(header);
      if (!key.success) {
        return validationError(reply, [{ path: ["idempotency-key"], message: "Idempotency-Key must be a uuid" }]);
      }
      return runKeyedStep(db, request, reply, stepCommand(params.data.id, key.data, parsed.data));
    }

    const result = await transitionRequestCore(db, actorOf(request), params.data.id, parsed.data);
    if (isDeny(result)) return sendDeny(reply, result);

    announceRequestStep(request.log, result.request, result.notificationIds, request.user.id, result.said);
    pushRequestStep(db, request.log, result.request, request.user, result.said);
    return { data: VenueRequestSchema.parse(result.request) };
  });

  server.get("/:id/history", { preHandler: [authenticate] }, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const params = IdParam.safeParse(request.params);
    if (!params.success) return validationError(reply, params.error.issues);

    // Authorisation first: the history is the request's own story, so it is
    // readable exactly when the request is.
    const readable = await readRequest(db, actorOf(request), params.data.id);
    if (isDeny(readable)) return sendDeny(reply, readable);

    const rows = await db
      .select()
      .from(requestStatusHistory)
      .where(eq(requestStatusHistory.requestId, params.data.id))
      .orderBy(asc(requestStatusHistory.at))
      .limit(100);

    return {
      data: z.array(RequestStatusHistoryEntrySchema).parse(rows.map((row) => ({
        id: row.id,
        requestId: row.requestId,
        fromState: row.fromState ?? null,
        toState: row.toState,
        actorUserId: row.actorUserId,
        actorName: row.actorName,
        actorRole: row.actorRole,
        outcome: row.outcome ?? null,
        note: row.note,
        at: row.at.toISOString(),
      }))),
    };
  });
}
