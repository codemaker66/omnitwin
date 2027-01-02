import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { INVOICE_PART_MAX, isCalendarDate } from "@omnitwin/types";
import type { Database } from "../db/client.js";
import { authenticate } from "../middleware/auth.js";
import { proposalInvoices } from "../services/next-invoice.js";

// ---------------------------------------------------------------------------
// The invoices of an accepted proposal (T-NNN), for the venue's commercial team.
//
//   GET /proposals/:id/invoices                    where the numbers are taken; nothing is worked out
//   GET /proposals/:id/invoices?part=2             the invoice for the second agreed payment, worked out and not issued
//   GET /proposals/:id/invoices?part=1&dueOn=…     the same, to be paid by that day where nothing agreed gives one
//
// A paper has a client's address and the venue's bank details: no cache keeps
// one, and nothing of it goes into a log line or a refusal.
// ---------------------------------------------------------------------------

const IdParam = z.object({ id: z.uuid() });
const AskedQuery = z.object({
  part: z.coerce.number().int().min(1).max(INVOICE_PART_MAX).optional(),
  dueOn: z.string().refine(isCalendarDate, "A day is written YYYY-MM-DD and is in the calendar").optional(),
}).strict().refine(({ part, dueOn }) => part !== undefined || dueOn === undefined, "A day is given with the payment that it is for");

export async function proposalInvoiceRoutes(server: FastifyInstance, opts: { db: Database }): Promise<void> {
  const { db } = opts;

  server.get("/:id/invoices", { preHandler: [authenticate] }, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const params = IdParam.safeParse(request.params);
    const query = AskedQuery.safeParse(request.query);
    if (!params.success || !query.success) {
      return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: params.error?.issues ?? query.error?.issues });
    }
    const { id, name, role, venueId, platformRole } = request.user;
    const { part, dueOn } = query.data;
    const answer = await proposalInvoices(db, {
      actor: { id, name, role, venueId, platformRole }, proposalId: params.data.id, asked: part === undefined ? null : { part, dueOn: dueOn ?? null },
    });
    return "kind" in answer ? reply.status(answer.status).send(answer.body) : { data: answer };
  });
}
