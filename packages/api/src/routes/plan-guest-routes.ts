import type { FastifyInstance } from "fastify";
import { PLAN_GUEST_LIMITS, PlanGuestsDayRequestSchema, PlanGuestsSaveRequestSchema, planGuestIssues, type PlanGuestRefusalCode } from "@omnitwin/types/plan-guests";
import type { Database } from "../db/client.js";
import { PlanIdRefSchema, type ReadPlanSwitches } from "../services/plan-access.js";
import { savePlanGuests, sayGuestDay } from "../services/plan-guests.js";
import { refused } from "../services/plan-save-admit.js";
import { callerOf, noStore } from "./plan-caller.js";
import { refuse } from "./plan-save-routes.js";

// ---------------------------------------------------------------------------
// PUT /plans/:id/guests: a plan's guests, those who have a seat and those who
// wait for one, whole each time (docs/engineering/studio-bridge.md, 7.4). They
// are read with the plan (GET /plans/:ref) and by no address of their own, so
// there is one place that says who is shown a name.
//
// Who may, and everything a save is asked, is in services/plan-guests.ts. Here
// its size and its shape are held, before anything is read: a refusal says
// where the set is wrong and by which rule, and never what stood there.
//
// Somebody who types for an hour saves every few seconds. A save a second,
// without a pause, is within the allowance, which is the one a plan's own
// saves have and is counted apart from it.
//
// PUT /plans/:id/guests/day: the day of the event, for the guests alone, where
// the plan is with the venue and its own date cannot be changed any more.
// ---------------------------------------------------------------------------

const GUEST_SAVE_ALLOWANCE = { max: 60, timeWindow: "1 minute" } as const;
const INVALID: PlanGuestRefusalCode = "GUESTS_INVALID";
/** A day is put right now and then. */
const DAY_ALLOWANCE = { max: 20, timeWindow: "1 minute" } as const;
const DAY_BODY_BYTES = 1_000;

export function registerPlanGuestRoutes(server: FastifyInstance, { db, switches }: { readonly db: Database; readonly switches: ReadPlanSwitches }): void {
  server.put<{ Params: { id: string } }>("/:id/guests", {
    onRequest: noStore,
    bodyLimit: PLAN_GUEST_LIMITS.bodyBytes,
    config: { rateLimit: GUEST_SAVE_ALLOWANCE },
  }, async (request, reply) => {
    const planId = PlanIdRefSchema.safeParse(request.params.id);
    if (!planId.success) return reply.status(400).send({ error: "Not a plan's id", code: "VALIDATION_ERROR" });
    const body = PlanGuestsSaveRequestSchema.safeParse(request.body);
    if (!body.success) return refuse(reply, refused(422, INVALID, "The guests cannot be saved as they were sent.", planGuestIssues(body.error)));
    const caller = await callerOf(request, reply);
    if (caller === null) return reply;
    const outcome = await savePlanGuests(db, { planId: planId.data, request: body.data, caller }, { switches, log: request.log });
    return outcome.kind === "saved" ? { data: outcome.answer } : refuse(reply, outcome);
  });
  server.put<{ Params: { id: string } }>("/:id/guests/day", {
    onRequest: noStore,
    bodyLimit: DAY_BODY_BYTES,
    config: { rateLimit: DAY_ALLOWANCE },
  }, async (request, reply) => {
    const planId = PlanIdRefSchema.safeParse(request.params.id);
    if (!planId.success) return reply.status(400).send({ error: "Not a plan's id", code: "VALIDATION_ERROR" });
    const body = PlanGuestsDayRequestSchema.safeParse(request.body);
    if (!body.success) return refuse(reply, refused(422, INVALID, "This is not a date.", planGuestIssues(body.error)));
    const caller = await callerOf(request, reply);
    if (caller === null) return reply;
    const outcome = await sayGuestDay(db, { planId: planId.data, eventDay: body.data.eventDay, caller }, { switches, log: request.log });
    return outcome.kind === "said" ? { data: outcome.answer } : refuse(reply, outcome);
  });
}
