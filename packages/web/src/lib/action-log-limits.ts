import { z } from "zod";

// ---------------------------------------------------------------------------
// action-log-limits — what the action-log route states about itself in every
// answer to a write, success or refusal (`limits` in the body). An older route
// states nothing, and the planner's sender then decides nothing permanent from
// its refusals: it waits, as it always did, until a route that states its
// limits answers. Kept apart from api/action-log.ts so the sender can read it
// where tests stand in for that module.
// ---------------------------------------------------------------------------

export const ActionLogLimitsSchema = z.object({
  /** The most one action may weigh, in UTF-8 bytes of its JSON as PostgreSQL
   *  stores it (a space after each ':' and ',', each number in full decimal),
   *  never less than the JSON a request carries. */
  actionBytes: z.number().int().positive(),
  /** The most one request body may weigh, in bytes. */
  requestBytes: z.number().int().positive(),
  /** The most actions one request may carry. */
  batchActions: z.number().int().positive(),
});

export type ActionLogLimits = z.infer<typeof ActionLogLimitsSchema>;
