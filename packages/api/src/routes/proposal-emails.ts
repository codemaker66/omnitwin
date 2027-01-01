import { and, eq, isNull } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { ProposalEmailsSchema, SendProposalEmailSchema, SentProposalEmailSchema } from "@omnitwin/types";
import type { Database } from "../db/client.js";
import { proposals } from "../db/schema.js";
import { authenticate, type JwtUser } from "../middleware/auth.js";
import { PROPOSAL_GONE, readProposalEmails, sendProposalEmail } from "../services/proposal-emails.js";
import type { ProposalRecord } from "../services/proposal-send.js";
import { canManageCommercial } from "../utils/query.js";
import { tellProposalSent } from "./proposals.js";

// ---------------------------------------------------------------------------
// A proposal sent to its client by email.
//
// GET  /proposals/:id/emails — whether it can be sent from here (and if not,
// why, in words), the letter as it would be written, the times it was sent and
// what is known of each one's email, and what the next press gives back as
// `seen`.
//
// POST /proposals/:id/emails — one letter, sent once (services/proposal-emails.ts).
// 201 with the sending; 200 when this press had made it before. 409 when
// something its page showed no longer holds: which, and what holds now. Nothing
// is written or sent by any refusal.
//
// Both are for whoever may send a proposal by link (canManageCommercial), with
// that route's answers for everybody else. No answer holds the letter's link.
// ---------------------------------------------------------------------------

const IdParam = z.object({ id: z.uuid() });

type Found =
  | { readonly proposal: ProposalRecord }
  | { readonly refused: 404 | 403; readonly body: { readonly error: string; readonly code: string } };

export async function proposalEmailsRoutes(server: FastifyInstance, opts: { readonly db: Database }): Promise<void> {
  const { db } = opts;

  async function proposalFor(user: JwtUser, id: string): Promise<Found> {
    const [proposal] = await db.select().from(proposals).where(and(eq(proposals.id, id), isNull(proposals.deletedAt))).limit(1);
    if (proposal === undefined) return { refused: 404, body: PROPOSAL_GONE };
    if (!canManageCommercial(user, proposal.venueId)) return { refused: 403, body: { error: "Insufficient permissions", code: "FORBIDDEN" } };
    return { proposal };
  }

  server.get("/:id/emails", { preHandler: [authenticate] }, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const params = IdParam.safeParse(request.params);
    if (!params.success) return reply.status(400).send({ error: "Invalid ID", code: "VALIDATION_ERROR" });
    const found = await proposalFor(request.user, params.data.id);
    if ("refused" in found) return reply.status(found.refused).send(found.body);
    return { data: ProposalEmailsSchema.parse(await readProposalEmails(db, found.proposal)) };
  });

  server.post("/:id/emails", { preHandler: [authenticate] }, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const params = IdParam.safeParse(request.params);
    if (!params.success) return reply.status(400).send({ error: "Invalid ID", code: "VALIDATION_ERROR" });
    const press = SendProposalEmailSchema.safeParse(request.body);
    if (!press.success) {
      return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: press.error.issues });
    }
    const found = await proposalFor(request.user, params.data.id);
    if ("refused" in found) return reply.status(found.refused).send(found.body);
    const outcome = await sendProposalEmail(db, request.log, {
      proposalId: found.proposal.id, status: found.proposal.status, senderId: request.user.id, press: press.data,
    }, tellProposalSent);
    if (!outcome.ok) return reply.status(outcome.status).send(outcome.body);
    reply.header("idempotency-replay", String(outcome.sent.replay));
    return reply.status(outcome.sent.replay ? 200 : 201).send({ data: SentProposalEmailSchema.parse(outcome.sent) });
  });
}
