import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import {
  ClientPaymentsSchema,
  PaymentWrittenSchema,
  ProposalPaymentsSchema,
  RecordPaymentSchema,
  ReversePaymentSchema,
  SayWhichPaymentSchema,
} from "@omnitwin/types";
import { proposals } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { besideTheRequest } from "../db/connection-wait.js";
import { authenticate } from "../middleware/auth.js";
import {
  clientPayments,
  closeCardPages,
  paymentsWith,
  recordPayment,
  reversePayment,
  sayWhichPayment,
  teamPayments,
  type PaymentMade,
  type PaymentRefusal,
} from "../services/payments/hand-payments.js";
import type { DepositPayments } from "../services/payments/deposit-gateway.js";
import { tellReadyBookings } from "../services/ready-notice.js";
import type { RequestActor } from "../services/requests.js";
import { canManageCommercial } from "../utils/query.js";
import { lockConflictOf, RETRY_ANSWER } from "../utils/sql-state.js";
import { resolveProposalShareToken } from "./proposals.js";

// ---------------------------------------------------------------------------
// Payments the venue took itself, on a proposal its client accepted (T-943):
// by bank transfer, by card over the phone or at the desk, in cash, by cheque.
//
// Staff (the venue's commercial roles, as every other proposal route):
//   GET  /proposals/:id/payments                        what is on record, what it comes to, and the payments agreed beside it
//   POST /proposals/:id/payments                        write one down: money received, or given back
//   POST /proposals/:id/payments/:paymentId/reversal    take a record back, saying why
//   POST /proposals/:id/payments/:paymentId/which       say of money given back which payment it was
//
// Each write needs an Idempotency-Key, a uuid for each press: the same press
// sent again after a lost answer writes nothing more and is answered as the
// first was. A likely slip is asked about once (409 PAYMENT_CHECK), and
// recorded when the same press names what it was asked.
//
// The client, through their share link:
//   GET  /proposal-share/:token/payments                what they agreed to pay, and what the venue has on record from them
//
// Who may, what is refused and what a record changes: services/payments/hand-payments.ts.
// ---------------------------------------------------------------------------

const IdParam = z.object({ id: z.uuid() });
const PaymentParam = z.object({ id: z.uuid(), paymentId: z.uuid() });
const ShareTokenParam = z.object({ token: z.string().min(32).max(96).regex(/^[A-Za-z0-9_-]+$/u) });
const PressKey = z.uuid().transform((key) => key.toLowerCase());

function validationError(reply: FastifyReply, details: unknown): FastifyReply {
  return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details });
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

/** The press's key, or null when it has none or not a uuid: money is never written down without one. */
function pressKeyOf(request: FastifyRequest): string | null {
  const parsed = PressKey.safeParse(request.headers["idempotency-key"]);
  return parsed.success ? parsed.data : null;
}

const KEY_NEEDED = [{ path: ["idempotency-key"], message: "Send an Idempotency-Key: a uuid for this press" }];

export async function proposalPaymentRoutes(
  server: FastifyInstance,
  opts: { db: Database; payments: DepositPayments },
): Promise<void> {
  const { db, payments } = opts;

  /** What a press came to, with the client's open card page closed where money is now on record against its deposit. */
  async function answer(
    request: FastifyRequest,
    reply: FastifyReply,
    write: () => Promise<PaymentRefusal | PaymentMade>,
  ): Promise<FastifyReply> {
    let outcome: PaymentRefusal | PaymentMade;
    try {
      outcome = await write();
    } catch (error) {
      // A deadlock or a serialisation failure rolled the whole record back.
      const pgCode = lockConflictOf(error);
      if (pgCode === null) throw error;
      request.log.warn({ event: "payments.write.retry", pgCode }, "a payment record met a lock conflict");
      return reply.status(409).send(RETRY_ANSWER);
    }
    if (outcome.kind === "refused") return reply.status(outcome.status).send(outcome.body);
    const cardPage = await closeCardPages(payments, outcome.openCardPages, (sessionId, err) => {
      request.log.warn({ event: "deposit.close_failed", sessionId, err }, "a card page could not be closed once its deposit was recorded by hand");
    });
    const { proposalId, replay } = outcome;
    // The money may be the last thing a booking waited for (the venue's rule, T-1116).
    if (!replay) await besideTheRequest(() => tellReadyBookings(db, proposalId, request.log));
    reply.header("idempotency-replay", String(outcome.replay));
    return reply.status(outcome.replay ? 200 : 201).send({
      data: PaymentWrittenSchema.parse({ ...await paymentsWith(db, outcome.proposalId, outcome.paymentId), cardPage }),
    });
  }

  server.get("/:id/payments", { preHandler: [authenticate] }, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const params = IdParam.safeParse(request.params);
    if (!params.success) return validationError(reply, params.error.issues);
    const [proposal] = await db.select().from(proposals)
      .where(and(eq(proposals.id, params.data.id), isNull(proposals.deletedAt)))
      .limit(1);
    if (proposal === undefined) return reply.status(404).send({ error: "Proposal not found", code: "NOT_FOUND" });
    if (!canManageCommercial(request.user, proposal.venueId)) return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    return { data: ProposalPaymentsSchema.parse(await teamPayments(db, proposal)) };
  });

  server.post("/:id/payments", { preHandler: [authenticate] }, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const params = IdParam.safeParse(request.params);
    if (!params.success) return validationError(reply, params.error.issues);
    const key = pressKeyOf(request);
    if (key === null) return validationError(reply, KEY_NEEDED);
    const body = RecordPaymentSchema.safeParse(request.body ?? {});
    if (!body.success) return validationError(reply, body.error.issues);
    return answer(request, reply, () => recordPayment(db, { actor: actorOf(request), proposalId: params.data.id, key, sent: body.data }));
  });

  server.post("/:id/payments/:paymentId/reversal", { preHandler: [authenticate] }, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const params = PaymentParam.safeParse(request.params);
    if (!params.success) return validationError(reply, params.error.issues);
    const key = pressKeyOf(request);
    if (key === null) return validationError(reply, KEY_NEEDED);
    const body = ReversePaymentSchema.safeParse(request.body ?? {});
    if (!body.success) return validationError(reply, body.error.issues);
    return answer(request, reply, () => reversePayment(db, {
      actor: actorOf(request), proposalId: params.data.id, paymentId: params.data.paymentId, key, sent: body.data,
    }));
  });

  server.post("/:id/payments/:paymentId/which", { preHandler: [authenticate] }, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const params = PaymentParam.safeParse(request.params);
    if (!params.success) return validationError(reply, params.error.issues);
    const key = pressKeyOf(request);
    if (key === null) return validationError(reply, KEY_NEEDED);
    const body = SayWhichPaymentSchema.safeParse(request.body ?? {});
    if (!body.success) return validationError(reply, body.error.issues);
    return answer(request, reply, () => sayWhichPayment(db, {
      actor: actorOf(request), proposalId: params.data.id, paymentId: params.data.paymentId, key, sent: body.data,
    }));
  });
}

export async function proposalSharePaymentRoutes(server: FastifyInstance, opts: { db: Database }): Promise<void> {
  const { db } = opts;

  server.get("/:token/payments", async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const params = ShareTokenParam.safeParse(request.params);
    if (!params.success) return reply.status(400).send({ error: "Invalid share token", code: "VALIDATION_ERROR" });
    const resolved = await resolveProposalShareToken(db, params.data.token);
    if (resolved?.presented !== "accepted") return reply.status(404).send({ error: "Not found", code: "NOT_FOUND" });
    return { data: ClientPaymentsSchema.parse(await clientPayments(db, resolved.proposal)) };
  });
}
