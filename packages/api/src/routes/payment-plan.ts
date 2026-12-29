import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { SaveVenuePaymentPlanSchema } from "@omnitwin/types";
import type { Database } from "../db/client.js";
import { authenticate } from "../middleware/auth.js";
import { readPaymentPlan, savePaymentPlan } from "../services/payment-plan.js";
import { canManageCommercial, canSetContractTerms } from "../utils/query.js";
import { venueRefusal } from "./recorded-agreements.js";

// ---------------------------------------------------------------------------
// When the venue's clients usually pay (T-NNN): read by whoever writes its
// quotes, saved whole by its administrators and managers, as its terms are. A
// plan changed since the page read it stands (409 PAYMENT_PLAN_CHANGED).
// Another venue's people are told that there is nothing here (404).
// ---------------------------------------------------------------------------

const VenueParam = z.object({ venueId: z.uuid() });
const INVALID = { error: "Invalid ID", code: "VALIDATION_ERROR" } as const;

export async function paymentPlanRoutes(server: FastifyInstance, opts: { db: Database }): Promise<void> {
  const { db } = opts;

  server.get("", { preHandler: [authenticate] }, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const params = VenueParam.safeParse(request.params);
    if (!params.success) return reply.status(400).send(INVALID);
    const refused = await venueRefusal(db, request.user, params.data.venueId, canManageCommercial);
    if (refused !== null) return reply.status(refused.status).send(refused.body);
    return { data: await readPaymentPlan(db, params.data.venueId) };
  });

  server.put("", { preHandler: [authenticate] }, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const params = VenueParam.safeParse(request.params);
    if (!params.success) return reply.status(400).send(INVALID);
    const { venueId } = params.data;
    const refused = await venueRefusal(db, request.user, venueId, canSetContractTerms);
    if (refused !== null) return reply.status(refused.status).send(refused.body);
    const sent = SaveVenuePaymentPlanSchema.safeParse(request.body ?? {});
    if (!sent.success) return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: sent.error.issues });
    const outcome = await savePaymentPlan(db, { venueId, ...sent.data, by: request.user.id });
    if (outcome.kind === "changed") return reply.status(409).send(outcome.body);
    return { data: outcome.plan };
  });
}
