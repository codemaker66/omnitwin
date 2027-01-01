import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import type { RateReplaces } from "@omnitwin/types";
import { calculatePrice, type PricingRuleInput } from "../services/price-calculator.js";

// ---------------------------------------------------------------------------
// A dated rate takes the place of the one charge it was made for (T-947), and
// everywhere that charges by it must do so alike. One table holds price lists
// and what stands on each day (fixtures/dated-rate-lists.json), worked out
// apart from this code. This file prices it with the venue's estimate; the
// web's dated-rate-parity.test.ts prices the same table with the proposal's
// price list, a template and the Pricing desk.
// ---------------------------------------------------------------------------

const DatedLists = z.object({
  about: z.string().min(1),
  guests: z.number().int().positive(),
  lists: z.array(z.object({
    name: z.string().min(1),
    rates: z.array(z.object({
      name: z.string().min(1),
      pence: z.number().int().nonnegative(),
      per: z.enum(["booking", "head"]),
      from: z.string().nullable(),
      to: z.string().nullable(),
      /** What it says it takes the place of: a rate by its name, "none", or null where nobody has said. */
      for: z.string().nullable(),
    }).strict()).min(1),
    days: z.array(z.object({ date: z.string(), stand: z.array(z.string()), pence: z.number().int().nonnegative() }).strict()).min(1),
  }).strict()).min(1),
}).strict();
type DatedList = z.infer<typeof DatedLists>["lists"][number];
type ListedRate = DatedList["rates"][number];

const table = DatedLists.parse(JSON.parse(readFileSync(new URL("./fixtures/dated-rate-lists.json", import.meta.url), "utf8")));
const ROOM = "11111111-1111-4111-8111-111111111111";

/** A rate's id by its place on the list; one that is on no list is a rate since retired. */
const idOf = (list: DatedList, name: string): string =>
  `00000000-0000-4000-8000-0000000000${String(list.rates.findIndex((rate) => rate.name === name) + 50)}`;
const saidOf = (list: DatedList, rate: ListedRate): RateReplaces | null =>
  rate.for === null ? null : rate.for === "none" ? { kind: "none" } : { kind: "rate", ruleId: idOf(list, rate.for) };

/** A rate as the estimate routes hand it to the calculator. */
function ruleOf(list: DatedList, rate: ListedRate): PricingRuleInput {
  return {
    id: idOf(list, rate.name), replaces: saidOf(list, rate),
    name: rate.name, type: rate.per === "head" ? "per_head" : "flat_rate", amount: rate.pence / 100, currency: "GBP",
    minHours: null, minGuests: null, tiers: null, dayOfWeekModifiers: null, seasonalModifiers: null,
    validFrom: rate.from, validTo: rate.to, isActive: true, spaceId: ROOM, appliesFrom: "19:00", appliesUntil: "00:30",
  };
}

const pence = (pounds: number): number => Math.round(pounds * 100);

describe("the venue's estimate charges a dated rate as every other place does", () => {
  it.each(table.lists.map((list) => [list.name, list] as const))("%s", (_name, list) => {
    const rules = list.rates.map((rate) => ruleOf(list, rate));
    for (const day of list.days) {
      for (const listed of [rules, [...rules].reverse()]) {
        const estimate = calculatePrice({ rules: listed, spaceId: ROOM, eventDate: day.date, startTime: "19:00", endTime: "23:00", guestCount: table.guests });
        expect(estimate.lineItems.map((line) => line.ruleName).sort(), day.date).toEqual([...day.stand].sort());
        expect(pence(estimate.total), day.date).toBe(day.pence);
      }
    }
  });
});
