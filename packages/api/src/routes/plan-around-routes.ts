import type { FastifyInstance } from "fastify";
import type { Database } from "../db/client.js";
import { PlanIdRefSchema, planNotOpenedAnswer } from "../services/plan-access.js";
import { readPlanAround } from "../services/plan-around.js";
import { callerOf, noStore } from "./plan-caller.js";
import { refuse } from "./plan-save-routes.js";

// ---------------------------------------------------------------------------
// GET /plans/:id/around: the event in the venue's diary that a plan is linked
// to, when its rooms are booked, its other layouts, and for the venue's people
// how many of each piece the hall can use. Read-only. Somebody who may not open
// the plan is answered as the load answers them; what each reader is told is in
// services/plan-around.ts.
// ---------------------------------------------------------------------------

export function registerPlanAroundRoutes(server: FastifyInstance, db: Database): void {
  server.get<{ Params: { id: string } }>("/:id/around", { onRequest: noStore }, async (request, reply) => {
    const planId = PlanIdRefSchema.safeParse(request.params.id);
    if (!planId.success) return reply.status(400).send({ error: "Not a plan's id", code: "VALIDATION_ERROR" });
    const caller = await callerOf(request, reply);
    if (caller === null) return reply;
    const read = await readPlanAround(db, planId.data, caller);
    return read.kind === "read" ? { data: read.around } : refuse(reply, planNotOpenedAnswer(read.kind, caller.user));
  });
}
