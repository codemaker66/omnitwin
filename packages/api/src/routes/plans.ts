import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { ShortCodeSchema } from "@omnitwin/types";
import type { Database } from "../db/client.js";
import { optionalSignIn } from "../middleware/optional-sign-in.js";
import { PLAN_CLAIM_SECRET_HEADER } from "../services/configuration-claim-secrets.js";
import { loadPlan, type PlanRef } from "../services/plan-load.js";
import type { RequestLimiter } from "./layouts.js";

// ---------------------------------------------------------------------------
// GET /plans/:ref opens a plan with one read (T-925)
//
// `:ref` is the plan's id or its six-character code. The sign-in is optional
// (middleware/optional-sign-in.ts), and a browser that made the plan presents
// its claim secret in X-Plan-Claim-Secret. Who may open what, and what each
// reader is shown, is in services/plan-load.ts. It writes nothing.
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
}

const IdRef = z.uuid().toLowerCase();

function planRef(raw: unknown): PlanRef | null {
  const id = IdRef.safeParse(raw);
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

/** The seconds to wait, off what the limiter throws (index.ts). */
const LimitedSchema = z.object({
  statusCode: z.literal(429),
  error: z.string(),
  code: z.string(),
  retryAfterSeconds: z.number(),
});

const NOT_YOURS = { error: "This plan is not open to your account.", code: "PLAN_NOT_YOURS" } as const;
const NOT_FOUND = { error: "This plan was not found.", code: "PLAN_NOT_FOUND" } as const;
const NOT_FOUND_SIGNED_OUT = {
  error: "This plan was not found. If it is saved to an account, sign in to open it.",
  code: "PLAN_NOT_FOUND",
} as const;

export async function planRoutes(server: FastifyInstance, opts: PlanRoutesOptions): Promise<void> {
  const { db, codeLimit } = opts;

  // A page on another origin cannot read the Retry-After header, so the
  // refusal's body says how long to wait. Every other error is the API's.
  server.setErrorHandler((error, _request, reply) => {
    const limited = LimitedSchema.safeParse(error);
    if (!limited.success) throw error;
    const { error: message, code, retryAfterSeconds } = limited.data;
    return reply.status(429).send({ error: message, code, details: { retryAfterSeconds } });
  });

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
    const load = await loadPlan(db, ref, { user, claimSecret: typeof secret === "string" ? secret : null });
    if (load.kind === "not-yours") return reply.status(403).send(NOT_YOURS);
    if (load.kind === "not-found") return reply.status(404).send(user === null ? NOT_FOUND_SIGNED_OUT : NOT_FOUND);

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
    return { data: load.envelope };
  });
}
