import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { ShortCodeSchema } from "@omnitwin/types";
import type { Database } from "../db/client.js";
import { optionalSignIn } from "../middleware/optional-sign-in.js";
import { PLAN_CLAIM_SECRET_HEADER } from "../services/configuration-claim-secrets.js";
import { PlanIdRefSchema, goingByTheSwitches, planNotOpenedAnswer, type PlanCaller, type PlanRef } from "../services/plan-access.js";
import { loadPlan } from "../services/plan-load.js";
import { BODY_TOO_LARGE, type PlanSaving } from "../services/plan-save-admit.js";
import type { RequestLimiter } from "./layouts.js";
import { registerPlanHistoryRoutes } from "./plan-history-routes.js";
import { registerPlanAroundRoutes } from "./plan-around-routes.js";
import { registerPlanGuestRoutes } from "./plan-guest-routes.js";
import { registerPlanLinkRoutes } from "./plan-link-routes.js";
import { closedSaving, registerPlanSaveRoutes } from "./plan-save-routes.js";

// ---------------------------------------------------------------------------
// GET /plans/:ref opens a plan with one read (T-925). The routes that save a
// plan and say where it stands are registered here too, from
// routes/plan-save-routes.ts (T-926), those that show its earlier versions,
// from routes/plan-history-routes.ts, and the one that saves its guests, from
// routes/plan-guest-routes.ts.
//
// `:ref` is the plan's id or its six-character code. The sign-in is optional
// (middleware/optional-sign-in.ts), and a browser that made the plan presents
// its claim secret in X-Plan-Claim-Secret. Who may open what, and what each
// reader is shown, is in services/plan-access.ts; the answer is made in
// services/plan-load.ts. Opening a plan changes no plan.
//
// A code can be guessed and an id cannot, so a request by code draws on the
// same thirty a minute as the code resolver (GET /layouts/resolve), whoever is
// signed in: one allowance for the two routes, or trying codes here would
// double it. A request by id has the API's general limit.
//
// One address answers two readers differently, so no answer may be kept by
// anything in between, the refusals too: a 404 may be kept by default. The
// contract is docs/engineering/studio-bridge.md, section 3.
// ---------------------------------------------------------------------------

interface PlanRoutesOptions {
  readonly db: Database;
  /** The code resolver's own limiter: the same one, so that both draw on it. */
  readonly codeLimit: RequestLimiter;
  /** What a save and a new plan do once admitted, and what saving is open to. Left out, saving is not open. */
  readonly saving?: PlanSaving;
  /** The allowance making a plan draws on, when it shares one. */
  readonly makeLimit?: RequestLimiter;
}

function planRef(raw: unknown): PlanRef | null {
  const id = PlanIdRefSchema.safeParse(raw);
  if (id.success) return { id: id.data };
  const code = ShortCodeSchema.safeParse(raw);
  return code.success ? { code: code.data } : null;
}

function refOf(request: FastifyRequest): PlanRef | null {
  return planRef((request.params as { readonly ref?: unknown }).ref);
}

/**
 * What a request's query asks for. The address names two questions, both for a
 * frozen version: `snapshot`, with its number, and `view=approved`, the latest
 * approved. None can be opened yet, and answering with the plan as it stands
 * now would show it as something it is not. Any other query is refused too, for
 * the same reason: a key this address does not name is never answered as if it
 * were not there. So a later client's question is not answered with the live
 * plan by a server that cannot answer it, and a page that passes its own query
 * on (the Studio planner's names a tab `view`, among others) is refused on
 * every page and at once, not on some pages and later.
 */
function queryAsked(query: unknown): "nothing" | "frozen-version" | "other" {
  const asked: readonly (readonly [string, unknown])[] = typeof query === "object" && query !== null ? Object.entries(query) : [];
  if (asked.length === 0) return "nothing";
  const frozen = asked.every(([key, value]) => key === "snapshot" || (key === "view" && value === "approved"));
  return frozen ? "frozen-version" : "other";
}

/** The seconds to wait, off what the limiter throws (middleware/rate-limits.ts). */
const LimitedSchema = z.object({
  statusCode: z.literal(429),
  error: z.string(),
  code: z.string(),
  retryAfterSeconds: z.number(),
});

/**
 * What is refused before a route runs, in the plan routes' own words. A page on another origin cannot read the
 * Retry-After header, so a limiter's refusal says in its body how long to wait. A body over the general limit is
 * refused as one over the smaller limit is, or one mistake would have two answers. Every other error is the API's.
 *
 * A limiter throws a plain object, and one thrown again from an error handler is sent as an answer: it is asked first.
 */
function answerPlanError(error: FastifyError, _request: FastifyRequest, reply: FastifyReply): FastifyReply {
  const limited = LimitedSchema.safeParse(error);
  if (limited.success) {
    const { error: message, code, retryAfterSeconds } = limited.data;
    return reply.status(429).send({ error: message, code, details: { retryAfterSeconds } });
  }
  if (error.code === BODY_TOO_LARGE.body.code) return reply.status(BODY_TOO_LARGE.status).send(BODY_TOO_LARGE.body);
  throw error;
}

export async function planRoutes(server: FastifyInstance, opts: PlanRoutesOptions): Promise<void> {
  const { db, codeLimit } = opts;
  // One for all of them: a load says a plan may be changed exactly when a save here would be accepted.
  const { switches } = opts.saving ?? closedSaving;

  server.setErrorHandler(answerPlanError);
  registerPlanSaveRoutes(server, opts);
  registerPlanLinkRoutes(server, db);
  registerPlanAroundRoutes(server, db);
  registerPlanGuestRoutes(server, { db, switches });
  registerPlanHistoryRoutes(server, { db, saving: opts.saving ?? closedSaving });

  server.get("/:ref", {
    // Ahead of the general limiter, which lets through any request that
    // another limiter has counted: as a pre-handler this one would never run.
    onRequest: async function limitCodes(this: FastifyInstance, request: FastifyRequest, reply: FastifyReply) {
      reply.header("Cache-Control", "private, no-store");
      const ref = refOf(request);
      if (ref !== null && "code" in ref) await codeLimit.call(this, request, reply);
    },
  }, async (request, reply) => {
    const ref = refOf(request);
    if (ref === null) {
      return reply.status(400).send({ error: "Not a plan's id or code", code: "VALIDATION_ERROR" });
    }
    const asked = queryAsked(request.query);
    if (asked === "frozen-version") {
      return reply.status(400).send({ error: "A frozen version cannot be opened here yet", code: "VALIDATION_ERROR" });
    }
    if (asked === "other") {
      return reply.status(400).send({ error: "This address takes no query but snapshot or view=approved", code: "VALIDATION_ERROR" });
    }

    const signIn = await optionalSignIn(request);
    if (signIn.kind === "refused") return reply.status(signIn.refusal.status).send(signIn.refusal.body);

    const user = signIn.kind === "somebody" ? signIn.user : null;
    const secret = request.headers[PLAN_CLAIM_SECRET_HEADER];
    const caller: PlanCaller = { user, claimSecret: typeof secret === "string" ? secret : null };
    const load = await goingByTheSwitches(switches, request.log, (readSwitches) => loadPlan(db, ref, caller, readSwitches));
    if (load.kind !== "opened") {
      const { status, body } = planNotOpenedAnswer(load.kind, user);
      return reply.status(status).send(body);
    }

    if (load.unfit.length > 0) {
      // By field and count, never by value: the values are a person's words. A
      // public preview's id opens it, so that is not written either.
      const { id, class: planClass } = load.envelope.plan;
      request.log.warn({
        event: "plan.values_do_not_fit",
        ...(planClass === "preview" ? {} : { configId: id }),
        fields: [...new Set(load.unfit.map(({ field }) => field))].sort(),
        count: load.unfit.length,
      }, "a plan holds values its document cannot");
    }
    if (load.guestsUnreadable) {
      const { id, class: planClass } = load.envelope.plan;
      request.log.error({ event: "plan.guests_unreadable", ...(planClass === "preview" ? {} : { configId: id }) }, "a plan's guests cannot be read, so none is shown");
    }
    return { data: load.envelope };
  });
}
