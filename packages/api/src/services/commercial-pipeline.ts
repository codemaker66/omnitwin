import { and, eq, inArray, isNull, sql, type SQL } from "drizzle-orm";
import { OPPORTUNITY_STAGES, type OpportunityStage, type QuoteStatus } from "@omnitwin/types";
import { opportunities, opportunityStatusHistory } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { outerColumn } from "../utils/outer-column.js";
import { outsideTestVenues } from "./test-venue.js";

// ---------------------------------------------------------------------------
// Pipeline value — ONE definition, shared by every surface that shows it.
//
// Two surfaces used to answer "what is the pipeline worth?" differently:
// the Pipeline tab summed `opportunities.estimated_value_minor` over the rows
// it happened to have fetched, while Executive Analytics summed
// `quotes.total_minor`. They disagreed by construction, and neither number
// survived pagination. Both now call the function below.
//
// Open stages only. A won deal is revenue, a lost or archived one is history;
// neither is pipeline. Soft-deleted rows never count.
// ---------------------------------------------------------------------------

const CLOSED_PIPELINE_STAGES: ReadonlySet<string> = new Set<OpportunityStage>(["won", "lost", "archived"]);

export const OPEN_PIPELINE_STAGES: readonly OpportunityStage[] =
  OPPORTUNITY_STAGES.filter((stage) => !CLOSED_PIPELINE_STAGES.has(stage));

/** The currency every pipeline figure is reported in. Opportunities carry a
 *  per-row currency column, but the product is single-currency today and a
 *  mixed-currency sum would be a lie dressed as a total; when multi-currency
 *  arrives this must become a per-currency breakdown rather than a cast. */
export const PIPELINE_VALUE_CURRENCY = "GBP";

/** A quote still standing for its deal or proposal: one superseded by a
 *  sibling, declined or expired is kept on record, but its figures are no
 *  longer the offer. The deal panel's quote and a proposal version's quote
 *  both read this one list. */
export const LIVE_QUOTE_STATUSES: readonly QuoteStatus[] = ["draft", "issued", "accepted"];

/**
 * Whether the outer query's deal was won: won now, or archived straight from
 * won. Archive is the only move a won deal offers and it cannot be undone, so
 * a deal filed away after it was won is still a win. An archived deal's
 * outcome is the stage its newest move into archived came from, as an
 * archived proposal's answer is read (routes/revenue-analytics.ts and
 * routes/proposals.ts presentedStatus). One a platform admin moved out of won
 * before it was archived is not counted. Nor is an archived deal with no move
 * into archived on record (one imported or written outside the desk): the
 * record shows no win, as an archived proposal with no move on record reads
 * as not accepted. The answer is always true or false, never SQL's null.
 */
export function dealWasWonSql(): SQL<boolean> {
  return sql<boolean>`COALESCE((${outerColumn(opportunities.stage)} = 'won' OR (${outerColumn(opportunities.stage)} = 'archived' AND (
    SELECT ${sql.identifier(opportunityStatusHistory.fromStage.name)} FROM ${opportunityStatusHistory}
    WHERE ${sql.identifier(opportunityStatusHistory.opportunityId.name)} = ${outerColumn(opportunities.id)}
      AND ${sql.identifier(opportunityStatusHistory.toStage.name)} = 'archived'
    ORDER BY ${sql.identifier(opportunityStatusHistory.createdAt.name)} DESC LIMIT 1) = 'won')), false)`;
}

/**
 * Sum of the estimated value of every OPEN opportunity, in minor units.
 * `venueId === null` means platform-wide (platform admins only — callers are
 * responsible for having resolved authority before asking), and a test venue's
 * made-up deals are not part of that.
 */
export async function loadPipelineValueMinor(db: Database, venueId: string | null): Promise<number> {
  const conditions = [
    isNull(opportunities.deletedAt),
    inArray(opportunities.stage, [...OPEN_PIPELINE_STAGES]),
    // The total is labelled pounds: a deal held in another currency is never added to it.
    eq(opportunities.currency, PIPELINE_VALUE_CURRENCY),
    venueId === null ? outsideTestVenues(opportunities.venueId) : eq(opportunities.venueId, venueId),
  ];

  // sum() of an integer column is a bigint. Read it whole and map it to a
  // number: a pipeline is many amounts, so the total is bounded by exact
  // integer precision (AggregateMinorUnitAmountSchema), not by a 32-bit cast
  // that fails past £21,474,836.47.
  const [row] = await db
    .select({ total: sql<number>`coalesce(sum(${opportunities.estimatedValueMinor}), 0)`.mapWith(Number) })
    .from(opportunities)
    .where(and(...conditions));

  return row?.total ?? 0;
}
