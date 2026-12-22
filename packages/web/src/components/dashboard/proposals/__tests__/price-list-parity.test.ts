import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { PricingTypeSchema } from "@omnitwin/types";
import type { PricingRule } from "../../../../api/pricing.js";
import { parsePoundsToMinor } from "../../../../lib/money-input.js";
import { priceEntry } from "../price-list-format.js";

// ---------------------------------------------------------------------------
// A price is one figure. Add from price list prices a rate for the event and
// adds it to the quote as a line: a quantity and a unit price. The venue's own
// estimate (the planner's and the enquiry desk's) prices the same rates for
// the same event, so the two must come to the same pence.
//
// One table holds the cases and the pence each must give
// (packages/api/src/__tests__/fixtures/price-parity-cases.json). This file
// prices it with the price list; the API's price-parity.test.ts prices the
// same file with the estimate. Two readers of one table, so neither can
// drift from the other.
// ---------------------------------------------------------------------------

const Adjustments = z.record(z.string(), z.number().positive()).nullable();

const ParityTable = z.object({
  about: z.string().min(1),
  cases: z.array(z.object({
    name: z.string().min(1),
    eventDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/u),
    guests: z.number().int().positive(),
    hours: z.number().int().positive().max(13),
    rates: z.array(z.object({
      name: z.string().min(1),
      type: PricingTypeSchema,
      /** As the API serves a rate's amount: pounds and pence, in text. */
      amount: z.string().regex(/^\d+\.\d{2}$/u),
      minHours: z.number().int().positive().nullable(),
      minGuests: z.number().int().positive().nullable(),
      tiers: z.array(z.object({ upTo: z.number().positive(), amount: z.number().nonnegative() }).strict()).nullable(),
      dayOfWeekModifiers: Adjustments,
      seasonalModifiers: Adjustments,
      linePence: z.number().int().nonnegative(),
    }).strict()).min(1),
    totalPence: z.number().int().nonnegative(),
  }).strict()).min(1),
}).strict();

type ParityCase = z.infer<typeof ParityTable>["cases"][number];
type ParityRate = ParityCase["rates"][number];

const table = ParityTable.parse(JSON.parse(readFileSync(
  resolve(import.meta.dirname, "../../../../../../api/src/__tests__/fixtures/price-parity-cases.json"), "utf8",
)));

const VENUE = "00000000-0000-4000-8000-000000000001";

/** A rate as the API serves it to the composer. */
function ruleOf(rate: ParityRate, index: number): PricingRule {
  return {
    id: `00000000-0000-4000-8000-0000000000${String(index + 10)}`, venueId: VENUE, spaceId: null,
    name: rate.name, type: rate.type, amount: rate.amount, currency: "GBP",
    minHours: rate.minHours, minGuests: rate.minGuests, tiers: rate.tiers,
    dayOfWeekModifiers: rate.dayOfWeekModifiers, seasonalModifiers: rate.seasonalModifiers,
    isActive: true, validFrom: null, validTo: null,
  };
}

/** What the rate's quote line comes to: its quantity times its unit price,
 *  whole pence both, as the quote adds a line up. */
function quoteLinePence(rate: ParityRate, index: number, row: ParityCase): number {
  const priced = priceEntry(ruleOf(rate, index), { spaceId: null, eventDate: row.eventDate, guestCount: row.guests });
  if (!priced.offered) throw new Error(`${rate.name} is not offered: ${priced.why}`);
  const unit = parsePoundsToMinor(priced.offer.line.pounds);
  if (unit === null) throw new Error(`${rate.name} has no readable unit price: ${priced.offer.line.pounds}`);
  // The proposal holds no times, so the booker gives the hours: the event's
  // here, and never fewer than the least the rate charges for.
  const quantity = rate.type === "per_hour" ? Math.max(row.hours, rate.minHours ?? 0) : Number(priced.offer.line.quantity);
  if (!Number.isInteger(quantity) || quantity < 1) throw new Error(`${rate.name} has no whole quantity: ${String(quantity)}`);
  return unit * quantity;
}

describe("the proposal's price list gives the venue's estimate's figure, to the penny", () => {
  it.each(table.cases.map((row) => [row.name, row] as const))("%s", (_name, row) => {
    const lines = row.rates.map((rate, index) => [rate.name, quoteLinePence(rate, index, row)] as const);
    expect(Object.fromEntries(lines)).toEqual(Object.fromEntries(row.rates.map((rate) => [rate.name, rate.linePence])));
    expect(lines.reduce((sum, [, linePence]) => sum + linePence, 0)).toBe(row.totalPence);
  });
});
