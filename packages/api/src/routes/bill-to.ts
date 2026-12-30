import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { SaveBillToSchema } from "@omnitwin/types";
import { proposals } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { authenticate } from "../middleware/auth.js";
import { LINK_CLOSED, NOT_ACCEPTED, clientBillTo, officeBillTo, saveClientBillTo, saveOfficeBillTo, type BillToSaved } from "../services/bill-to.js";
import { PROPOSAL_NOT_FOUND, agreementRefusal, type SignatureRefusal } from "../services/recorded-signatures.js";
import type { RequestActor } from "../services/requests.js";
import { resolveProposalShareToken } from "./proposals.js";

// ---------------------------------------------------------------------------
// Whom an accepted proposal's invoices are made out to (T-NNN).
//
//   GET, PUT  /proposals/:id/bill-to           the venue's commercial team
//   GET, PUT  /proposal-share/:token/bill-to   the client, on their link, once the proposal is accepted
//
// The office can always read what is on record; the link answers nothing of it
// for a proposal that is open again. Each refusal has a code of its own, never
// a plain NOT_FOUND: that is how an API from before these routes answers, and
// the pages then leave the section out.
// ---------------------------------------------------------------------------

const IdParam = z.object({ id: z.uuid() });
const ShareTokenParam = z.object({ token: z.string().min(32).max(96).regex(/^[A-Za-z0-9_-]+$/u) });

function invalid(reply: FastifyReply, details: unknown): FastifyReply {
  return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details });
}

const actorOf = ({ user }: FastifyRequest): RequestActor => ({ id: user.id, name: user.name, role: user.role, venueId: user.venueId, platformRole: user.platformRole });

function answer<View>(reply: FastifyReply, outcome: BillToSaved<View> | SignatureRefusal): FastifyReply {
  if (outcome.kind === "saved") return reply.send({ data: outcome.view });
  return reply.status(outcome.kind === "changed" ? 409 : outcome.status).send(outcome.body);
}

export async function proposalBillToRoutes(server: FastifyInstance, opts: { db: Database }): Promise<void> {
  const { db } = opts;

  server.get("/:id/bill-to", { preHandler: [authenticate] }, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const params = IdParam.safeParse(request.params);
    if (!params.success) return invalid(reply, params.error.issues);
    const [proposal] = await db.select().from(proposals).where(and(eq(proposals.id, params.data.id), isNull(proposals.deletedAt))).limit(1);
    const refused = proposal === undefined ? PROPOSAL_NOT_FOUND : agreementRefusal(actorOf(request), proposal);
    if (proposal === undefined || refused !== null) return answer(reply, refused ?? PROPOSAL_NOT_FOUND);
    return { data: await officeBillTo(db, proposal, actorOf(request)) };
  });

  server.put("/:id/bill-to", { preHandler: [authenticate] }, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const params = IdParam.safeParse(request.params);
    if (!params.success) return invalid(reply, params.error.issues);
    const sent = SaveBillToSchema.safeParse(request.body ?? {});
    if (!sent.success) return invalid(reply, sent.error.issues);
    return answer(reply, await saveOfficeBillTo(db, { actor: actorOf(request), proposalId: params.data.id, sent: sent.data }));
  });
}

export async function proposalShareBillToRoutes(server: FastifyInstance, opts: { db: Database }): Promise<void> {
  const { db } = opts;

  server.get("/:token/bill-to", async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const params = ShareTokenParam.safeParse(request.params);
    if (!params.success) return invalid(reply, params.error.issues);
    const link = await resolveProposalShareToken(db, params.data.token);
    if (link?.presented !== "accepted") return answer(reply, link === null ? LINK_CLOSED : NOT_ACCEPTED);
    return { data: await clientBillTo(db, link.proposal) };
  });

  // As many as an accept may be: every save is a write by somebody with no account.
  server.put("/:token/bill-to", { config: { rateLimit: { max: 30, timeWindow: "1 hour" } } }, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const params = ShareTokenParam.safeParse(request.params);
    if (!params.success) return invalid(reply, params.error.issues);
    const link = await resolveProposalShareToken(db, params.data.token);
    if (link === null) return answer(reply, LINK_CLOSED);
    const sent = SaveBillToSchema.safeParse(request.body ?? {});
    if (!sent.success) return invalid(reply, sent.error.issues);
    return answer(reply, await saveClientBillTo(db, { shareTokenId: link.shareToken.id, proposalId: link.proposal.id, sent: sent.data }));
  });
}
