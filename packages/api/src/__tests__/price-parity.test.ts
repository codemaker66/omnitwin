import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { PricingTypeSchema } from "@omnitwin/types";
import { calculatePrice, type PricingRuleInput } from "../services/price-calculator.js";

// ---------------------------------------------------------------------------
// A price is one figure. The estimate the planner and the enquiry desk show
// and the proposal's price list price the same rates for the same event, so
// they must come to the same pence: a day or month uplift raises its own
// rate's line only, and the unit price is rounded before it is multiplied.
//
// One table holds the cases and the pence each must give
// (fixtures/price-parity-cases.json). This file prices it with the estimate;
// the web's price-list-parity.test.ts prices the same file with the price
// list. Two readers of one table, so neither can drift from the other.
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

const table = ParityTable.parse(JSON.parse(readFileSync(new URL("./fixtures/price-parity-cases.json", import.meta.url), "utf8")));

const ROOM = "11111111-1111-4111-8111-111111111111";

/** A rate as the estimate routes hand it to the calculator. */
function ruleOf(rate: ParityRate): PricingRuleInput {
  return {
    name: rate.name, type: rate.type, amount: parseFloat(rate.amount), currency: "GBP",
    minHours: rate.minHours, minGuests: rate.minGuests, tiers: rate.tiers,
    dayOfWeekModifiers: rate.dayOfWeekModifiers, seasonalModifiers: rate.seasonalModifiers,
    validFrom: null, validTo: null, isActive: true, spaceId: null, appliesFrom: null, appliesUntil: null,
  };
}

function everyOrder<T>(items: readonly T[]): T[][] {
  if (items.length <= 1) return [[...items]];
  return items.flatMap((item, index) => everyOrder([...items.slice(0, index), ...items.slice(index + 1)]).map((rest) => [item, ...rest]));
}

const pence = (pounds: number): number => Math.round(pounds * 100);

describe("the venue's estimate gives the price list's figure, to the penny", () => {
  it("reads a table whose totals are the sums of their lines, with every kind of charge in it", () => {
    for (const row of table.cases) {
      expect(row.rates.reduce((sum, rate) => sum + rate.linePence, 0), row.name).toBe(row.totalPence);
    }
    const kinds = new Set(table.cases.flatMap((row) => row.rates.map((rate) => rate.type)));
    expect([...kinds].sort()).toEqual(["flat_rate", "per_head", "per_hour", "tiered"]);
  });

  it.each(table.cases.map((row) => [row.name, row] as const))("%s", (_name, row) => {
    const expected = Object.fromEntries(row.rates.map((rate) => [rate.name, rate.linePence]));
    // The figure is the same whichever rate is listed first.
    for (const rules of everyOrder(row.rates.map(ruleOf))) {
      const estimate = calculatePrice({
        rules, spaceId: ROOM, eventDate: row.eventDate,
        startTime: "10:00", endTime: `${String(10 + row.hours)}:00`, guestCount: row.guests,
      });
      expect(Object.fromEntries(estimate.lineItems.map((line) => [line.ruleName, pence(line.amount)]))).toEqual(expected);
      expect(pence(estimate.total)).toBe(row.totalPence);
      expect(estimate.currency).toBe("GBP");
    }
  });
});
