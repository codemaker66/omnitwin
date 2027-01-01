import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { whyRateCannotReplace, type RateReplaces, type RateReplacesRefusal, type RateSpecificityFields } from "@omnitwin/types";
import { pricingRules } from "../db/schema.js";
import type { Database } from "../db/client.js";

// ---------------------------------------------------------------------------
// What a rate for particular dates takes the place of (T-947): how it is kept,
// how the API says it, and which charge it may name.
//
// It is kept in two columns, `replaces_kind` and `replaces_rule_id`, and said
// everywhere else as one value (@omnitwin/types RateReplaces). This file is the
// one place that turns one into the other, so the two columns are never
// answered by the API and never read apart. Which rate stands on a date is the
// shared contract's (standingRates).
//
// A charge is held to the rule when a rate names it, and not again: it may be
// retired, or moved to another room, whatever names it. On a date on which it
// is not there the rate goes as if nobody had said, and the price list asks.
// ---------------------------------------------------------------------------

export type PricingRuleRow = typeof pricingRules.$inferSelect;
type Conn = Database | Parameters<Parameters<Database["transaction"]>[0]>[0];
type ReplacesColumns = Pick<PricingRuleRow, "replacesKind" | "replacesRuleId">;

/** What the two columns say. */
export function replacesOf(row: ReplacesColumns): RateReplaces | null {
  if (row.replacesKind === "none") return { kind: "none" };
  if (row.replacesKind === "rate" && row.replacesRuleId !== null) return { kind: "rate", ruleId: row.replacesRuleId };
  return null;
}

/** The two columns that say it. */
export function replacesColumns(replaces: RateReplaces | null): ReplacesColumns {
  return { replacesKind: replaces?.kind ?? null, replacesRuleId: replaces?.kind === "rate" ? replaces.ruleId : null };
}

export type SaidRule<T extends PricingRuleRow = PricingRuleRow> = Omit<T, keyof ReplacesColumns> & { readonly replaces: RateReplaces | null };

/** A stored rate as the API says it. */
export function saidRule<T extends PricingRuleRow>(row: T): SaidRule<T> {
  const { replacesKind, replacesRuleId, ...rest } = row;
  return { ...rest, replaces: replacesOf({ replacesKind, replacesRuleId }) };
}

/**
 * These of the venue's rates, held until the transaction ends, by their ids. A
 * retired one is not among them, and is not held. Rates are held in one order
 * whoever asks, so two people who each name the other's rate wait for each
 * other in turn and never both at once.
 */
export async function holdRates(conn: Conn, venueId: string, ids: readonly string[]): Promise<ReadonlyMap<string, PricingRuleRow>> {
  const rows = await conn.select().from(pricingRules)
    .where(and(inArray(pricingRules.id, [...new Set(ids.map((id) => id.toLowerCase()))]), eq(pricingRules.venueId, venueId), isNull(pricingRules.deletedAt)))
    .orderBy(asc(pricingRules.id))
    .for("update");
  return new Map(rows.map((row) => [row.id, row] as const));
}

/** The code of a refusal to name a charge. The words say why. */
export const RATE_CANNOT_REPLACE = "RATE_CANNOT_REPLACE";

const REFUSAL_WORDS: Readonly<Record<RateReplacesRefusal, (charge: string) => string>> = {
  itself: () => "A rate cannot take the place of itself.",
  room: (charge) => `“${charge}” is for another room, so this rate cannot take its place.`,
  time: (charge) => `“${charge}” is for another time of day, so this rate cannot take its place.`,
  charging: (charge) => `“${charge}” is charged another way, so this rate cannot take its place.`,
  dates: (charge) => `“${charge}” is not for more dates than this rate, so this rate cannot take its place.`,
  never_together: (charge) => `“${charge}” is for none of this rate's dates, so this rate cannot take its place.`,
};

/** Why this rate, as it will be kept, may not name that charge; null when it may. */
export function whyNotInItsPlace(rate: RateSpecificityFields, charge: PricingRuleRow): string | null {
  const refusal = whyRateCannotReplace(rate, charge);
  return refusal === null ? null : `${REFUSAL_WORDS[refusal](charge.name)} Nothing was saved.`;
}

/** Why a rate may not name a charge that is not on the venue's list. Another
 *  venue's is said to be no more than an id that nobody has. */
export async function whyNotOnTheList(conn: Conn, venueId: string, ruleId: string): Promise<string> {
  const [retired] = await conn.select({ name: pricingRules.name }).from(pricingRules)
    .where(and(eq(pricingRules.id, ruleId), eq(pricingRules.venueId, venueId)))
    .limit(1);
  return retired === undefined
    ? "The charge it was to take the place of is not on this price list. Nothing was saved."
    : `“${retired.name}” has been retired, so this rate cannot take its place. Nothing was saved.`;
}
