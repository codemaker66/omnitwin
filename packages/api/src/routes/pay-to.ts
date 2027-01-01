import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { SaveVenuePayToSchema, type VenuePayTo } from "@omnitwin/types";
import type { Database } from "../db/client.js";
import { authenticate } from "../middleware/auth.js";
import { readEarlierPayTo, readPayTo, savePayTo } from "../services/pay-to.js";
import { payToEmails, tellPayToChange } from "../services/pay-to-told.js";
import { canManageCommercial, canSetPayTo } from "../utils/query.js";
import { venueRefusal } from "./recorded-agreements.js";

// ---------------------------------------------------------------------------
// Where the venue's clients pay by bank transfer (T-NNN): read by whoever
// writes its quotes, changed by its administrators alone, whose role is read
// again as the change is stored (services/pay-to.ts). They alone read what stood
// there before, and whom the email about the last change did not reach. Details
// changed since the page read them stand (409 PAY_TO_CHANGED). Another venue's people are told
// that there is nothing here (404). A client reads them with what is due, on
// their own link (payments.ts).
// ---------------------------------------------------------------------------

const VenueParam = z.object({ venueId: z.uuid() });
const INVALID = { error: "Invalid ID", code: "VALIDATION_ERROR" } as const;

export async function payToRoutes(server: FastifyInstance, opts: { db: Database }): Promise<void> {
  const { db } = opts;

  server.get("", { preHandler: [authenticate] }, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const params = VenueParam.safeParse(request.params);
    if (!params.success) return reply.status(400).send(INVALID);
    const refused = await venueRefusal(db, request.user, params.data.venueId, canManageCommercial);
    if (refused !== null) return reply.status(refused.status).send(refused.body);
    const standing = await readPayTo(db, params.data.venueId);
    const emails = canSetPayTo(request.user, params.data.venueId) ? await payToEmails(db, request.log, { venueId: params.data.venueId, revision: standing.revision }, { readBy: request.user.id }) : undefined;
    return { data: { ...standing, emails } satisfies VenuePayTo };
  });

  server.get("/earlier", { preHandler: [authenticate] }, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const params = VenueParam.safeParse(request.params);
    if (!params.success) return reply.status(400).send(INVALID);
    const refused = await venueRefusal(db, request.user, params.data.venueId, canSetPayTo);
    if (refused !== null) return reply.status(refused.status).send(refused.body);
    return { data: await readEarlierPayTo(db, params.data.venueId) };
  });

  server.put("", { preHandler: [authenticate] }, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const params = VenueParam.safeParse(request.params);
    if (!params.success) return reply.status(400).send(INVALID);
    const { venueId } = params.data;
    const refused = await venueRefusal(db, request.user, venueId, canSetPayTo);
    if (refused !== null) return reply.status(refused.status).send(refused.body);
    const sent = SaveVenuePayToSchema.safeParse(request.body ?? {});
    if (!sent.success) return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: sent.error.issues });
    const outcome = await savePayTo(db, { venueId, ...sent.data, by: request.user.id });
    if (outcome.kind === "not_theirs") return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    if (outcome.kind === "changed") return reply.status(409).send(outcome.body);
    // The change stands from here on, whatever becomes of telling it.
    const { standing, change } = outcome;
    const emails = change === null ? await payToEmails(db, request.log, { venueId, revision: standing.revision }, { readBy: request.user.id }) : await tellPayToChange(db, request.log, change);
    return { data: { ...standing, emails } satisfies VenuePayTo };
  });
}
