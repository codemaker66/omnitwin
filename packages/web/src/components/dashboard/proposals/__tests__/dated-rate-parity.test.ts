import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import type { ProposalTemplate, RateReplaces } from "@omnitwin/types";
import type { PricingRule } from "../../../../api/pricing.js";
import type { DeskRule } from "../../../../api/pricing-desk.js";
import { parsePoundsToMinor } from "../../../../lib/money-input.js";
import { draftOf, rateStretches, readDraft } from "../../pricing/pricing-desk-format.js";
import { priceListView, type PriceListOffer } from "../price-list-format.js";
import { EMPTY_DRAFT } from "../proposals-desk-format.js";
import { applyTemplate } from "../template-format.js";

// ---------------------------------------------------------------------------
// A dated rate takes the place of the one charge it was made for (T-947), and
// everywhere that charges by it must do so alike. One table holds price lists
// and what stands on each day (packages/api/src/__tests__/fixtures/
// dated-rate-lists.json), worked out apart from this code. This file asks the
// proposal's price list, a template and the Pricing desk; the API's
// dated-rate-parity.test.ts asks the venue's estimate the same.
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

const table = DatedLists.parse(JSON.parse(readFileSync(
  resolve(import.meta.dirname, "../../../../../../api/src/__tests__/fixtures/dated-rate-lists.json"), "utf8",
)));
const VENUE = "00000000-0000-4000-8000-000000000001";
const ROOM = "00000000-0000-4000-8000-000000000011";
const ROOMS = [{ id: ROOM, venueId: VENUE, name: "Grand Hall", slug: "grand-hall", widthM: "10", lengthM: "20", heightM: "8", floorPlanOutline: [] }];

/** A rate's id by its place on the list; one that is on no list is a rate since retired. */
const idOf = (list: DatedList, name: string): string =>
  `00000000-0000-4000-8000-0000000000${String(list.rates.findIndex((rate) => rate.name === name) + 50)}`;
const saidOf = (list: DatedList, rate: ListedRate): RateReplaces | null =>
  rate.for === null ? null : rate.for === "none" ? { kind: "none" } : { kind: "rate", ruleId: idOf(list, rate.for) };

/** A rate as the API serves it. */
function ruleOf(list: DatedList, rate: ListedRate): DeskRule {
  return {
    id: idOf(list, rate.name), venueId: VENUE, spaceId: ROOM, replaces: saidOf(list, rate),
    name: rate.name, type: rate.per === "head" ? "per_head" : "flat_rate", amount: (rate.pence / 100).toFixed(2), currency: "GBP",
    minHours: null, minGuests: null, tiers: null, dayOfWeekModifiers: null, seasonalModifiers: null,
    isActive: true, validFrom: rate.from, validTo: rate.to, appliesFrom: "19:00:00", appliesUntil: "00:30:00",
    createdAt: "2027-01-05T10:00:00.000Z", updatedAt: "2027-01-05T10:00:00.000Z", deletedAt: null, history: [],
  };
}

/** What an offer comes to as the quote adds its line up: whole pence both. */
function linePence({ line, name }: PriceListOffer): number {
  const unit = parsePoundsToMinor(line.pounds);
  if (unit === null) throw new Error(`${name} has no readable unit price: ${line.pounds}`);
  return unit * Number(line.quantity);
}

function templateOf(rules: readonly PricingRule[]): ProposalTemplate {
  return {
    id: "00000000-0000-4000-8000-0000000000f1", venueId: VENUE, spaceId: ROOM, roomName: "Grand Hall", roomListed: true,
    occasion: null, name: "Every charge", message: "",
    lines: rules.map((rule) => ({ kind: "price_list", pricingRuleId: rule.id, name: rule.name, ruleType: rule.type, quantity: rule.type === "flat_rate" ? 1 : null })),
    readable: true, createdAt: "2027-01-05T10:00:00.000Z", updatedAt: "2027-01-05T10:00:00.000Z", updatedByName: "Morag Bain",
  };
}

const CASES = table.lists.map((list) => [list.name, list] as const);

describe("the proposal's price list offers what stands on the day, to the penny", () => {
  it.each(CASES)("%s", (_name, list) => {
    for (const day of list.days) {
      const view = priceListView(list.rates.map((rate) => ruleOf(list, rate)), ROOMS, { spaceId: ROOM, eventDate: day.date, guestCount: table.guests });
      const offers = [...view.first, ...view.rooms].flatMap((group) => group.offers);
      expect(offers.map((offer) => offer.name), day.date).toEqual(day.stand);
      expect(offers.reduce((sum, offer) => sum + linePence(offer), 0), day.date).toBe(day.pence);
    }
  });
});

describe("a template that holds every charge gives what stands on the day, once each", () => {
  it.each(CASES)("%s", (_name, list) => {
    const rules = list.rates.map((rate) => ruleOf(list, rate));
    for (const day of list.days) {
      const event = { spaceId: ROOM, eventDate: day.date, guestCount: table.guests, roomName: "Grand Hall", occasion: null };
      const { draft } = applyTemplate(templateOf(rules), rules, event, EMPTY_DRAFT, "replace", () => "Grand Hall");
      expect(draft.lines.map((line) => line.description).sort(), day.date).toEqual([...day.stand].sort());
    }
  });
});

describe("the Pricing desk says of each dated rate what is charged on the day", () => {
  it.each(CASES)("%s", (_name, list) => {
    const rules = list.rates.map((rate) => ruleOf(list, rate));
    for (const own of rules) {
      const reading = readDraft(draftOf(own));
      if (!reading.ok) throw new Error(reading.problem);
      const stretches = rateStretches(reading.body, rules.filter((rule) => rule !== own), own.id);
      for (const day of list.days) {
        if ((own.validFrom === null && own.validTo === null) || (own.validFrom ?? "") > day.date || (own.validTo ?? "9999-12-31") < day.date) continue;
        const [stretch, ...more] = stretches.filter(({ from, to }) => (from ?? "") <= day.date && day.date <= (to ?? "9999-12-31"));
        expect(more, `${own.name}, ${day.date}`).toEqual([]);
        expect(stretch?.givesWayTo.length === 0, `${own.name}, ${day.date}`).toBe(day.stand.includes(own.name));
        for (const rule of stretch?.takesPlaceOf ?? []) expect(day.stand, `${own.name}, ${day.date}`).not.toContain(rule.name);
        for (const rule of stretch?.givesWayTo ?? []) expect(day.stand, `${own.name}, ${day.date}`).toContain(rule.name);
      }
    }
  });
});
