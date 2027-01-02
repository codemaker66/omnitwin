import type { FastifyInstance } from "fastify";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { HOLD_RULE_CHANGED, HoldRuleStandingSchema, SaveHoldRuleSchema } from "@omnitwin/types";
import { venues } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { authenticate } from "../middleware/auth.js";
import { readHoldRule, saveHoldRule } from "../services/hold-rule.js";
import { canReadDiary, canSetHoldRule } from "../utils/query.js";

// ---------------------------------------------------------------------------
// The venue's rule for a new hold (T-1157), in Venue settings and in the Diary.
//
//   GET /venues/:venueId/hold-rule   whoever reads the Diary: the holds there are placed by it
//   PUT /venues/:venueId/hold-rule   its administrators and managers: the whole rule, or null to turn it off
//
// A save says which rule it was made over. One changed since is refused with
// the rule as it stands (409 HOLD_RULE_CHANGED), and nothing is saved.
// ---------------------------------------------------------------------------

const VenueParam = z.object({ venueId: z.uuid() });
const INVALID = { error: "Invalid ID", code: "VALIDATION_ERROR" } as const;
const FORBIDDEN = { error: "Insufficient permissions", code: "FORBIDDEN" } as const;

export async function holdRuleRoutes(server: FastifyInstance, opts: { db: Database }): Promise<void> {
  const { db } = opts;

  server.get("", { preHandler: [authenticate] }, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const params = VenueParam.safeParse(request.params);
    if (!params.success) return reply.status(400).send(INVALID);
    if (!canReadDiary(request.user, params.data.venueId)) return reply.status(403).send(FORBIDDEN);
    return { data: HoldRuleStandingSchema.parse(await readHoldRule(db, params.data.venueId)) };
  });

  server.put("", { preHandler: [authenticate] }, async (request, reply) => {
    const params = VenueParam.safeParse(request.params);
    if (!params.success) return reply.status(400).send(INVALID);
    const { venueId } = params.data;
    if (!canSetHoldRule(request.user, venueId)) return reply.status(403).send(FORBIDDEN);
    const sent = SaveHoldRuleSchema.safeParse(request.body ?? {});
    if (!sent.success) return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: sent.error.issues });
    const [venue] = await db.select({ id: venues.id }).from(venues).where(and(eq(venues.id, venueId), isNull(venues.deletedAt))).limit(1);
    if (venue === undefined) return reply.status(404).send({ error: "Venue not found", code: "NOT_FOUND" });
    const outcome = await saveHoldRule(db, { venueId, changedBy: request.user.id, sent: sent.data });
    const standing = HoldRuleStandingSchema.parse(outcome.standing);
    if (!outcome.saved) {
      return reply.status(409).send({
        error: "The rule was changed after you opened it. Nothing of yours has been saved.",
        code: HOLD_RULE_CHANGED,
        details: standing,
      });
    }
    return { data: standing };
  });
}
