import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { SaveVenueBillingDetailsSchema } from "@omnitwin/types";
import type { Database } from "../db/client.js";
import { authenticate } from "../middleware/auth.js";
import { readBillingDetails, saveBillingDetails } from "../services/billing-details.js";
import { canManageCommercial, canSetContractTerms } from "../utils/query.js";
import { venueRefusal } from "./recorded-agreements.js";

// ---------------------------------------------------------------------------
// Who the venue is on paper, and how its prices stand with VAT (T-1162), in
// Venue settings.
//
//   GET /venues/:venueId/billing-details   whoever writes its quotes
//   PUT /venues/:venueId/billing-details   its administrators and managers, as the terms
//
// A save says which revision it was begun from. Details changed since are left
// as they stand and answered (409 BILLING_DETAILS_CHANGED). Another venue's
// people are told that there is nothing here (404 VENUE_NOT_FOUND), and no
// answer to a client or a supplier carries any of it.
// ---------------------------------------------------------------------------

const VenueParam = z.object({ venueId: z.uuid() });
const INVALID = { error: "Invalid ID", code: "VALIDATION_ERROR" } as const;

export async function billingDetailsRoutes(server: FastifyInstance, opts: { db: Database }): Promise<void> {
  const { db } = opts;

  server.get("", { preHandler: [authenticate] }, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const params = VenueParam.safeParse(request.params);
    if (!params.success) return reply.status(400).send(INVALID);
    const refused = await venueRefusal(db, request.user, params.data.venueId, canManageCommercial);
    if (refused !== null) return reply.status(refused.status).send(refused.body);
    return { data: await readBillingDetails(db, params.data.venueId) };
  });

  server.put("", { preHandler: [authenticate] }, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const params = VenueParam.safeParse(request.params);
    if (!params.success) return reply.status(400).send(INVALID);
    const { venueId } = params.data;
    const refused = await venueRefusal(db, request.user, venueId, canSetContractTerms);
    if (refused !== null) return reply.status(refused.status).send(refused.body);
    const sent = SaveVenueBillingDetailsSchema.safeParse(request.body ?? {});
    if (!sent.success) return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: sent.error.issues });
    const { revision, ...values } = sent.data;
    const outcome = await saveBillingDetails(db, { venueId, values, revision, by: request.user.id });
    if (outcome.kind === "changed") return reply.status(409).send(outcome.body);
    return { data: outcome.details };
  });
}
