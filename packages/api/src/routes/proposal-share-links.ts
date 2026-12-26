import type { FastifyInstance } from "fastify";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "../db/client.js";
import { proposals } from "../db/schema.js";
import { authenticate, type JwtUser } from "../middleware/auth.js";
import { proposalShareLinks, withdrawProposalShareLink } from "../services/proposal-share-links.js";
import { canManageCommercial } from "../utils/query.js";

// ---------------------------------------------------------------------------
// The links a proposal was sent by, for the venue's commercial team (T-1102):
//
//   GET  /proposals/:id/share-links                   each one, the newest first
//   POST /proposals/:id/share-links/:linkId/withdraw  withdraws that one alone
//
// POST /proposals/:id/share-token (routes/proposals.ts) makes them, and both
// have its gate. What withdrawing one does, and leaves as it is, is said in
// services/proposal-share-links.ts.
// ---------------------------------------------------------------------------

const ProposalParams = z.object({ id: z.uuid() });
const LinkParams = ProposalParams.extend({ linkId: z.uuid() });

const INVALID_ID = { error: "Invalid ID", code: "VALIDATION_ERROR" } as const;
const PROPOSAL_NOT_FOUND = { error: "Proposal not found", code: "NOT_FOUND" } as const;
const LINK_NOT_FOUND = { error: "Link not found", code: "NOT_FOUND" } as const;
const FORBIDDEN = { error: "Insufficient permissions", code: "FORBIDDEN" } as const;

export async function proposalShareLinkRoutes(server: FastifyInstance, opts: { db: Database }): Promise<void> {
  const { db } = opts;

  /** Why this person may not see or withdraw the proposal's links; null when they may. */
  async function refusal(user: JwtUser, proposalId: string) {
    const [proposal] = await db.select({ venueId: proposals.venueId }).from(proposals)
      .where(and(eq(proposals.id, proposalId), isNull(proposals.deletedAt)))
      .limit(1);
    if (proposal === undefined) return { status: 404, body: PROPOSAL_NOT_FOUND } as const;
    return canManageCommercial(user, proposal.venueId) ? null : { status: 403, body: FORBIDDEN } as const;
  }

  server.get("/:id/share-links", { preHandler: [authenticate] }, async (request, reply) => {
    const params = ProposalParams.safeParse(request.params);
    if (!params.success) return reply.status(400).send(INVALID_ID);
    const refused = await refusal(request.user, params.data.id);
    if (refused !== null) return reply.status(refused.status).send(refused.body);
    return { data: { links: await proposalShareLinks(db, params.data.id) } };
  });

  server.post("/:id/share-links/:linkId/withdraw", { preHandler: [authenticate] }, async (request, reply) => {
    const params = LinkParams.safeParse(request.params);
    if (!params.success) return reply.status(400).send(INVALID_ID);
    const refused = await refusal(request.user, params.data.id);
    if (refused !== null) return reply.status(refused.status).send(refused.body);
    const outcome = await withdrawProposalShareLink(db, {
      proposalId: params.data.id, linkId: params.data.linkId, actorUserId: request.user.id,
    });
    if (outcome === "no proposal") return reply.status(404).send(PROPOSAL_NOT_FOUND);
    if (outcome === "no link") return reply.status(404).send(LINK_NOT_FOUND);
    return { data: outcome };
  });
}
