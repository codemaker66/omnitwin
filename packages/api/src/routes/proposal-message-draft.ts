import type { FastifyInstance } from "fastify";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { AI_BUDGET_REACHED, AI_DRAFTS_UNAVAILABLE, isProposalEditable, type ProposalStatus } from "@omnitwin/types";
import { connectionWaitRefusalIn } from "../db/connection-wait.js";
import type { Database } from "../db/client.js";
import { proposals } from "../db/schema.js";
import type { Env } from "../env.js";
import { authenticate, isPlatformAdmin } from "../middleware/auth.js";
import { AI_ANSWER_TIMEOUT_MS, allowSilence } from "../middleware/long-request.js";
import { AIAccessPolicy } from "../services/ai-access.js";
import {
  AIAssistantDisabledError,
  AIDraftsUnavailableError,
  createAIGenerationAdapterFromEnv,
  generateAIDraft,
  type AIGenerationAdapter,
} from "../services/ai-assistant.js";
import { AIBudgetReachedError, venueAllowanceMeter, type AIUsageMeter } from "../services/ai-usage.js";
import { messageDraftContext } from "../services/proposal-message-draft.js";
import { canManageCommercial } from "../utils/query.js";

// ---------------------------------------------------------------------------
// POST /proposals/:id/message-draft — an AI draft of a proposal's message to
// its client (roadmap X1, "Use in proposal"). Only the venue's commercial team
// may ask, only while the proposal can take a new version, and only where a
// provider is configured. What the AI is told is built on the server from the
// proposal's own venue (services/proposal-message-draft.ts); the browser sends
// nothing but the proposal's id. With nothing to draw on (no event details,
// enquiry or words from the client) it is refused rather than invented. The
// answer says what the AI drew on. The draft is review-gated and never sent:
// the composer shows it, and the booker chooses to use it.
//
// The call is the proposal's venue's (T-656): it is held to that venue's
// monthly AI allowance (429 AI_BUDGET_REACHED once it is used, and nothing is
// sent) and recorded in the AI usage ledger with what it cost.
//
// Only a venue the environment switches on for proposal drafts may ask (C1,
// services/ai-access.ts); any other is told AI is off before its proposal is
// read. When the provider takes no calls for want of credit, the answer is
// 503 AI_DRAFTS_UNAVAILABLE and the booker writes the message by hand.
// ---------------------------------------------------------------------------

const IdParam = z.object({ id: z.uuid() });

export async function proposalMessageDraftRoutes(
  server: FastifyInstance,
  opts: {
    readonly db: Database;
    readonly env: Env;
    readonly adapter?: AIGenerationAdapter;
    /** Holds each call to its venue's allowance and records it; the venue allowance meter unless given. */
    readonly aiUsage?: AIUsageMeter;
    /** Which venues and drafts are switched on; the environment's unless a test names one. */
    readonly access?: AIAccessPolicy;
  },
): Promise<void> {
  const { db } = opts;
  const adapter = opts.adapter
    ?? createAIGenerationAdapterFromEnv(opts.env, opts.aiUsage ?? venueAllowanceMeter(db, opts.env, server.log));
  const access = opts.access ?? AIAccessPolicy.fromEnv(opts.env);

  server.post("/:id/message-draft", { preHandler: [authenticate] }, async (request, reply) => {
    const params = IdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid ID", code: "VALIDATION_ERROR" });
    }
    const [proposal] = await db.select().from(proposals)
      .where(and(eq(proposals.id, params.data.id), isNull(proposals.deletedAt)))
      .limit(1);
    if (proposal === undefined) {
      return reply.status(404).send({ error: "Proposal not found", code: "NOT_FOUND" });
    }
    if (!canManageCommercial(request.user, proposal.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }
    if (!isPlatformAdmin(request.user) && !isProposalEditable(proposal.status as ProposalStatus)) {
      return reply.status(422).send({ error: "Proposal content is frozen in its current status", code: "NOT_EDITABLE" });
    }
    const status = access.statusFor(adapter.status, proposal.venueId, "proposal_draft");
    if (!status.configured) {
      return reply.status(503).send({
        error: status.disabledReason ?? "AI assistant is not configured",
        code: "AI_ASSISTANT_DISABLED",
      });
    }
    const { context, drewOn } = await messageDraftContext(db, proposal);
    if (!drewOn.event && !drewOn.enquiry && !drewOn.clientWords) {
      return reply.status(422).send({
        error: "This proposal has no event details, enquiry or words from the client to draft from yet",
        code: "NOTHING_TO_DRAFT_FROM",
      });
    }
    allowSilence(request, AI_ANSWER_TIMEOUT_MS);
    try {
      const draft = await generateAIDraft(
        adapter,
        { useCase: "proposal_draft", context },
        { venueId: proposal.venueId, userId: request.user.id },
      );
      return { data: { draft, drewOn } };
    } catch (err) {
      if (err instanceof AIAssistantDisabledError) {
        return reply.status(503).send({ error: err.message, code: "AI_ASSISTANT_DISABLED" });
      }
      if (err instanceof AIDraftsUnavailableError) {
        return reply.status(503).send({ error: err.message, code: AI_DRAFTS_UNAVAILABLE });
      }
      if (err instanceof AIBudgetReachedError) {
        return reply.status(429).send({ error: err.message, code: AI_BUDGET_REACHED });
      }
      if (connectionWaitRefusalIn(err) !== null) throw err;
      request.log.error({ err }, "Proposal message draft failed");
      return reply.status(502).send({ error: "AI draft generation failed", code: "AI_DRAFT_GENERATION_FAILED" });
    }
  });
}
