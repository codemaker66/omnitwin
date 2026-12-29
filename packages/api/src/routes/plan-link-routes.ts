import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { MakePlanLinkSchema, PLAN_VIEW_LINK_LIMIT } from "@omnitwin/types";
import type { PlanPaper } from "@omnitwin/types/plan-paper";
import type { Database } from "../db/client.js";
import type { JwtUser } from "../middleware/auth.js";
import { optionalSignIn } from "../middleware/optional-sign-in.js";
import { PLAN_CLAIM_SECRET_HEADER } from "../services/configuration-claim-secrets.js";
import { PlanIdRefSchema, planNotOpenedAnswer, type PlanCaller } from "../services/plan-access.js";
import { readPlanForPaper } from "../services/plan-paper.js";
import { makePlanLink, readPlanLinks, stopPlanLink, type NotShared } from "../services/plan-share-links.js";
import { generateVisitorPlanPdf, visitorPlanFilename } from "../services/visitor-plan-pdf.js";

// ---------------------------------------------------------------------------
// A plan given out: the routes of whoever the plan belongs to
//
//   GET  /plans/:id/links               the links that work, without their addresses
//   POST /plans/:id/links               a new one, of the id and the token that the page chose
//   POST /plans/:id/links/:linkId/stop  one of them stops
//   GET  /plans/:id/paper               the plan as a PDF, as it was last saved
//
// They are registered inside the plan routes' own plugin (routes/plans.ts) and
// know a caller as the load does: signed in, or by the secret of the browser
// that made the plan. Somebody who may not open the plan is answered as the
// load answers them; somebody who may, and whose plan it is not, 403
// PLAN_NOT_YOURS_TO_SHARE. What a link opens is routes/public-plan-views.ts.
// ---------------------------------------------------------------------------

const NOT_YOURS_TO_SHARE = { error: "Only whoever this plan belongs to can share it.", code: "PLAN_NOT_YOURS_TO_SHARE" } as const;
const NO_SUCH_LINK = { error: "This plan has no such link.", code: "PLAN_LINK_NOT_FOUND" } as const;
const NOT_MADE = {
  "limit": {
    error: `This plan already has ${String(PLAN_VIEW_LINK_LIMIT)} working links. Stop one to make another.`,
    code: "VIEW_LINK_LIMIT",
    details: { limit: PLAN_VIEW_LINK_LIMIT },
  },
  "room-gone": { error: "This plan's room is no longer in use, so it can't be shared.", code: "PLAN_ROOM_NOT_IN_USE" },
  "id-taken": { error: "This link was made before. Make a new one.", code: "PLAN_LINK_ID_TAKEN" },
} as const;

function noStore(_request: FastifyRequest, reply: FastifyReply, done: () => void): void {
  reply.header("Cache-Control", "private, no-store");
  done();
}

/** Whose request this is, or null once it has been answered: their sign-in could not be taken. */
async function callerOf(request: FastifyRequest, reply: FastifyReply): Promise<PlanCaller | null> {
  const signIn = await optionalSignIn(request);
  if (signIn.kind === "refused") {
    await reply.status(signIn.refusal.status).send(signIn.refusal.body);
    return null;
  }
  const secret = request.headers[PLAN_CLAIM_SECRET_HEADER];
  return { user: signIn.kind === "somebody" ? signIn.user : null, claimSecret: typeof secret === "string" ? secret : null };
}

function notShared(reply: FastifyReply, kind: NotShared["kind"], user: JwtUser | null): FastifyReply {
  if (kind === "not-yours-to-share") return reply.status(403).send(NOT_YOURS_TO_SHARE);
  const { status, body } = planNotOpenedAnswer(kind, user);
  return reply.status(status).send(body);
}

function badRequest(reply: FastifyReply, error: string): FastifyReply {
  return reply.status(400).send({ error, code: "VALIDATION_ERROR" });
}

export function registerPlanLinkRoutes(server: FastifyInstance, db: Database): void {
  server.get<{ Params: { id: string } }>("/:id/links", {
    onRequest: noStore, config: { rateLimit: { max: 120, timeWindow: "1 hour" } },
  }, async (request, reply) => {
    const planId = PlanIdRefSchema.safeParse(request.params.id);
    if (!planId.success) return badRequest(reply, "Not a plan's id");
    const caller = await callerOf(request, reply);
    if (caller === null) return reply;
    const read = await readPlanLinks(db, planId.data, caller);
    return read.kind === "read" ? { data: read.links, roomInUse: read.roomInUse } : notShared(reply, read.kind, caller.user);
  });

  server.post<{ Params: { id: string } }>("/:id/links", {
    onRequest: noStore, config: { rateLimit: { max: 30, timeWindow: "1 hour" } },
  }, async (request, reply) => {
    const planId = PlanIdRefSchema.safeParse(request.params.id);
    if (!planId.success) return badRequest(reply, "Not a plan's id");
    const body = MakePlanLinkSchema.safeParse(request.body);
    if (!body.success) return badRequest(reply, "Not a link to make");
    const caller = await callerOf(request, reply);
    if (caller === null) return reply;
    const made = await makePlanLink(db, planId.data, body.data, caller);
    switch (made.kind) {
      case "made": return reply.status(201).send({ data: made.link });
      case "limit":
      case "room-gone":
      case "id-taken": return reply.status(409).send(NOT_MADE[made.kind]);
      default: return notShared(reply, made.kind, caller.user);
    }
  });

  server.post<{ Params: { id: string; linkId: string } }>("/:id/links/:linkId/stop", {
    onRequest: noStore, config: { rateLimit: { max: 60, timeWindow: "1 hour" } },
  }, async (request, reply) => {
    const planId = PlanIdRefSchema.safeParse(request.params.id), linkId = PlanIdRefSchema.safeParse(request.params.linkId);
    if (!planId.success || !linkId.success) return badRequest(reply, "Not a plan's link");
    const caller = await callerOf(request, reply);
    if (caller === null) return reply;
    const stopped = await stopPlanLink(db, planId.data, linkId.data, caller);
    switch (stopped.kind) {
      case "stopped": return reply.status(204).send();
      case "no-such-link": return reply.status(404).send(NO_SUCH_LINK);
      default: return notShared(reply, stopped.kind, caller.user);
    }
  });

  // Drawing is work for the processor, so the limit is that of the public PDF.
  server.get<{ Params: { id: string } }>("/:id/paper", {
    onRequest: noStore, config: { rateLimit: { max: 30, timeWindow: "1 hour" } },
  }, async (request, reply) => {
    const planId = PlanIdRefSchema.safeParse(request.params.id);
    if (!planId.success) return badRequest(reply, "Not a plan's id");
    const caller = await callerOf(request, reply);
    if (caller === null) return reply;
    const read = await readPlanForPaper(db, planId.data, caller);
    if (read.kind === "room-gone") return reply.status(409).send(NOT_MADE["room-gone"]);
    if (read.kind !== "read") return notShared(reply, read.kind, caller.user);
    const { plan, revision } = read;
    const paper: PlanPaper = {
      name: visitorPlanFilename(plan.roomName), pdf: (await generateVisitorPlanPdf(plan)).toString("base64"),
      revision, savedAt: plan.lastChangedAt.toISOString(),
    };
    return { data: paper };
  });
}
