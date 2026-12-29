import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { PlanBringBackRequestSchema } from "@omnitwin/types/plan-earlier";
import type { Database } from "../db/client.js";
import { optionalSignIn } from "../middleware/optional-sign-in.js";
import { PLAN_CLAIM_SECRET_HEADER } from "../services/configuration-claim-secrets.js";
import { PlanIdRefSchema, planNotOpenedAnswer, type PlanCaller } from "../services/plan-access.js";
import { readPlanHistory, readPlanVersion, readToBringBack, type NoVersion } from "../services/plan-earlier.js";
import type { PlanSaving } from "../services/plan-save-admit.js";
import { refuse } from "./plan-save-routes.js";

// ---------------------------------------------------------------------------
// GET  /plans/:id/history                       the plan's earlier versions, a sitting to a line
// GET  /plans/:id/history/:revision             what the room held at one of them
// POST /plans/:id/history/:revision/bring-back  that room again, as a save of its own
//
// The first two change nothing. The third is judged and stored as every save is
// (services/plan-document-write.ts): this only says which. Who is shown a plan's
// history, and what of it, is in services/plan-earlier.ts; the contract is docs/engineering/
// studio-bridge.md, "Earlier versions of a plan". By the plan's id only, as
// every address but the opening is: a code can be guessed.
// ---------------------------------------------------------------------------

const RevisionTextSchema = z.string().regex(/^[1-9]\d{0,9}$/u).transform(Number).pipe(z.number().int().max(2_147_483_647));
const HistoryQuerySchema = z.strictObject({ before: RevisionTextSchema.optional(), each: z.literal("save").optional() });
/** How often one person, or one address nobody is signed in at, may bring a version back. */
const BRING_BACK_ALLOWANCE = { max: 20, timeWindow: "1 minute" } as const;
/** The body is one number. */
const BRING_BACK_BYTES = 1_024;
const NoQuerySchema = z.strictObject({});

const NOT_SHOWN = {
  error: "Only whoever this plan belongs to and its venue can see its earlier versions.", code: "PLAN_HISTORY_NOT_YOURS",
} as const;
const NO_VERSION = { error: "This version of the plan was not found.", code: "PLAN_VERSION_NOT_FOUND" } as const;
const UNREADABLE = { error: "This version of the plan can no longer be read.", code: "PLAN_VERSION_UNREADABLE" } as const;

const badRequest = (reply: FastifyReply, error: string): FastifyReply => reply.status(400).send({ error, code: "VALIDATION_ERROR" });

function noStore(_request: FastifyRequest, reply: FastifyReply, done: () => void): void {
  reply.header("Cache-Control", "private, no-store");
  done();
}

/** The caller, or null once a sign-in that failed has been answered. */
async function callerOf(request: FastifyRequest, reply: FastifyReply): Promise<PlanCaller | null> {
  const signIn = await optionalSignIn(request);
  if (signIn.kind === "refused") {
    await reply.status(signIn.refusal.status).send(signIn.refusal.body);
    return null;
  }
  const secret = request.headers[PLAN_CLAIM_SECRET_HEADER];
  return { user: signIn.kind === "somebody" ? signIn.user : null, claimSecret: typeof secret === "string" ? secret : null };
}

/** Why a version is not given, answered. */
function answerNoVersion(request: FastifyRequest, reply: FastifyReply, caller: PlanCaller, revision: number, none: NoVersion): FastifyReply {
  switch (none.kind) {
    case "not-shown": return reply.status(403).send(NOT_SHOWN);
    case "no-version": return reply.status(404).send(NO_VERSION);
    case "unreadable":
      // Where and by which rule, never what stands there (services/plan-load.ts).
      request.log.error({ event: "plan.version_unreadable", revision }, none.why);
      return reply.status(409).send(UNREADABLE);
    case "not-found":
    case "not-yours": return refuse(reply, planNotOpenedAnswer(none.kind, caller.user));
  }
}

export function registerPlanHistoryRoutes(server: FastifyInstance, { db, saving }: { readonly db: Database; readonly saving: PlanSaving }): void {
  server.get("/:id/history", { onRequest: noStore }, async (request, reply) => {
    const planId = PlanIdRefSchema.safeParse((request.params as { readonly id?: unknown }).id);
    if (!planId.success) return badRequest(reply, "Not a plan's id");
    const query = HistoryQuerySchema.safeParse(request.query);
    if (!query.success) return badRequest(reply, "This address takes no query but before, with a version's number, and each=save");

    const caller = await callerOf(request, reply);
    if (caller === null) return reply;
    const read = await readPlanHistory(db, planId.data, caller, { before: query.data.before ?? null, each: query.data.each !== undefined });
    if (read.kind === "history") return { data: read.data };
    if (read.kind === "not-shown") return reply.status(403).send(NOT_SHOWN);
    return refuse(reply, planNotOpenedAnswer(read.kind, caller.user));
  });

  server.get("/:id/history/:revision", { onRequest: noStore }, async (request, reply) => {
    const params = request.params as { readonly id?: unknown; readonly revision?: unknown };
    const planId = PlanIdRefSchema.safeParse(params.id), revision = RevisionTextSchema.safeParse(params.revision);
    if (!planId.success) return badRequest(reply, "Not a plan's id");
    if (!revision.success) return badRequest(reply, "Not a version's number");
    if (!NoQuerySchema.safeParse(request.query).success) return badRequest(reply, "This address takes no query");

    const caller = await callerOf(request, reply);
    if (caller === null) return reply;
    const read = await readPlanVersion(db, planId.data, caller, revision.data);
    return read.kind === "version" ? { data: read.data } : answerNoVersion(request, reply, caller, revision.data, read);
  });

  server.post("/:id/history/:revision/bring-back", {
    onRequest: noStore, bodyLimit: BRING_BACK_BYTES, config: { rateLimit: BRING_BACK_ALLOWANCE },
  }, async (request, reply) => {
    const params = request.params as { readonly id?: unknown; readonly revision?: unknown };
    const planId = PlanIdRefSchema.safeParse(params.id), revision = RevisionTextSchema.safeParse(params.revision);
    if (!planId.success) return badRequest(reply, "Not a plan's id");
    if (!revision.success) return badRequest(reply, "Not a version's number");
    const asked = PlanBringBackRequestSchema.safeParse(request.body);
    if (!asked.success) return badRequest(reply, "A request to bring a version back names the version it takes the place of, and nothing else");

    const caller = await callerOf(request, reply);
    if (caller === null) return reply;
    const read = await readToBringBack(db, planId.data, { caller, address: request.ip }, revision.data, asked.data.expectedRevision);
    if (read.kind !== "ready") return answerNoVersion(request, reply, caller, revision.data, read);
    const outcome = await saving.save(read.save, request.log);
    if (outcome.kind === "refused") return refuse(reply, outcome);
    const { revision: stands, currentRevision, savedAt, replayed } = outcome.answer;
    return { data: { revision: stands, currentRevision, savedAt, replayed } };
  });
}
