import { describe, expect, it } from "vitest";
import { PricingRuleResponseSchema } from "../pricing.js";

describe("what a rate from the server takes the place of", () => {
  const sent = {
    id: "bbbbbbbb-0000-4000-8000-000000000003", venueId: "v1", spaceId: null, name: "Hogmanay", type: "flat_rate", amount: "4000.00", currency: "GBP",
    minHours: null, minGuests: null, isActive: true, validFrom: "2027-12-31", validTo: "2027-12-31",
  };
  const read = (replaces: Record<string, unknown>): unknown => PricingRuleResponseSchema.parse({ ...sent, ...replaces }).replaces;

  it("is read in all three answers, and as unknown from a server that sends none, or one that cannot be read", () => {
    const named = { kind: "rate", ruleId: "bbbbbbbb-0000-4000-8000-000000000001" };
    expect(read({ replaces: named })).toEqual(named);
    expect(read({ replaces: { kind: "none" } })).toEqual({ kind: "none" });
    expect(read({ replaces: null })).toBeNull();
    expect(read({})).toBeUndefined();
    expect(read({ replaces: { kind: "several" } })).toBeUndefined();
  });
});
