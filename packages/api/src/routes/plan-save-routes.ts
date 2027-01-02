import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { PLAN_BODY_LIMIT_BYTES } from "@omnitwin/types";
import type { PlanRefusalBody, PlanStateAnswer } from "@omnitwin/types/plan-save";
import type { Database } from "../db/client.js";
import { optionalSignIn } from "../middleware/optional-sign-in.js";
import { PLAN_CLAIM_SECRET_HEADER } from "../services/configuration-claim-secrets.js";
import {
  PlanIdRefSchema,
  SWITCHES_CLOSED,
  goingByTheSwitches,
  openPlanFor,
  planAccessOf,
  planClass,
  planNotOpenedAnswer,
  planSavedAt,
  type PlanCaller,
  type PlanOpening,
  type ReadPlanSwitches,
} from "../services/plan-access.js";
import { mayClaim } from "../services/plan-claim.js";
import { readGuestsMark } from "../services/plan-guests.js";
import { hoursUntilRemoved } from "../services/plan-keep.js";
import { SAVING_NOT_OPEN, admitNewPlan, admitPlanSave, type PlanSaving } from "../services/plan-save-admit.js";
import { answeredAtOf, planSentOf } from "../services/plan-sent.js";
import type { RequestLimiter } from "./layouts.js";

// ---------------------------------------------------------------------------
// Saving a plan document: the routes (T-926)
//
//   GET  /plans/new           whether a plan can be made and saved now
//   GET  /plans/:id/state     where a plan stands, without its document
//   PUT  /plans/:id/document  a save of a plan's whole document
//   POST /plans               a new, empty plan
//
// They are registered inside the plan routes' own plugin (routes/plans.ts),
// whose error handler answers what is refused before a route runs: a limiter's
// refusal carries its seconds in `details`, and a body over the general limit
// is refused in the words of one over the smaller. What a save and a new plan
// do once they are admitted is handed in as `saving`. The API hands in the one
// that stores them (services/plan-document-write.ts), which goes by the
// switches in the database. Where none is handed in it is `closedSaving`, which
// can only refuse: 409 SAVING_NOT_OPEN after every check a real one would make
// first (services/plan-save-admit.ts), so somebody who may not open a plan
// learns here what the load already tells them. Nothing in this file writes a
// plan, its pieces or a save record, and it imports nothing that can. The
// sign-in it shares with every route may make or link a person's account on
// their first signed-in request, as it does wherever that request goes.
//
// A save that will be refused still costs a parse, a schema and a digest of up
// to two megabytes, so both writing routes have an allowance from their first
// release: today's numbers for a public preview (routes/public-configs.ts).
// Each is counted apart from the general one, so that saves take nothing from
// the requests that only open plans. The API counts making a plan together
// with today's way of making one (index.ts), so that there are sixty an hour
// and not sixty of each.
//
// One address answers two readers differently, so no answer is kept by
// anything in between. The contract is docs/engineering/studio-bridge.md,
// sections 3.10 and 4.
// ---------------------------------------------------------------------------

export interface PlanSaveRoutesOptions {
  readonly db: Database;
  /** What a save and a new plan do once admitted. Left out, every one is refused: saving is not open. */
  readonly saving?: PlanSaving;
  /** The allowance making a plan draws on, when it shares one. Left out, it has one of its own. */
  readonly makeLimit?: RequestLimiter;
}

/** How often one person, or one address nobody is signed in at, may save. */
const SAVE_ALLOWANCE = { max: 60, timeWindow: "1 minute" } as const;
/** And make a plan. One limiter made from this is given to every route that makes one (index.ts). */
export const PLAN_MAKING_LIMIT = { max: 60, timeWindow: "1 hour" } as const;

/** Saving with nothing behind it: every save and every new plan is refused, nothing can be made, and every switch reads closed. */
export const closedSaving: PlanSaving = {
  save: () => Promise.resolve(SAVING_NOT_OPEN),
  make: () => Promise.resolve(SAVING_NOT_OPEN),
  open: () => Promise.resolve(false),
  switches: () => Promise.resolve(SWITCHES_CLOSED),
};

function noStore(_request: FastifyRequest, reply: FastifyReply, done: () => void): void {
  reply.header("Cache-Control", "private, no-store");
  done();
}

/** Answers a refusal: its status and its body, and nothing else. */
export function refuse(reply: FastifyReply, refusal: { readonly status: number; readonly body: PlanRefusalBody }): FastifyReply {
  if (refusal.status === 429) {
    const seconds = (refusal.body.details as { readonly retryAfterSeconds?: unknown } | undefined)?.retryAfterSeconds;
    if (typeof seconds === "number") reply.header("Retry-After", String(seconds));
  }
  return reply.status(refusal.status).send(refusal.body);
}

type PlanState = { readonly kind: "open"; readonly data: PlanStateAnswer["data"] } | Exclude<PlanOpening, { readonly kind: "open" }>;

/** Where a plan stands, for a caller: one read-only transaction, so the answer is of one moment. */
async function readPlanState(db: Database, planId: string, caller: PlanCaller, readSwitches: ReadPlanSwitches): Promise<PlanState> {
  return db.transaction(async (tx) => {
    const opening = await openPlanFor(tx, { id: planId }, caller);
    if (opening.kind !== "open") return opening;
    const { plan, reader } = opening;
    const switches = await readSwitches(tx);
    const { access, reviewStatus } = await planAccessOf(tx, plan, caller, reader, switches);
    // As the load says all three (services/plan-load.ts).
    const answeredAt = await answeredAtOf(tx, plan, reader, reviewStatus);
    const { sentAt, savedSinceSent } = await planSentOf(tx, plan, reader, reviewStatus);
    return {
      kind: "open",
      data: {
        revision: plan.revision,
        removals: plan.removals,
        notesRemovedAt: plan.notesRemovedAt,
        reviewStatus,
        answeredAt,
        sentAt,
        savedSinceSent,
        access: { mode: access.mode, viewReason: access.viewReason, withheld: [...access.withheld] },
        savedAt: planSavedAt(plan),
        removedAfterHours: planClass(plan) === "preview" ? await hoursUntilRemoved(tx, plan.id) : null,
        canClaim: await mayClaim(tx, plan, reader, caller),
        // For a page from before guests were kept with a plan, as in the load.
        guests: null,
        guestCards: await readGuestsMark(tx, plan, caller, reader, switches),
        serverNow: new Date().toISOString(),
      },
    };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}

export function registerPlanSaveRoutes(server: FastifyInstance, opts: PlanSaveRoutesOptions): void {
  const { db, makeLimit } = opts;
  const saving = opts.saving ?? closedSaving;

  // "new" is neither an id nor a six-character code, and the router takes a
  // named path before a pattern: this is never read as a plan called "new".
  server.get("/new", { onRequest: noStore }, async (request) => ({ data: { open: await saving.open(request.log) } }));

  server.get("/:id/state", { onRequest: noStore }, async (request, reply) => {
    // An id only: a code can be guessed, and this address has no allowance for guesses.
    const planId = PlanIdRefSchema.safeParse((request.params as { readonly id?: unknown }).id);
    if (!planId.success) return reply.status(400).send({ error: "Not a plan's id", code: "VALIDATION_ERROR" });
    // A key this address does not name is never answered as if it were not there.
    if (typeof request.query === "object" && request.query !== null && Object.keys(request.query).length > 0) {
      return reply.status(400).send({ error: "This address takes no query", code: "VALIDATION_ERROR" });
    }

    const signIn = await optionalSignIn(request);
    if (signIn.kind === "refused") return reply.status(signIn.refusal.status).send(signIn.refusal.body);
    const secret = request.headers[PLAN_CLAIM_SECRET_HEADER];
    const caller: PlanCaller = { user: signIn.kind === "somebody" ? signIn.user : null, claimSecret: typeof secret === "string" ? secret : null };

    const state = await goingByTheSwitches(saving.switches, request.log, (switches) => readPlanState(db, planId.data, caller, switches));
    if (state.kind !== "open") return refuse(reply, planNotOpenedAnswer(state.kind, caller.user));
    return { data: state.data };
  });

  server.put("/:id/document", {
    onRequest: noStore,
    bodyLimit: PLAN_BODY_LIMIT_BYTES.general,
    config: { rateLimit: SAVE_ALLOWANCE },
  }, async (request, reply) => {
    const admitted = await admitPlanSave(db, request);
    if (admitted.kind === "refused") return refuse(reply, admitted);
    const outcome = await saving.save(admitted, request.log);
    if (outcome.kind === "refused") return refuse(reply, outcome);
    reply.header("Idempotency-Replay", String(outcome.answer.replayed));
    return { data: outcome.answer };
  });

  server.post("/", {
    // A shared allowance is counted ahead of the general one, as the limit on codes is (routes/plans.ts).
    onRequest: makeLimit === undefined ? noStore : [noStore, makeLimit],
    bodyLimit: PLAN_BODY_LIMIT_BYTES.general,
    config: makeLimit === undefined ? { rateLimit: PLAN_MAKING_LIMIT } : {},
  }, async (request, reply) => {
    const admitted = await admitNewPlan(request);
    if (admitted.kind === "refused") return refuse(reply, admitted);
    const outcome = await saving.make(admitted.request, admitted.caller, admitted.address, request.log);
    if (outcome.kind === "refused") return refuse(reply, outcome);
    return { data: outcome.answer };
  });
}
