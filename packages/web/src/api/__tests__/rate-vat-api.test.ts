import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { _resetTokenGetterForTests } from "../auth-bridge.js";
import { api } from "../client.js";
import { estimatePrice, listPricingRules, PricingRuleResponseSchema } from "../pricing.js";
import { getPricingDesk } from "../pricing-desk.js";

// ---------------------------------------------------------------------------
// The VAT of a price as an API says it: this release's, one from before it,
// and a later one that knows an answer this page does not. The list is read
// with each of them; what is not known is "not said", never "as usual".
// ---------------------------------------------------------------------------

const fetchMock = vi.fn();
const answer = (data: unknown): void => { fetchMock.mockResolvedValue(new Response(JSON.stringify({ data }), { status: 200 })); };
const rate = (over: Readonly<Record<string, unknown>> = {}): Record<string, unknown> => ({
  id: "bbbbbbbb-0000-4000-8000-000000000001", venueId: "v1", spaceId: null, name: "Tea", type: "flat_rate", amount: "10.00", currency: "GBP",
  minHours: null, minGuests: null, tiers: null, dayOfWeekModifiers: null, seasonalModifiers: null, appliesFrom: null, appliesUntil: null, isActive: true, validFrom: null, validTo: null,
  createdAt: "2026-01-05T10:00:00.000Z", updatedAt: "2026-01-05T10:00:00.000Z", deletedAt: null, history: [], ...over,
});
const desk = (over: Readonly<Record<string, unknown>>, own: Readonly<Record<string, unknown>>): Record<string, unknown> => ({
  venue: { id: "v1", name: "Trades Hall", timezone: "Europe/London" }, rooms: [], rules: [rate(own)], retired: [], setters: [], canSetPrices: true, ...over,
});

beforeEach(() => { fetchMock.mockReset(); vi.stubGlobal("fetch", fetchMock); _resetTokenGetterForTests(); });
afterEach(() => { vi.unstubAllGlobals(); });

describe("the VAT of a price, as the API says it", () => {
  it.each([
    { from: "this release", vat: { vat: { basis: "added", usualTreatment: "reduced" } }, own: { vatTreatment: "exempt" }, reads: [{ basis: "added", usualTreatment: "reduced" }, "exempt"] },
    { from: "this release, where the venue has not said", vat: { vat: null }, own: { vatTreatment: null }, reads: [null, null] },
    { from: "a release from before", vat: {}, own: {}, reads: [undefined, undefined] },
    { from: "a later release with a VAT this page does not know", vat: { vat: { basis: "included", usualTreatment: "standard" } }, own: { vatTreatment: "island" }, reads: [{ basis: "included", usualTreatment: "standard" }, undefined] },
    { from: "a later release with a way of writing prices this page does not know", vat: { vat: { basis: "mixed" } }, own: { vatTreatment: "zero" }, reads: [undefined, "zero"] },
  ])("is read from $from, and the list with it", async ({ vat, own, reads }) => {
    answer(desk(vat, own));
    const read = await getPricingDesk("v1");
    expect(read.rules.map(({ name }) => name)).toEqual(["Tea"]);
    expect([read.vat, read.rules[0]?.vatTreatment]).toEqual(reads);
  });

  it("is on a price for the composer only where the API says that it is not the usual", async () => {
    answer([rate({ vatTreatment: "zero", otherVat: "zero" }), rate({ vatTreatment: "standard" })]);
    expect((await listPricingRules("v1")).map(({ otherVat }) => otherVat)).toEqual(["zero", undefined]);
  });

  it("is told with the composer's prices, for an occasion with everything at one rate, and a page or an API from before goes on without it", async () => {
    const vat = { basis: "included", usualTreatment: "standard", wholeBookingOccasions: ["wedding"] };
    const answers = (beside: object): void => { fetchMock.mockImplementation(() => Promise.resolve(new Response(JSON.stringify({ ...beside, data: [rate()] }), { status: 200 }))); };
    for (const [beside, reads] of [[{ vat }, vat], [{ vat: null }, null], [{}, undefined], [{ vat: { basis: "mixed" } }, undefined]] as const) {
      answers(beside);
      const prices = await listPricingRules("v1");
      expect([prices.map(({ name }) => name), prices.vat]).toEqual([["Tea"], reads]);
    }
    answers({ vat });
    // How a page from before reads it.
    expect(await api.get("/venues/v1/pricing", z.array(PricingRuleResponseSchema))).toHaveLength(1);
  });

  it("is said of an estimate only where the API says it, and an estimate without it still reads", async () => {
    const estimate = { lineItems: [], subtotal: 0, modifiers: [], total: 0, currency: "GBP" };
    const asked = { spaceId: "s1", eventDate: "2027-06-05", startTime: "19:00", endTime: "23:00", guestCount: 1 };
    answer({ ...estimate, vatBasis: "added" });
    expect((await estimatePrice("v1", asked)).vatBasis).toBe("added");
    answer(estimate);
    expect((await estimatePrice("v1", asked)).vatBasis).toBeUndefined();
  });
});
