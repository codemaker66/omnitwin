import { HOLD_RULE_CHANGED, HoldRuleStandingSchema, type HoldRuleStanding, type SaveHoldRule } from "@omnitwin/types";
import { ApiError, api } from "./client.js";

// ---------------------------------------------------------------------------
// The venue's rule for a new hold (T-1157): how long a client has to decide, and
// what is done before then. Whoever reads the Diary reads it; the venue's
// administrators and managers set it.
// ---------------------------------------------------------------------------

function rulePath(venueId: string): string {
  return `/venues/${encodeURIComponent(venueId)}/hold-rule`;
}

export function getHoldRule(venueId: string, signal?: AbortSignal): Promise<HoldRuleStanding> {
  return api.get(rulePath(venueId), HoldRuleStandingSchema, signal);
}

export function saveHoldRule(venueId: string, change: SaveHoldRule): Promise<HoldRuleStanding> {
  return api.put(rulePath(venueId), change, HoldRuleStandingSchema);
}

/** The rule as it stands, from the refusal of a change made over an older one. */
export function holdRuleFromRefusal(error: unknown): HoldRuleStanding | null {
  if (!(error instanceof ApiError) || error.code !== HOLD_RULE_CHANGED) return null;
  const told = HoldRuleStandingSchema.safeParse(error.details);
  return told.success ? told.data : null;
}
