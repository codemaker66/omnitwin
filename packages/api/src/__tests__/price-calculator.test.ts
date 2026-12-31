import { describe, it, expect } from "vitest";
import { PriceEstimateResponseSchema } from "@omnitwin/types";
import {
  applicableRules,
  calculatePrice,
  computeHours,
  getDayOfWeek,
  getMonth,
  ruleWindow,
  windowHolds,
  type PricingRuleInput,
} from "../services/price-calculator.js";

// ---------------------------------------------------------------------------
// Helper: make a rule
// ---------------------------------------------------------------------------

function makeRule(overrides: Partial<PricingRuleInput> & Pick<PricingRuleInput, "name" | "type" | "amount">): PricingRuleInput {
  return {
    currency: "GBP",
    minHours: null,
    minGuests: null,
    tiers: null,
    dayOfWeekModifiers: null,
    seasonalModifiers: null,
    validFrom: null,
    validTo: null,
    isActive: true,
    spaceId: null,
    appliesFrom: null,
    appliesUntil: null,
    ...overrides,
  };
}

const SPACE_ID = "s1";

// ---------------------------------------------------------------------------
// computeHours
// ---------------------------------------------------------------------------

describe("computeHours", () => {
  it("calculates 4 hours", () => { expect(computeHours("10:00", "14:00")).toBe(4); });
  it("calculates 8 hours", () => { expect(computeHours("09:00", "17:00")).toBe(8); });
  it("returns 0 for same time", () => { expect(computeHours("10:00", "10:00")).toBe(0); });
});

// ---------------------------------------------------------------------------
// getDayOfWeek / getMonth
// ---------------------------------------------------------------------------

describe("date helpers", () => {
  it("getDayOfWeek returns saturday for 2026-03-21", () => { expect(getDayOfWeek("2026-03-21")).toBe("saturday"); });
  it("getMonth returns december for 2026-12-25", () => { expect(getMonth("2026-12-25")).toBe("december"); });
  it("getMonth returns march for 2026-03-15", () => { expect(getMonth("2026-03-15")).toBe("march"); });
});

// ---------------------------------------------------------------------------
// calculatePrice
// ---------------------------------------------------------------------------

describe("calculatePrice", () => {
  it("flat rate calculation", () => {
    const result = calculatePrice({
      rules: [makeRule({ name: "Venue Hire", type: "flat_rate", amount: 500 })],
      spaceId: SPACE_ID, eventDate: "2026-06-15", startTime: "10:00", endTime: "18:00", guestCount: 100,
    });
    expect(result.lineItems).toHaveLength(1);
    expect(result.subtotal).toBe(500);
    expect(result.total).toBe(500);
  });

  it("per hour calculation (4 hours)", () => {
    const result = calculatePrice({
      rules: [makeRule({ name: "Hourly Rate", type: "per_hour", amount: 100 })],
      spaceId: SPACE_ID, eventDate: "2026-06-15", startTime: "10:00", endTime: "14:00", guestCount: 50,
    });
    expect(result.subtotal).toBe(400);
  });

  it("per hour with minimum hours", () => {
    const result = calculatePrice({
      rules: [makeRule({ name: "Hourly Rate", type: "per_hour", amount: 100, minHours: 6 })],
      spaceId: SPACE_ID, eventDate: "2026-06-15", startTime: "10:00", endTime: "12:00", guestCount: 50,
    });
    // 2 actual hours, but min 6 → bills 6 hours
    expect(result.subtotal).toBe(600);
  });

  it("per head calculation (200 guests)", () => {
    const result = calculatePrice({
      rules: [makeRule({ name: "Per Guest", type: "per_head", amount: 15 })],
      spaceId: SPACE_ID, eventDate: "2026-06-15", startTime: "10:00", endTime: "18:00", guestCount: 200,
    });
    expect(result.subtotal).toBe(3000);
  });

  it("tiered pricing selects correct tier", () => {
    const tiers = [{ upTo: 50, amount: 500 }, { upTo: 100, amount: 800 }, { upTo: 200, amount: 1200 }];
    const result = calculatePrice({
      rules: [makeRule({ name: "Tiered", type: "tiered", amount: 0, tiers })],
      spaceId: SPACE_ID, eventDate: "2026-06-15", startTime: "10:00", endTime: "18:00", guestCount: 75,
    });
    expect(result.subtotal).toBe(800);
  });

  it("tiered pricing uses highest tier when guest count exceeds all", () => {
    const tiers = [{ upTo: 50, amount: 500 }, { upTo: 100, amount: 800 }];
    const result = calculatePrice({
      rules: [makeRule({ name: "Tiered", type: "tiered", amount: 0, tiers })],
      spaceId: SPACE_ID, eventDate: "2026-06-15", startTime: "10:00", endTime: "18:00", guestCount: 150,
    });
    expect(result.subtotal).toBe(800);
  });

  it("day-of-week modifier applies (Saturday +25%)", () => {
    const result = calculatePrice({
      rules: [makeRule({
        name: "Venue Hire", type: "flat_rate", amount: 1000,
        dayOfWeekModifiers: { saturday: 1.25 },
      })],
      spaceId: SPACE_ID, eventDate: "2026-03-21", startTime: "10:00", endTime: "18:00", guestCount: 100,
    });
    expect(result.modifiers).toHaveLength(1);
    expect(result.modifiers[0]?.multiplier).toBe(1.25);
    expect(result.total).toBe(1250);
  });

  it("seasonal modifier applies (December +30%)", () => {
    const result = calculatePrice({
      rules: [makeRule({
        name: "Venue Hire", type: "flat_rate", amount: 1000,
        seasonalModifiers: { december: 1.3 },
      })],
      spaceId: SPACE_ID, eventDate: "2026-12-15", startTime: "10:00", endTime: "18:00", guestCount: 100,
    });
    expect(result.total).toBe(1300);
  });

  it("combined modifiers (Saturday in December)", () => {
    const result = calculatePrice({
      rules: [makeRule({
        name: "Venue Hire", type: "flat_rate", amount: 1000,
        dayOfWeekModifiers: { saturday: 1.25 },
        seasonalModifiers: { december: 1.3 },
      })],
      // 2026-12-19 is a Saturday
      spaceId: SPACE_ID, eventDate: "2026-12-19", startTime: "10:00", endTime: "18:00", guestCount: 100,
    });
    expect(result.modifiers).toHaveLength(2);
    // 1000 * 1.25 * 1.3 = 1625
    expect(result.total).toBe(1625);
  });

  it("multiple rules stack as line items", () => {
    const result = calculatePrice({
      rules: [
        makeRule({ name: "Venue Hire", type: "flat_rate", amount: 500 }),
        makeRule({ name: "Per Guest", type: "per_head", amount: 10 }),
      ],
      spaceId: SPACE_ID, eventDate: "2026-06-15", startTime: "10:00", endTime: "18:00", guestCount: 100,
    });
    expect(result.lineItems).toHaveLength(2);
    expect(result.subtotal).toBe(1500);
  });

  it("no matching rules returns zero", () => {
    const result = calculatePrice({
      rules: [],
      spaceId: SPACE_ID, eventDate: "2026-06-15", startTime: "10:00", endTime: "18:00", guestCount: 100,
    });
    expect(result.lineItems).toHaveLength(0);
    expect(result.total).toBe(0);
  });

  it("inactive rules are skipped", () => {
    const result = calculatePrice({
      rules: [makeRule({ name: "Disabled", type: "flat_rate", amount: 500, isActive: false })],
      spaceId: SPACE_ID, eventDate: "2026-06-15", startTime: "10:00", endTime: "18:00", guestCount: 100,
    });
    expect(result.total).toBe(0);
  });

  it("rules for wrong space are skipped", () => {
    const result = calculatePrice({
      rules: [makeRule({ name: "Wrong Space", type: "flat_rate", amount: 500, spaceId: "other-space" })],
      spaceId: SPACE_ID, eventDate: "2026-06-15", startTime: "10:00", endTime: "18:00", guestCount: 100,
    });
    expect(result.total).toBe(0);
  });

  it("venue-wide rules (spaceId=null) apply to any space", () => {
    const result = calculatePrice({
      rules: [makeRule({ name: "Venue-wide", type: "flat_rate", amount: 500, spaceId: null })],
      spaceId: SPACE_ID, eventDate: "2026-06-15", startTime: "10:00", endTime: "18:00", guestCount: 100,
    });
    expect(result.total).toBe(500);
  });

  it("expired rules (validTo in past) are skipped", () => {
    const result = calculatePrice({
      rules: [makeRule({ name: "Expired", type: "flat_rate", amount: 500, validTo: "2020-01-01" })],
      spaceId: SPACE_ID, eventDate: "2026-06-15", startTime: "10:00", endTime: "18:00", guestCount: 100,
    });
    expect(result.total).toBe(0);
  });

  it("accumulates the subtotal in exact pence (no floating-point drift)", () => {
    const result = calculatePrice({
      rules: [
        makeRule({ name: "A", type: "flat_rate", amount: 0.1 }),
        makeRule({ name: "B", type: "flat_rate", amount: 0.1 }),
        makeRule({ name: "C", type: "flat_rate", amount: 0.1 }),
      ],
      spaceId: SPACE_ID, eventDate: "2026-06-15", startTime: "10:00", endTime: "18:00", guestCount: 100,
    });
    // A float `0.1 + 0.1 + 0.1` reduce yields 0.30000000000000004; exact pence
    // arithmetic yields precisely 0.30.
    expect(result.subtotal).toBe(0.3);
    expect(result.total).toBe(0.3);
  });

  it("rounds the raised price a head to the penny, a tie to the even penny, before it multiplies by the guests", () => {
    const result = calculatePrice({
      rules: [makeRule({
        name: "Per Guest", type: "per_head", amount: 12.5,
        dayOfWeekModifiers: { saturday: 1.25 },
      })],
      // 2026-03-21 is a Saturday.
      spaceId: SPACE_ID, eventDate: "2026-03-21", startTime: "10:00", endTime: "18:00", guestCount: 17,
    });
    expect(result.subtotal).toBe(212.5); // £12.50 × 17, before the uplift
    // £12.50 × 1.25 = 1,562.5p a head → the even penny, 1,562p → × 17 = £265.54,
    // the figure the proposal's price list gives (not £265.625 rounded once).
    expect(result.lineItems).toEqual([{ ruleName: "Per Guest", description: "17 guests × £15.62/head", amount: 265.54 }]);
    expect(result.total).toBe(265.54);
  });
});

// ---------------------------------------------------------------------------
// A day or month uplift raises its own rate's line only, as the proposal's
// price list applies it: never the other rates, and never by the order the
// rates are listed in. price-parity.test.ts holds the table both read.
// ---------------------------------------------------------------------------

describe("calculatePrice — an uplift raises its own rate only", () => {
  // Saturday 5 June 2027.
  const saturday = "2027-06-05";
  const price = (rules: PricingRuleInput[], guestCount = 120) => calculatePrice({
    rules, spaceId: SPACE_ID, eventDate: saturday, startTime: "10:00", endTime: "14:00", guestCount,
  });

  it("hall hire of £2,400 at 25% more on Saturdays and dinner at £65 a head for 120 come to £10,800", () => {
    const hire = makeRule({ name: "Hall hire", type: "flat_rate", amount: 2400, dayOfWeekModifiers: { saturday: 1.25 } });
    const dinner = makeRule({ name: "Dinner", type: "per_head", amount: 65 });
    for (const result of [price([hire, dinner]), price([dinner, hire])]) {
      expect(result.total).toBe(10_800);
      expect(result.lineItems).toContainEqual({ ruleName: "Hall hire", description: "Flat rate", amount: 3000 });
      expect(result.lineItems).toContainEqual({ ruleName: "Dinner", description: "120 guests × £65/head", amount: 7800 });
      // What the rates come to before any uplift, and the one uplift, named for its rate.
      expect(result.subtotal).toBe(10_200);
      expect(result.modifiers).toEqual([{ name: "Hall hire: saturday surcharge", multiplier: 1.25 }]);
    }
  });

  it("leaves a rate with no uplift as it is beside one that has", () => {
    const evening = makeRule({ name: "Evening", type: "flat_rate", amount: 1500, dayOfWeekModifiers: { saturday: 1.2 } });
    const cleaning = makeRule({ name: "Cleaning", type: "flat_rate", amount: 150 });
    expect(price([evening, cleaning]).total).toBe(1950);
    expect(price([cleaning, evening]).total).toBe(1950);
  });

  it("raises two rates each by its own uplift, whichever is listed first", () => {
    const hire = makeRule({ name: "Hall hire", type: "flat_rate", amount: 1000, dayOfWeekModifiers: { saturday: 1.2 } });
    const bar = makeRule({ name: "Bar", type: "flat_rate", amount: 200, dayOfWeekModifiers: { saturday: 1.5 } });
    for (const result of [price([hire, bar]), price([bar, hire])]) {
      expect(result.lineItems).toContainEqual({ ruleName: "Hall hire", description: "Flat rate", amount: 1200 });
      expect(result.lineItems).toContainEqual({ ruleName: "Bar", description: "Flat rate", amount: 300 });
      expect(result.total).toBe(1500);
      expect([...result.modifiers].sort((a, b) => a.name.localeCompare(b.name))).toEqual([
        { name: "Bar: saturday surcharge", multiplier: 1.5 },
        { name: "Hall hire: saturday surcharge", multiplier: 1.2 },
      ]);
    }
  });

  it("adds its lines up to the total, each line at what it costs on the date", () => {
    const hire = makeRule({ name: "Hall hire", type: "flat_rate", amount: 333.33, dayOfWeekModifiers: { saturday: 1.25 }, seasonalModifiers: { june: 1.1 } });
    const staff = makeRule({ name: "Staff", type: "per_hour", amount: 18.33, dayOfWeekModifiers: { saturday: 1.5 } });
    const dinner = makeRule({ name: "Dinner", type: "per_head", amount: 65.55, seasonalModifiers: { june: 1.1 } });
    const result = price([hire, staff, dinner]);
    // 33,333p × 1.375 = 45,832.875p → £458.33; 1,833p × 1.5 = 2,749.5p → 2,750p an hour; 6,555p × 1.1 = 7,210.5p → 7,210p a head.
    expect(result.lineItems).toEqual([
      { ruleName: "Hall hire", description: "Flat rate", amount: 458.33 },
      { ruleName: "Staff", description: "4h × £27.5/h", amount: 110 },
      { ruleName: "Dinner", description: "120 guests × £72.1/head", amount: 8652 },
    ]);
    expect(Math.round(result.total * 100)).toBe(45_833 + 11_000 + 865_200);
    expect(Math.round(result.subtotal * 100)).toBe(33_333 + 7_332 + 786_600);
    expect(result.modifiers).toEqual([
      { name: "Hall hire: saturday surcharge", multiplier: 1.25 },
      { name: "Hall hire: june seasonal", multiplier: 1.1 },
      { name: "Staff: saturday surcharge", multiplier: 1.5 },
      { name: "Dinner: june seasonal", multiplier: 1.1 },
    ]);
  });

  it("takes no uplift from a rate that does not hold: another room's, another date's, or outside its hours", () => {
    const hire = makeRule({ name: "Hall hire", type: "flat_rate", amount: 1000 });
    const uplift = { dayOfWeekModifiers: { saturday: 2 }, seasonalModifiers: { june: 2 } };
    const otherRoom = makeRule({ name: "Other room", type: "flat_rate", amount: 500, spaceId: "s2", ...uplift });
    const lastYear = makeRule({ name: "Last year", type: "flat_rate", amount: 500, validTo: "2026-12-31", ...uplift });
    const evening = makeRule({ name: "Evening", type: "flat_rate", amount: 500, appliesFrom: "19:00", appliesUntil: "23:00", ...uplift });
    const result = price([otherRoom, lastYear, evening, hire]);
    expect(result.lineItems).toEqual([{ ruleName: "Hall hire", description: "Flat rate", amount: 1000 }]);
    expect(result.modifiers).toEqual([]);
    expect(result.total).toBe(1000);
  });

  it("names a lower price on a day a reduction, not a surcharge", () => {
    const technician = makeRule({ name: "Technician", type: "per_hour", amount: 18.33, dayOfWeekModifiers: { tuesday: 0.8 } });
    // Tuesday 8 June 2027: 1,833p × 0.8 = 1,466.4p → 1,466p an hour, × 4 hours.
    const result = calculatePrice({
      rules: [technician], spaceId: SPACE_ID, eventDate: "2027-06-08", startTime: "10:00", endTime: "14:00", guestCount: 80,
    });
    expect(result.modifiers).toEqual([{ name: "Technician: tuesday reduction", multiplier: 0.8 }]);
    expect(result.total).toBe(58.64);
  });

  it("an uplift for another day or month, or of exactly 1, changes nothing and is not listed", () => {
    const hire = makeRule({
      name: "Hall hire", type: "flat_rate", amount: 1000,
      dayOfWeekModifiers: { sunday: 1.5, saturday: 1 }, seasonalModifiers: { december: 1.3, june: 1 },
    });
    const result = price([hire]);
    expect(result.modifiers).toEqual([]);
    expect(result.total).toBe(1000);
  });

  it("charges a rate that comes to something only once raised: 1p an hour for half an hour, doubled on Saturdays, is 1p", () => {
    const attendant = makeRule({ name: "Attendant", type: "per_hour", amount: 0.01, dayOfWeekModifiers: { saturday: 2 } });
    const halfHour = (eventDate: string) => calculatePrice({
      rules: [attendant], spaceId: SPACE_ID, eventDate, startTime: "10:00", endTime: "10:30", guestCount: 120,
    });
    const raised = halfHour(saturday);
    expect(raised.lineItems).toEqual([{ ruleName: "Attendant", description: "0.5h × £0.02/h", amount: 0.01 }]);
    expect(raised.modifiers).toEqual([{ name: "Attendant: saturday surcharge", multiplier: 2 }]);
    expect(raised.subtotal).toBe(0);
    expect(raised.total).toBe(0.01);
    // Tuesday 8 June, no uplift: half a penny goes to the even penny, nothing, and earns no line.
    const plain = halfHour("2027-06-08");
    expect(plain.lineItems).toEqual([]);
    expect(plain.modifiers).toEqual([]);
    expect(plain.total).toBe(0);
  });

  it("a rate a dated rate has taken the place of takes its uplift with it", () => {
    const everyday = makeRule({
      name: "Evening", type: "flat_rate", amount: 1500, spaceId: SPACE_ID, appliesFrom: "10:00", appliesUntil: "14:00",
      dayOfWeekModifiers: { saturday: 1.2 },
    });
    const dated = makeRule({
      name: "Evening (5 June)", type: "flat_rate", amount: 1800, spaceId: SPACE_ID, appliesFrom: "10:00", appliesUntil: "14:00",
      validFrom: saturday, validTo: saturday,
    });
    const result = price([everyday, dated]);
    expect(result.lineItems).toEqual([{ ruleName: "Evening (5 June)", description: "Flat rate", amount: 1800 }]);
    expect(result.modifiers).toEqual([]);
    expect(result.total).toBe(1800);
  });
});

// ---------------------------------------------------------------------------
// A price the proposal's price list cannot read (ten million pounds or more:
// it reads seven figures of pounds) is offered by neither. A rate is saved at
// no more than £1,000,000, its tiers too, so only a price stored before that
// limit can be one.
// ---------------------------------------------------------------------------

describe("calculatePrice — a price the proposal's price list cannot read", () => {
  // Tuesday 8 June 2027: none of these rates carries an uplift for it.
  const price = (rules: PricingRuleInput[]) => calculatePrice({
    rules, spaceId: SPACE_ID, eventDate: "2027-06-08", startTime: "10:00", endTime: "14:00", guestCount: 80,
  });
  const cleaning = makeRule({ name: "Cleaning", type: "flat_rate", amount: 150 });

  it("charges no rate held at ten million pounds or more, by its own price or its tier's, as the list offers none", () => {
    const tiers = [{ upTo: 50, amount: 500 }, { upTo: 100, amount: 10_000_000 }];
    const result = price([
      makeRule({ name: "Room hire by size", type: "tiered", amount: 0, tiers }),
      makeRule({ name: "Old hire", type: "flat_rate", amount: 12_345_678 }),
      makeRule({ name: "Old dinner", type: "per_head", amount: 10_000_000 }),
      cleaning,
    ]);
    expect(result.lineItems).toEqual([{ ruleName: "Cleaning", description: "Flat rate", amount: 150 }]);
    expect(result.subtotal).toBe(150);
    expect(result.total).toBe(150);
  });

  it("still charges the most the list reads, £9,999,999.99", () => {
    const tiers = [{ upTo: 100, amount: 9_999_999.99 }];
    const result = price([makeRule({ name: "Room hire by size", type: "tiered", amount: 0, tiers }), cleaning]);
    expect(result.lineItems).toEqual([
      { ruleName: "Room hire by size", description: "Tiered (up to 100 guests)", amount: 9_999_999.99 },
      { ruleName: "Cleaning", description: "Flat rate", amount: 150 },
    ]);
    expect(result.total).toBe(10_000_149.99);
  });
});

// ---------------------------------------------------------------------------
// Seed data structural tests
// ---------------------------------------------------------------------------

describe("seed data — Trades Hall pricing", () => {
  it("seed file includes all 6 Trades Hall spaces", async () => {
    const fs = await import("node:fs");
    const seedCode = fs.readFileSync("src/db/seed.ts", "utf-8");
    expect(seedCode).toContain("Grand Hall");
    expect(seedCode).toContain("Saloon");
    expect(seedCode).toContain("Reception Room");
    expect(seedCode).toContain("Robert Adam Room");
    expect(seedCode).toContain("North Gallery");
    expect(seedCode).toContain("South Gallery");
  });

  it("seed file includes pricing rules from official price sheet", async () => {
    const fs = await import("node:fs");
    const seedCode = fs.readFileSync("src/db/seed.ts", "utf-8");
    // 3 time slots
    expect(seedCode).toContain("Half Day");
    expect(seedCode).toContain("Full Day");
    expect(seedCode).toContain("Evening Event");
    // Exclusive venue
    expect(seedCode).toContain("Exclusive Use of Full Venue");
    expect(seedCode).toContain("2500");
    // Key prices from the PDF
    expect(seedCode).toContain("halfDay: 550");   // Grand Hall half day, both windows
    expect(seedCode).toContain("fullDay: 900");   // Grand Hall full day
    expect(seedCode).toContain("evening: 1500");  // Grand Hall evening
    // Every slot carries its window (0089); the half day is two rules.
    expect(seedCode).toContain("appliesFrom: \"19:00\", appliesUntil: \"00:30\"");
    expect(seedCode).toContain("Half Day (14:00–18:00)");
    // Notes
    expect(seedCode).toContain("Includes Saloon");
    expect(seedCode).toContain("Only if venue already open");
    expect(seedCode).toContain("Free with Grand Hall booking");
  });

  it("seed file inserts pricingRules from schema", async () => {
    const fs = await import("node:fs");
    const seedCode = fs.readFileSync("src/db/seed.ts", "utf-8");
    expect(seedCode).toContain("pricingRules");
    expect(seedCode).toContain("db.insert(pricingRules)");
  });
});

// ---------------------------------------------------------------------------
// Windows (goal 19 S6, migration 0089): a rule that states its time of day
// applies only to a span inside it; one room's nested slots are alternatives.
// ---------------------------------------------------------------------------

describe("calculatePrice — windows", () => {
  const grandHall = [
    makeRule({ name: "Grand Hall — Half Day (09:00–13:00)", type: "flat_rate", amount: 550, spaceId: SPACE_ID, appliesFrom: "09:00", appliesUntil: "13:00" }),
    makeRule({ name: "Grand Hall — Half Day (14:00–18:00)", type: "flat_rate", amount: 550, spaceId: SPACE_ID, appliesFrom: "14:00", appliesUntil: "18:00" }),
    makeRule({ name: "Grand Hall — Full Day (09:00–17:30)", type: "flat_rate", amount: 900, spaceId: SPACE_ID, appliesFrom: "09:00", appliesUntil: "17:30" }),
    makeRule({ name: "Grand Hall — Evening Event (19:00–00:30)", type: "flat_rate", amount: 1500, spaceId: SPACE_ID, appliesFrom: "19:00", appliesUntil: "00:30" }),
  ];
  const estimate = (startTime: string, endTime: string, rules: readonly PricingRuleInput[] = grandHall) =>
    calculatePrice({ rules, spaceId: SPACE_ID, eventDate: "2026-10-24", startTime, endTime, guestCount: 80 });

  it("prices an evening as the evening slot alone, not every slot stacked", () => {
    const result = estimate("19:00", "23:00");
    expect(result.lineItems.map((item) => item.ruleName)).toEqual(["Grand Hall — Evening Event (19:00–00:30)"]);
    expect(result.total).toBe(1500);
  });

  it("a morning inside both the half day and the full day pays the half day: the narrowest slot of the room", () => {
    const result = estimate("10:00", "12:00");
    expect(result.lineItems.map((item) => item.ruleName)).toEqual(["Grand Hall — Half Day (09:00–13:00)"]);
    expect(result.total).toBe(550);
  });

  it("a span across both half days pays the full day", () => {
    expect(estimate("10:00", "16:00").lineItems.map((item) => item.ruleName)).toEqual(["Grand Hall — Full Day (09:00–17:30)"]);
    expect(estimate("09:00", "17:30").total).toBe(900);
  });

  it("a span no slot holds earns no slot line", () => {
    expect(estimate("10:00", "22:00").lineItems).toEqual([]);
    expect(estimate("18:00", "20:00").total).toBe(0);
  });

  it("a window that runs past midnight holds a span either side of it", () => {
    expect(estimate("23:00", "23:59").total).toBe(1500);
    expect(estimate("00:00", "00:30").total).toBe(1500);
    expect(estimate("00:00", "00:31").total).toBe(0);
    expect(estimate("18:59", "22:00").total).toBe(0);
  });

  it("a rule with no window applies at any time, as every rule did before", () => {
    const venueWide = makeRule({ name: "Exclusive Use of Full Venue", type: "flat_rate", amount: 2500 });
    const result = estimate("19:00", "23:00", [...grandHall, venueWide]);
    expect(result.lineItems.map((item) => item.ruleName)).toEqual(["Grand Hall — Evening Event (19:00–00:30)", "Exclusive Use of Full Venue"]);
    expect(result.total).toBe(4000);
  });

  it("another room's slot and a venue-wide windowed rule are not alternatives of this room's slot", () => {
    const security = makeRule({ name: "Evening security (19:00–00:30)", type: "per_hour", amount: 30, appliesFrom: "19:00", appliesUntil: "00:30" });
    const otherRoom = makeRule({ name: "Saloon — Evening Event (19:00–00:30)", type: "flat_rate", amount: 500, spaceId: "s2", appliesFrom: "19:00", appliesUntil: "00:30" });
    const result = estimate("19:00", "23:00", [...grandHall, security, otherRoom]);
    expect(result.lineItems.map((item) => item.ruleName)).toEqual(["Grand Hall — Evening Event (19:00–00:30)", "Evening security (19:00–00:30)"]);
    expect(result.total).toBe(1500 + 120);
  });

  // Release audit dash-ops-1: windowed rules are alternatives only within one
  // room and one way of charging, so a narrower per-head or per-hour window
  // no longer drops the room hire from the estimate.
  it("a drinks package at £10 a head from 19:00 to 21:00 is charged as well as the evening's hire", () => {
    const drinks = makeRule({ name: "Grand Hall — Drinks reception (19:00–21:00)", type: "per_head", amount: 10, spaceId: SPACE_ID, appliesFrom: "19:00", appliesUntil: "21:00" });
    const result = estimate("19:00", "21:00", [...grandHall, drinks]);
    expect(result.lineItems.map((item) => item.ruleName)).toEqual([
      "Grand Hall — Evening Event (19:00–00:30)", "Grand Hall — Drinks reception (19:00–21:00)",
    ]);
    expect(result.total).toBe(1500 + 800);
  });

  it("a lunch at £10 a head inside the full day is charged as well as the full day", () => {
    const lunch = makeRule({ name: "Grand Hall — Lunch (12:00–14:00)", type: "per_head", amount: 10, spaceId: SPACE_ID, appliesFrom: "12:00", appliesUntil: "14:00" });
    const result = estimate("12:00", "14:00", [...grandHall, lunch]);
    // The half days do not hold 12:00–14:00, so the full day is the hire.
    expect(result.lineItems.map((item) => item.ruleName)).toEqual([
      "Grand Hall — Full Day (09:00–17:30)", "Grand Hall — Lunch (12:00–14:00)",
    ]);
    expect(result.total).toBe(900 + 800);
  });

  it("a per-hour attendant from 19:00 to 21:00 is charged as well as the evening's hire", () => {
    const attendant = makeRule({ name: "Grand Hall — Cloakroom attendant (19:00–21:00)", type: "per_hour", amount: 25, spaceId: SPACE_ID, appliesFrom: "19:00", appliesUntil: "21:00" });
    expect(estimate("19:00", "21:00", [...grandHall, attendant]).total).toBe(1500 + 50);
  });

  it("two per-head packages of one room are still alternatives: the narrower applies", () => {
    const dinner = makeRule({ name: "Grand Hall — Dinner (18:00–23:00)", type: "per_head", amount: 50, spaceId: SPACE_ID, appliesFrom: "18:00", appliesUntil: "23:00" });
    const drinks = makeRule({ name: "Grand Hall — Drinks reception (19:00–21:00)", type: "per_head", amount: 10, spaceId: SPACE_ID, appliesFrom: "19:00", appliesUntil: "21:00" });
    const result = estimate("19:00", "21:00", [...grandHall, dinner, drinks]);
    expect(result.lineItems.map((item) => item.ruleName)).toEqual([
      "Grand Hall — Evening Event (19:00–00:30)", "Grand Hall — Drinks reception (19:00–21:00)",
    ]);
  });

  it("two rules of one room with the same narrowest window both apply: they are not alternatives", () => {
    const cleaning = makeRule({ name: "Grand Hall — Evening clean (19:00–00:30)", type: "flat_rate", amount: 80, spaceId: SPACE_ID, appliesFrom: "19:00", appliesUntil: "00:30" });
    expect(estimate("19:00", "23:00", [...grandHall, cleaning]).total).toBe(1580);
  });

  it("the seeded Grand Hall evening prices at £1,500: the evening slot, with the exclusive-use rule switched off (Blake, 16 October 2026)", () => {
    const exclusiveOff = makeRule({ name: "Exclusive Use of Full Venue", type: "flat_rate", amount: 2500, isActive: false });
    const result = estimate("19:00", "23:00", [...grandHall, exclusiveOff]);
    expect(result.lineItems).toEqual([{ ruleName: "Grand Hall — Evening Event (19:00–00:30)", description: "Flat rate", amount: 1500 }]);
    expect(result.total).toBe(1500);
  });

  it("a rate for particular dates is charged instead of the everyday rate on those dates, not as well", () => {
    const special = makeRule({
      name: "Grand Hall — Evening Event (24 Oct)", type: "flat_rate", amount: 1800, spaceId: SPACE_ID,
      appliesFrom: "19:00", appliesUntil: "00:30", validFrom: "2026-10-24", validTo: "2026-10-24",
    });
    const onTheDay = estimate("19:00", "23:00", [...grandHall, special]);
    expect(onTheDay.lineItems.map((item) => item.ruleName)).toEqual(["Grand Hall — Evening Event (24 Oct)"]);
    expect(onTheDay.total).toBe(1800);
    // The next day is the everyday rate again.
    const nextDay = calculatePrice({ rules: [...grandHall, special], spaceId: SPACE_ID, eventDate: "2026-10-25", startTime: "19:00", endTime: "23:00", guestCount: 80 });
    expect(nextDay.total).toBe(1500);
    // Postgres's "19:00:00" is the same time as the form's "19:00".
    const fromDatabase = makeRule({ ...special, appliesFrom: "19:00:00", appliesUntil: "00:30:00" });
    expect(estimate("19:00", "23:00", [...grandHall, fromDatabase]).total).toBe(1800);
  });

  it("a dated rate charged another way (a price a head) is added, not swapped", () => {
    const catering = makeRule({
      name: "Grand Hall — Evening catering (24 Oct)", type: "per_head", amount: 10, spaceId: SPACE_ID,
      appliesFrom: "19:00", appliesUntil: "00:30", validFrom: "2026-10-24", validTo: "2026-10-24",
    });
    expect(estimate("19:00", "23:00", [...grandHall, catering]).total).toBe(1500 + 800);
  });

  it("the window helpers read a past-midnight window as its second day", () => {
    const evening = ruleWindow({ appliesFrom: "19:00", appliesUntil: "00:30" });
    expect(evening).toEqual({ fromMinute: 19 * 60, untilMinute: 24 * 60 + 30 });
    expect(ruleWindow({ appliesFrom: null, appliesUntil: null })).toBeNull();
    if (evening === null) throw new Error("window");
    expect(windowHolds(evening, "19:00", "00:30")).toBe(false);
    expect(windowHolds(evening, "19:00", "19:00")).toBe(false);
    expect(applicableRules(grandHall, "19:00", "23:00").map((rule) => rule.amount)).toEqual([1500]);
  });
});

// ---------------------------------------------------------------------------
// One currency. An estimate is a pound figure, as the proposal's price list
// is: a rate held in another currency is never added to it and never names
// it, whatever the order the rates arrive in. The estimate says which rates
// it left out.
// ---------------------------------------------------------------------------

describe("calculatePrice — one currency", () => {
  const OTHER_ROOM = "s2";
  const saturday = "2026-10-24";
  const price = (rules: PricingRuleInput[], guestCount = 10) => calculatePrice({
    rules, spaceId: SPACE_ID, eventDate: saturday, startTime: "19:00", endTime: "23:00", guestCount,
  });
  const bothOrders = (rules: PricingRuleInput[]) => [price(rules), price([...rules].reverse())];

  it("takes its currency from no other room's rate, in either order", () => {
    const otherRoomsEuroRate = makeRule({ name: "Saloon hire", type: "flat_rate", amount: 900, currency: "EUR", spaceId: OTHER_ROOM });
    const hire = makeRule({ name: "Hall hire", type: "flat_rate", amount: 500, spaceId: SPACE_ID });
    for (const result of bothOrders([otherRoomsEuroRate, hire])) {
      expect(result.currency).toBe("GBP");
      expect(result.total).toBe(500);
      // Another room's rate was never this room's to charge, so it is not "left out".
      expect(result.otherCurrencyRates).toEqual([]);
    }
  });

  it("never adds a rate in another currency to a pound figure, in either order, and names it", () => {
    const hire = makeRule({ name: "Hall hire", type: "flat_rate", amount: 100, spaceId: SPACE_ID });
    const euroDinner = makeRule({ name: "Dinner", type: "per_head", amount: 50, currency: "EUR", spaceId: SPACE_ID });
    for (const result of bothOrders([hire, euroDinner])) {
      expect(result.currency).toBe("GBP");
      expect(result.lineItems).toEqual([{ ruleName: "Hall hire", description: "Flat rate", amount: 100 }]);
      expect(result.subtotal).toBe(100);
      expect(result.total).toBe(100);
      expect(result.otherCurrencyRates).toEqual([{ ruleName: "Dinner", currency: "EUR" }]);
    }
  });

  it("takes no day or month uplift from a rate it does not charge", () => {
    const hire = makeRule({ name: "Hall hire", type: "flat_rate", amount: 100, spaceId: SPACE_ID });
    const euroDinner = makeRule({
      name: "Dinner", type: "per_head", amount: 50, currency: "EUR", spaceId: SPACE_ID,
      dayOfWeekModifiers: { saturday: 1.5 }, seasonalModifiers: { october: 2 },
    });
    for (const result of bothOrders([hire, euroDinner])) {
      expect(result.modifiers).toEqual([]);
      expect(result.total).toBe(100);
    }
  });

  it("is a pound figure of nothing when every rate that holds is in another currency", () => {
    const euroHire = makeRule({ name: "Hall hire", type: "flat_rate", amount: 100, currency: "EUR", spaceId: SPACE_ID });
    const result = price([euroHire]);
    expect(result).toEqual({
      lineItems: [], subtotal: 0, modifiers: [], total: 0, currency: "GBP",
      otherCurrencyRates: [{ ruleName: "Hall hire", currency: "EUR" }],
    });
  });

  it("lets a dated rate in another currency still take the everyday rate's place, as the price list does, and charges neither", () => {
    const everyday = makeRule({
      name: "Hall — Evening", type: "flat_rate", amount: 1500, spaceId: SPACE_ID, appliesFrom: "19:00", appliesUntil: "00:30",
    });
    const euroDated = makeRule({
      name: "Hall — Evening (24 Oct)", type: "flat_rate", amount: 1800, currency: "EUR", spaceId: SPACE_ID,
      appliesFrom: "19:00", appliesUntil: "00:30", validFrom: saturday, validTo: saturday,
    });
    for (const result of bothOrders([everyday, euroDated])) {
      expect(result.lineItems).toEqual([]);
      expect(result.total).toBe(0);
      expect(result.otherCurrencyRates).toEqual([{ ruleName: "Hall — Evening (24 Oct)", currency: "EUR" }]);
    }
  });

  it("says nothing was left out when every rate is in pounds", () => {
    const hire = makeRule({ name: "Hall hire", type: "flat_rate", amount: 100, spaceId: SPACE_ID });
    expect(price([hire]).otherCurrencyRates).toEqual([]);
    expect(price([]).currency).toBe("GBP");
  });

  it("answers the shared estimate contract, whose figures are in pounds only, with nothing lost in the reading", () => {
    const hire = makeRule({ name: "Hall hire", type: "flat_rate", amount: 100, spaceId: SPACE_ID });
    const euroDinner = makeRule({ name: "Dinner", type: "per_head", amount: 50, currency: "EUR", spaceId: SPACE_ID });
    for (const result of bothOrders([euroDinner, hire])) {
      expect(PriceEstimateResponseSchema.parse(result)).toEqual(result);
    }
  });
});

// ---------------------------------------------------------------------------
// Estimate endpoint wiring
// ---------------------------------------------------------------------------

describe("pricing-rules route — estimate endpoint", () => {
  it("pricing-rules.ts imports and uses calculatePrice", async () => {
    const fs = await import("node:fs");
    const routeCode = fs.readFileSync("src/routes/pricing-rules.ts", "utf-8");
    expect(routeCode).toContain("calculatePrice");
    expect(routeCode).toContain("estimate");
    expect(routeCode).toContain("EstimateBody");
  });
});
