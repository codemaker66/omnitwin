import { and, eq, isNull } from "drizzle-orm";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { SendNewSupplierPassSchema, SendSupplierPassSchema, SentSupplierPassSchema, SupplierPassesToSendSchema } from "@omnitwin/types";
import type { Database } from "../db/client.js";
import { events, supplierCoordinationPacks } from "../db/schema.js";
import { authenticate } from "../middleware/auth.js";
import { PASS_GONE, sendNewSupplierPass, sendSupplierPass, type EmailPassOutcome } from "../services/supplier-pass-emails.js";
import { readSupplierPassesToSend } from "../services/supplier-passes-to-send.js";
import { canAdministerVenue } from "../utils/query.js";

// ---------------------------------------------------------------------------
// "Send pass": a supplier's page, sent to them by email in one press.
//
// POST /supplier-coordination/events/:eventId/pass-emails — makes a pass and
// sends it (services/supplier-pass-emails.ts).
// POST /supplier-coordination/packs/:id/emails — sends one that was made before.
// GET /supplier-coordination/passes-to-send — how many events ahead have a
// supplier who has no page yet, and the soonest: the first screen's line.
//
// 201 with the pass and what became of its email; 200 when this press had made
// it before. 409 when something its page showed no longer holds: which, and
// what holds now. Nothing is made or sent by any refusal.
//
// All are for whoever may make a pass (canAdministerVenue). What was sent is
// read with the event's passes. No answer holds the letter's link.
// ---------------------------------------------------------------------------

const EventParam = z.object({ eventId: z.uuid() });
const PassParam = z.object({ id: z.uuid() });
const FORBIDDEN = { error: "Insufficient permissions", code: "FORBIDDEN" } as const;

function answer(reply: FastifyReply, outcome: EmailPassOutcome): FastifyReply {
  if (!outcome.ok) return reply.status(outcome.status).send(outcome.body);
  reply.header("idempotency-replay", String(outcome.sent.replay));
  return reply.status(outcome.sent.replay ? 200 : 201).send({ data: SentSupplierPassSchema.parse(outcome.sent) });
}

function invalid(reply: FastifyReply, error: z.ZodError): FastifyReply {
  return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: error.issues });
}

export async function supplierPassEmailsRoutes(server: FastifyInstance, opts: { readonly db: Database }): Promise<void> {
  const { db } = opts;

  server.get("/passes-to-send", { preHandler: [authenticate] }, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store").header("Vary", "Authorization");
    const { venueId } = request.user;
    if (venueId === null || !canAdministerVenue(request.user, venueId)) return reply.status(403).send(FORBIDDEN);
    return { data: SupplierPassesToSendSchema.parse(await readSupplierPassesToSend(db, venueId, Date.now())) };
  });

  server.post("/events/:eventId/pass-emails", { preHandler: [authenticate] }, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const params = EventParam.safeParse(request.params);
    if (!params.success) return invalid(reply, params.error);
    const press = SendNewSupplierPassSchema.safeParse(request.body);
    if (!press.success) return invalid(reply, press.error);
    const [event] = await db.select({ id: events.id, venueId: events.venueId }).from(events)
      .where(and(eq(events.id, params.data.eventId), isNull(events.deletedAt))).limit(1);
    if (event === undefined) return reply.status(404).send({ error: "Event not found", code: "NOT_FOUND" });
    if (!canAdministerVenue(request.user, event.venueId)) return reply.status(403).send(FORBIDDEN);
    return answer(reply, await sendNewSupplierPass(db, request.log, {
      event, senderId: request.user.id, mayIssue: (venueId) => canAdministerVenue(request.user, venueId), press: press.data,
    }));
  });

  server.post("/packs/:id/emails", { preHandler: [authenticate] }, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const params = PassParam.safeParse(request.params);
    if (!params.success) return invalid(reply, params.error);
    const press = SendSupplierPassSchema.safeParse(request.body);
    if (!press.success) return invalid(reply, press.error);
    const [pack] = await db.select({ venueId: supplierCoordinationPacks.venueId }).from(supplierCoordinationPacks)
      .where(eq(supplierCoordinationPacks.id, params.data.id)).limit(1);
    if (pack === undefined) return reply.status(404).send(PASS_GONE);
    if (!canAdministerVenue(request.user, pack.venueId)) return reply.status(403).send(FORBIDDEN);
    return answer(reply, await sendSupplierPass(db, request.log, { packId: params.data.id, senderId: request.user.id, press: press.data }));
  });
}
