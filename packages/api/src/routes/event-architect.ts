import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import {
  AI_BUDGET_REACHED,
  AI_DRAFTS_UNAVAILABLE,
  CreateEventArchitectRunInputSchema,
  CreateEventArchitectOpsReviewInputSchema,
  CreateEventBriefDraftInputSchema,
  EventArchitectCandidateSelectionSchema,
  EventArchitectOpsReviewGateSchema,
  PersistedEventArchitectRunSchema,
  SelectEventArchitectCandidateInputSchema,
  eventArchitectOpsReviewerAuthorityFor,
  type EventArchitectOpsReviewerAuthority,
} from "@omnitwin/types";
import { GuestFlowRoomTooLargeError } from "@omnitwin/types/guest-flow-replay";
import { connectionWaitRefusalIn } from "../db/connection-wait.js";
import type { Database } from "../db/client.js";
import type { Env } from "../env.js";
import { authenticate, isPlatformAdmin } from "../middleware/auth.js";
import { AI_ANSWER_TIMEOUT_MS, allowSilence } from "../middleware/long-request.js";
import { AIAccessPolicy } from "../services/ai-access.js";
import {
  AIAssistantDisabledError,
  AIDraftsUnavailableError,
  DisabledAIGenerationAdapter,
  createAIStructuredGenerationAdapterFromEnv,
  type AIStructuredGenerationAdapter,
} from "../services/ai-assistant.js";
import { AIBudgetReachedError, venueAllowanceMeter, type AIUsageMeter } from "../services/ai-usage.js";
import { loadEventBriefRoom, readEventBrief } from "../services/event-brief-draft.js";
import { canAccessInternalEvent } from "../utils/query.js";
import { PLACEMENT_OUT_OF_BOUNDS_CODE } from "../lib/placement-validation.js";
import { captureBackgroundError } from "../observability/sentry.js";
import {
  EventArchitectCandidateNotFoundError,
  EventArchitectCatalogueNotReadyError,
  EventArchitectIdempotencyConflictError,
  EventArchitectOpsReviewCandidateNotSelectedError,
  EventArchitectOpsReviewDigestConflictError,
  EventArchitectOpsReviewEvidenceIntegrityError,
  EventArchitectOpsReviewEvidenceLaterError,
  EventArchitectOpsReviewIdempotencyConflictError,
  EventArchitectOpsReviewValidityError,
  EventArchitectPlacementOutOfBoundsError,
  EventArchitectRequestDigestConflictError,
  EventArchitectSelectionConflictError,
  EventArchitectSourceNotFoundError,
  createEventArchitectRun,
  createEventArchitectOpsReview,
  getEventArchitectOpsReviewGate,
  getEventArchitectRun,
  loadEventArchitectCandidateScope,
  loadEventArchitectRunScope,
  selectEventArchitectCandidate,
} from "../services/event-architect.js";

const RunParamsSchema = z.object({ runId: z.uuid() }).strict();
const CandidateParamsSchema = z.object({ candidateId: z.uuid() }).strict();

function validationError(reply: FastifyReply, details: unknown): FastifyReply {
  return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details });
}

const BriefStatusQuery = z.object({ venueId: z.uuid().optional() });

function roleCanArchitect(request: FastifyRequest, venueId: string): "ok" | "wrong_venue" | "wrong_role" {
  if (isPlatformAdmin(request.user)) return "ok";
  if (request.user.venueId !== venueId) return "wrong_venue";
  // UserRoleSchema defines planner as the default customer role and client
  // as its legacy alias. Neither grants internal venue planning authority.
  return canAccessInternalEvent(request.user, venueId)
    ? "ok"
    : "wrong_role";
}

function requireArchitectAccess(
  request: FastifyRequest,
  reply: FastifyReply,
  venueId: string,
): boolean {
  const access = roleCanArchitect(request, venueId);
  if (access === "ok") return true;
  if (access === "wrong_venue") {
    void reply.status(404).send({ error: "Event Architect resource not found", code: "NOT_FOUND" });
  } else {
    void reply.status(403).send({ error: "Event Architect requires venue planning authority", code: "FORBIDDEN" });
  }
  return false;
}

function requireOpsReviewAuthority(
  request: FastifyRequest,
  reply: FastifyReply,
  venueId: string,
): EventArchitectOpsReviewerAuthority | null {
  if (isPlatformAdmin(request.user)) return "platform_admin";
  if (request.user.venueId !== venueId) {
    void reply.status(404).send({ error: "Event Architect resource not found", code: "NOT_FOUND" });
    return null;
  }
  // The venue's staff, hallkeepers, managers and administrators, each stored
  // under its own authority; the web offers the form from the same list.
  const authority = eventArchitectOpsReviewerAuthorityFor(request.user.role);
  if (authority !== null) return authority;
  void reply.status(403).send({
    error: "Event Architect Ops review requires venue operations authority",
    code: "FORBIDDEN",
  });
  return null;
}

function architectError(reply: FastifyReply, error: unknown): FastifyReply | null {
  if (
    error instanceof EventArchitectSourceNotFoundError ||
    error instanceof EventArchitectCandidateNotFoundError
  ) {
    return reply.status(404).send({ error: "Event Architect resource not found", code: "NOT_FOUND" });
  }
  if (error instanceof EventArchitectCatalogueNotReadyError) {
    return reply.status(409).send({
      error: "The canonical furniture catalogue is not ready for this generated plan",
      code: "ASSET_CATALOGUE_NOT_READY",
      details: { missingAssetIds: error.missingAssetIds },
    });
  }
  if (error instanceof GuestFlowRoomTooLargeError) {
    return reply.status(422).send({ error: `${error.message} Nothing was saved.`, code: "ROOM_TOO_LARGE_FOR_GUEST_FLOW" });
  }
  if (error instanceof EventArchitectPlacementOutOfBoundsError) {
    // Only a planner bug can cause this, so it is loud: logged at error level
    // and reported to Sentry as a 500 would be, though it answers 422 (the
    // error normaliser captures 5xx only). Ids and the room's slug name it;
    // nothing about the person who asked. Answered with the layout routes'
    // code so a client reads it as it reads theirs.
    const where = { runId: error.runId, candidateId: error.candidateId, spaceId: error.spaceId, spaceSlug: error.spaceSlug };
    reply.log.error({ ...where, invalid: error.invalid }, "Event Architect planned a piece off its room's floor");
    captureBackgroundError(error, {
      "route.method": reply.request.method,
      "route.url": reply.request.routeOptions.url ?? reply.request.url,
      "event_architect.run": where.runId,
      "event_architect.candidate": where.candidateId,
      "event_architect.space": where.spaceId,
      "event_architect.room": where.spaceSlug,
    });
    return reply.status(422).send({
      error: "Event Architect planned a piece outside the room's floor plan, so nothing was saved.",
      code: PLACEMENT_OUT_OF_BOUNDS_CODE,
      details: { candidateId: error.candidateId, invalid: error.invalid },
    });
  }
  if (error instanceof EventArchitectSelectionConflictError) {
    return reply.status(409).send({
      error: "A different candidate has already been selected for this run",
      code: "CANDIDATE_SELECTION_CONFLICT",
    });
  }
  if (error instanceof EventArchitectRequestDigestConflictError) {
    return reply.status(409).send({
      error: "The Event Architect run changed before candidate selection",
      code: "REQUEST_DIGEST_CONFLICT",
    });
  }
  if (error instanceof EventArchitectIdempotencyConflictError) {
    return reply.status(409).send({
      error: "That idempotency key already belongs to a different Event Architect brief",
      code: "IDEMPOTENCY_KEY_REUSED",
    });
  }
  if (error instanceof EventArchitectOpsReviewCandidateNotSelectedError) {
    return reply.status(409).send({
      error: "Select this candidate before recording its Ops review",
      code: "CANDIDATE_NOT_SELECTED",
    });
  }
  if (error instanceof EventArchitectOpsReviewDigestConflictError) {
    return reply.status(409).send({
      error: "The candidate evidence changed before this review was recorded",
      code: "REVIEW_EVIDENCE_DIGEST_CONFLICT",
    });
  }
  if (error instanceof EventArchitectOpsReviewIdempotencyConflictError) {
    return reply.status(409).send({
      error: "That idempotency key already belongs to a different Ops review",
      code: "IDEMPOTENCY_KEY_REUSED",
    });
  }
  if (error instanceof EventArchitectOpsReviewValidityError) {
    return reply.status(400).send({
      error: "Ops review validity must be between one hour and 90 days",
      code: "INVALID_REVIEW_VALIDITY",
    });
  }
  if (error instanceof EventArchitectOpsReviewEvidenceLaterError) {
    return reply.status(400).send({
      error: `Observed at of the ${error.kind.replaceAll("_", " ")} is later than now. Check that time and this device's clock`,
      code: "EVIDENCE_OBSERVED_LATER",
      details: { kind: error.kind },
    });
  }
  if (error instanceof EventArchitectOpsReviewEvidenceIntegrityError) {
    return reply.status(409).send({
      error: "The persisted Event Architect evidence could not be verified",
      code: "SOURCE_EVIDENCE_INVALID",
    });
  }
  return null;
}

/**
 * Runs a command, or sends its refusal and gives null. Never the reply itself:
 * a reply is thenable, so an async function that returns one gives its caller
 * undefined once it is sent, and the handler went on and threw.
 */
async function runArchitectCommand<T>(
  reply: FastifyReply,
  command: () => Promise<T>,
): Promise<T | null> {
  try {
    return await command();
  } catch (error) {
    if (architectError(reply, error) === null) throw error;
    return null;
  }
}

export async function eventArchitectRoutes(
  server: FastifyInstance,
  opts: {
    db: Database;
    /** Configures the provider that reads event briefs; absent, it is off. */
    env?: Env;
    /** A provider a test supplies in place of the environment's. */
    briefReader?: AIStructuredGenerationAdapter;
    /** Holds each brief read to its venue's AI allowance and records it (T-656); the venue allowance meter unless given. */
    aiUsage?: AIUsageMeter;
    /** Which venues and drafts are switched on (C1); the environment's unless a test names one. */
    access?: AIAccessPolicy;
  },
): Promise<void> {
  const { db } = opts;
  const briefReader = opts.briefReader
    ?? (opts.env === undefined
      ? new DisabledAIGenerationAdapter()
      : createAIStructuredGenerationAdapterFromEnv(opts.env, opts.aiUsage ?? venueAllowanceMeter(db, opts.env, server.log)));
  const access = opts.access ?? (opts.env === undefined ? AIAccessPolicy.unrestricted() : AIAccessPolicy.fromEnv(opts.env));

  // -------------------------------------------------------------------------
  // Typed event briefs (T-650). A planner's description is read by the AI
  // into a draft of the brief, with what it assumed and what the engine
  // cannot represent. The same authority as creating a run may ask; the
  // server's own "AI is off" status hides the feature; contact details are
  // scrubbed before the description is sent; the answer is an unchecked
  // draft, and nothing runs or is stored until a person generates options.
  // -------------------------------------------------------------------------

  // The status is for the venue named in ?venueId= where the person may plan
  // there, else for the venue they work at: a venue the environment has not
  // switched on for brief reading is told AI is off (C1).
  server.get("/brief-drafts/status", { preHandler: [authenticate] }, async (request) => {
    const asked = BriefStatusQuery.safeParse(request.query);
    const venueId = asked.success && asked.data.venueId !== undefined && roleCanArchitect(request, asked.data.venueId) === "ok"
      ? asked.data.venueId
      : request.user.venueId;
    return { data: access.statusFor(briefReader.status, venueId, "event_brief") };
  });

  server.post("/brief-drafts", {
    preHandler: [authenticate],
    // Each read is a paid model call; a person reading briefs by hand never
    // comes near this.
    config: { rateLimit: { max: 12, timeWindow: "1 minute" } },
  }, async (request, reply) => {
    const body = CreateEventBriefDraftInputSchema.safeParse(request.body);
    if (!body.success) return validationError(reply, body.error.issues);
    if (!requireArchitectAccess(request, reply, body.data.venueId)) return;
    const status = access.statusFor(briefReader.status, body.data.venueId, "event_brief");
    if (!status.configured) {
      return reply.status(503).send({
        error: status.disabledReason ?? "AI assistant is not configured",
        code: "AI_ASSISTANT_DISABLED",
      });
    }
    const room = await loadEventBriefRoom(db, body.data.venueId, body.data.spaceId);
    if (room === null) return reply.status(404).send({ error: "Event Architect resource not found", code: "NOT_FOUND" });

    // The person who asked going away (Stop, or leaving the page) stops the
    // provider request too; the server's own limit on a silent socket would
    // have looked the same, 60 seconds before the provider's.
    allowSilence(request, AI_ANSWER_TIMEOUT_MS);
    const abandoned = new AbortController();
    const onClose = (): void => { if (!reply.raw.writableEnded) abandoned.abort(); };
    reply.raw.once("close", onClose);
    try {
      // The read is the room's venue's: held to its monthly AI allowance and
      // recorded in the AI usage ledger (T-656).
      const draft = await readEventBrief(briefReader, {
        description: body.data.description,
        room,
        attribution: { venueId: body.data.venueId, userId: request.user.id },
        signal: abandoned.signal,
      });
      return { data: draft };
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
      // The errors carry a status, a reason or contract paths, never the
      // description itself.
      if (connectionWaitRefusalIn(err) !== null) throw err;
      if (abandoned.signal.aborted) {
        request.log.info({ err }, "Event brief reading stopped by the requester");
      } else {
        request.log.error({ err }, "Event brief reading failed");
      }
      return reply.status(502).send({ error: "AI draft generation failed", code: "AI_DRAFT_GENERATION_FAILED" });
    } finally {
      reply.raw.off("close", onClose);
    }
  });

  server.post("/runs", { preHandler: [authenticate] }, async (request, reply) => {
    const body = CreateEventArchitectRunInputSchema.safeParse(request.body);
    if (!body.success) return validationError(reply, body.error.issues);
    if (!requireArchitectAccess(request, reply, body.data.venueId)) return;
    const result = await runArchitectCommand(reply, () => createEventArchitectRun(
      db,
      body.data,
      { userId: request.user.id },
    ));
    if (result === null) return reply;
    return reply.status(201).send({ data: PersistedEventArchitectRunSchema.parse(result) });
  });

  server.get("/runs/:runId", { preHandler: [authenticate] }, async (request, reply) => {
    const params = RunParamsSchema.safeParse(request.params);
    if (!params.success) return validationError(reply, params.error.issues);
    const scope = await loadEventArchitectRunScope(db, params.data.runId);
    if (scope === null || !requireArchitectAccess(request, reply, scope.venueId)) {
      if (scope === null) return reply.status(404).send({ error: "Event Architect resource not found", code: "NOT_FOUND" });
      return;
    }
    const run = await getEventArchitectRun(db, params.data.runId);
    if (run === null) return reply.status(404).send({ error: "Event Architect resource not found", code: "NOT_FOUND" });
    return { data: PersistedEventArchitectRunSchema.parse(run) };
  });

  server.post("/candidates/:candidateId/select", { preHandler: [authenticate] }, async (request, reply) => {
    const params = CandidateParamsSchema.safeParse(request.params);
    if (!params.success) return validationError(reply, params.error.issues);
    const body = SelectEventArchitectCandidateInputSchema.safeParse(request.body);
    if (!body.success) return validationError(reply, body.error.issues);
    const scope = await loadEventArchitectCandidateScope(db, params.data.candidateId);
    if (scope === null || !requireArchitectAccess(request, reply, scope.venueId)) {
      if (scope === null) return reply.status(404).send({ error: "Event Architect resource not found", code: "NOT_FOUND" });
      return;
    }
    const result = await runArchitectCommand(reply, () => selectEventArchitectCandidate(
      db,
      params.data.candidateId,
      body.data,
      { userId: request.user.id },
    ));
    if (result === null) return reply;
    return { data: EventArchitectCandidateSelectionSchema.parse(result) };
  });

  server.get("/candidates/:candidateId/ops-review", { preHandler: [authenticate] }, async (request, reply) => {
    const params = CandidateParamsSchema.safeParse(request.params);
    if (!params.success) return validationError(reply, params.error.issues);
    const scope = await loadEventArchitectCandidateScope(db, params.data.candidateId);
    if (scope === null || !requireArchitectAccess(request, reply, scope.venueId)) {
      if (scope === null) return reply.status(404).send({ error: "Event Architect resource not found", code: "NOT_FOUND" });
      return;
    }
    const gate = await getEventArchitectOpsReviewGate(db, params.data.candidateId);
    if (gate === null) return reply.status(404).send({ error: "Event Architect resource not found", code: "NOT_FOUND" });
    return { data: EventArchitectOpsReviewGateSchema.parse(gate) };
  });

  server.post("/candidates/:candidateId/ops-review", { preHandler: [authenticate] }, async (request, reply) => {
    const params = CandidateParamsSchema.safeParse(request.params);
    if (!params.success) return validationError(reply, params.error.issues);
    const body = CreateEventArchitectOpsReviewInputSchema.safeParse(request.body);
    if (!body.success) return validationError(reply, body.error.issues);
    const scope = await loadEventArchitectCandidateScope(db, params.data.candidateId);
    if (scope === null) {
      return reply.status(404).send({ error: "Event Architect resource not found", code: "NOT_FOUND" });
    }
    const reviewerAuthority = requireOpsReviewAuthority(request, reply, scope.venueId);
    if (reviewerAuthority === null) return;
    const result = await runArchitectCommand(reply, () => createEventArchitectOpsReview(
      db,
      params.data.candidateId,
      body.data,
      { userId: request.user.id, reviewerAuthority },
    ));
    if (result === null) return reply;
    return reply.status(201).send({ data: EventArchitectOpsReviewGateSchema.parse(result) });
  });
}
