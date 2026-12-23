import { describe, it, expect } from "vitest";
import {
  buildCostScenario,
  costQuantitiesFromLayout,
  coversSourceLabel,
  type CostQuantities,
  type CostRates,
} from "../cockpit-cost-model.js";
import { CATALOGUE_ITEMS, type CatalogueItem } from "../catalogue.js";
import type { PlacedItem } from "../placement.js";

function itemByCategory(category: CatalogueItem["category"]): CatalogueItem {
  const item = CATALOGUE_ITEMS.find((candidate) => candidate.category === category);
  if (item === undefined) throw new Error(`No catalogue item for category ${category}`);
  return item;
}

function place(item: CatalogueItem, n: number): PlacedItem[] {
  return Array.from({ length: n }, (_unused, index) => ({
    id: `${item.slug}-${String(index)}`,
    catalogueItemId: item.id,
    x: 0, y: 0, z: 0, rotationY: 0,
    clothed: false, clothStyle: null, tableSetting: null, groupId: null,
  }));
}

const RATES: CostRates = {
  roomHireMinor: 75000, // £750
  cateringPerCoverMinor: 4500, // £45
  furniturePerTableMinor: 800, // £8
  avPerItemMinor: 15000, // £150
  marginPercent: 10,
};

describe("buildCostScenario", () => {
  it("computes line items, subtotal, margin and total in whole pence", () => {
    const quantities: CostQuantities = { covers: 100, tables: 12, chairs: 96, avItems: 2, lightingFixtures: 0, coversSource: "guest-count" };
    const model = buildCostScenario(quantities, RATES);
    // room 75000 + catering 100*4500=450000 + furniture 12*800=9600 + av 2*15000=30000
    expect(model.lineItems).toHaveLength(4);
    expect(model.subtotalMinor).toBe(564600);
    // A 10% margin: the total is the cost ÷ 0.9, and a tenth of the total is margin.
    expect(model.totalMinor).toBe(627333); // round(564600 / 0.9) = round(627333.33)
    expect(model.marginMinor).toBe(62733); // total − subtotal
    expect(model.perCoverMinor).toBe(6273); // round(627333 / 100)
  });

  it("omits the catering line and per-cover figure when there are no covers", () => {
    const quantities: CostQuantities = { covers: 0, tables: 0, chairs: 0, avItems: 0, lightingFixtures: 0, coversSource: "none" };
    const model = buildCostScenario(quantities, RATES);
    expect(model.lineItems).toHaveLength(1); // room hire only
    expect(model.lineItems[0]?.key).toBe("room-hire");
    expect(model.perCoverMinor).toBeNull();
    expect(model.totalMinor).toBe(83333); // round(75000 / 0.9): a 10% margin, not 10% added to the cost
  });

  it("treats negative / non-finite rates as zero (never a negative line)", () => {
    const quantities: CostQuantities = { covers: 10, tables: 0, chairs: 10, avItems: 0, lightingFixtures: 0, coversSource: "placed-chairs" };
    const model = buildCostScenario(quantities, { ...RATES, roomHireMinor: -5000, cateringPerCoverMinor: 4500, marginPercent: 0 });
    const roomHire = model.lineItems.find((line) => line.key === "room-hire");
    expect(roomHire?.amountMinor).toBe(0);
    expect(model.subtotalMinor).toBe(45000); // catering only
    expect(model.marginMinor).toBe(0);
  });

  it("adds a lighting hire line from the rig fixtures", () => {
    const quantities: CostQuantities = { covers: 0, tables: 0, chairs: 0, avItems: 0, lightingFixtures: 18, coversSource: "none" };
    const model = buildCostScenario(quantities, { ...RATES, roomHireMinor: 0, marginPercent: 0, lightingPerFixtureMinor: 3500 });
    const lighting = model.lineItems.find((line) => line.key === "lighting");
    expect(lighting?.amountMinor).toBe(63000); // 18 × £35
    expect(lighting?.detail).toMatch(/18 fixtures × £35\.00/);
  });
});

describe("buildCostScenario: the margin is a share of the total, not an amount added to the cost", () => {
  const NO_LAYOUT: CostQuantities = { covers: 0, tables: 0, chairs: 0, avItems: 0, lightingFixtures: 0, coversSource: "none" };
  const hundredCovers: CostQuantities = { ...NO_LAYOUT, covers: 100, coversSource: "guest-count" };
  /** A scenario whose only cost is the room hire. */
  const atMargin = (costMinor: number, marginPercent: number, quantities: CostQuantities = NO_LAYOUT): ReturnType<typeof buildCostScenario> =>
    buildCostScenario(quantities, { ...RATES, roomHireMinor: costMinor, cateringPerCoverMinor: 0, marginPercent });

  it("prices £1,000 of cost at a 20% margin as £1,250, of which £250 is a fifth", () => {
    const model = atMargin(100000, 20);
    expect(model.subtotalMinor).toBe(100000);
    expect(model.totalMinor).toBe(125000); // not 120000, which carries a 16.7% margin
    expect(model.marginMinor).toBe(25000);
    expect((model.marginMinor ?? 0) / (model.totalMinor ?? 1)).toBe(0.2);
  });

  it("prices a 30% margin so that 30% of the total is margin", () => {
    const model = atMargin(525000, 30);
    expect(model.totalMinor).toBe(750000); // 5,250 ÷ 0.7; adding 30% to the cost gives 6,825, a 23% margin
    expect(model.marginMinor).toBe(225000);
    expect((model.marginMinor ?? 0) / (model.totalMinor ?? 1)).toBe(0.3);
  });

  it("says the margin as the difference between the total and the cost, to the penny", () => {
    for (const [costMinor, marginPercent] of [[100000, 20], [75000, 10], [564600, 10], [1, 50], [999, 33], [123457, 99]] as const) {
      const model = atMargin(costMinor, marginPercent);
      expect(model.subtotalMinor + (model.marginMinor ?? Number.NaN), `${String(costMinor)} at ${String(marginPercent)}%`).toBe(model.totalMinor);
    }
  });

  it("rounds the total to the nearest penny, half a penny upwards", () => {
    expect(atMargin(100, 10).totalMinor).toBe(111); // 111.11
    expect(atMargin(100, 30).totalMinor).toBe(143); // 142.86
    expect(atMargin(100, 12).totalMinor).toBe(114); // 113.64
    expect(atMargin(1, 92).totalMinor).toBe(13); // 12.5
    expect(atMargin(100, 50).totalMinor).toBe(200);
  });

  it("is within half a penny of cost ÷ (1 − margin) at every whole margin under 100%, and never under the cost", () => {
    const wrong: string[] = [];
    for (const costMinor of [0, 1, 7, 99, 100, 4500, 75000, 564600, 123456789]) {
      let last = costMinor;
      for (let marginPercent = 0; marginPercent <= 99; marginPercent += 1) {
        const model = atMargin(costMinor, marginPercent);
        const total = model.totalMinor;
        const row = `${String(costMinor)} at ${String(marginPercent)}%: ${String(total)}`;
        if (total === null || !Number.isSafeInteger(total) || total < costMinor || total < last) { wrong.push(row); continue; }
        // |total − cost × 100 ÷ (100 − margin)| ≤ ½, in whole numbers: 2 × |total × (100 − margin) − cost × 100| ≤ 100 − margin.
        if (2 * Math.abs(total * (100 - marginPercent) - costMinor * 100) > 100 - marginPercent) wrong.push(row);
        if (model.marginMinor !== total - costMinor) wrong.push(`${row}, margin ${String(model.marginMinor)}`);
        last = total;
      }
    }
    expect(wrong).toEqual([]);
  });

  it("adds nothing at a margin of zero, less than zero, or not a number", () => {
    for (const marginPercent of [0, -5, -100, Number.NaN, Number.NEGATIVE_INFINITY]) {
      const model = atMargin(75000, marginPercent);
      expect(model.totalMinor, String(marginPercent)).toBe(75000);
      expect(model.marginMinor, String(marginPercent)).toBe(0);
    }
  });

  it("has no total at a margin of 100% or more: never an infinite, a negative or a made-up amount", () => {
    for (const marginPercent of [100, 100.5, 101, 150, 1000, Number.MAX_VALUE, Number.POSITIVE_INFINITY]) {
      const model = atMargin(75000, marginPercent, hundredCovers);
      expect(model.subtotalMinor, String(marginPercent)).toBe(75000);
      expect(model.totalMinor, String(marginPercent)).toBeNull();
      expect(model.marginMinor, String(marginPercent)).toBeNull();
      expect(model.perCoverMinor, String(marginPercent)).toBeNull();
    }
    // With nothing to cover it is the same: no price leaves a 100% margin.
    expect(atMargin(0, 100).totalMinor).toBeNull();
  });

  it("still has a total just under 100%, a hundred times the cost at 99%", () => {
    const model = atMargin(75000, 99, hundredCovers);
    expect(model.totalMinor).toBe(7500000);
    expect(model.marginMinor).toBe(7425000);
    expect(model.perCoverMinor).toBe(75000);
  });

  it("works the price per cover out from the total, margin and all", () => {
    const model = buildCostScenario(hundredCovers, { ...RATES, marginPercent: 30 });
    expect(model.subtotalMinor).toBe(525000); // room 750 + 100 covers × 45
    expect(model.totalMinor).toBe(750000);
    expect(model.perCoverMinor).toBe(7500);
  });
});

describe("costQuantitiesFromLayout", () => {
  it("derives tables / chairs / AV from placed items and covers from the guest count", () => {
    const items = [
      ...place(itemByCategory("table"), 1),
      ...place(itemByCategory("chair"), 8),
      ...place(itemByCategory("av"), 1),
    ];
    const q = costQuantitiesFromLayout(items, 120);
    expect(q.tables).toBe(1);
    expect(q.chairs).toBe(8);
    expect(q.avItems).toBe(1);
    expect(q.covers).toBe(120);
    expect(q.coversSource).toBe("guest-count");
  });

  it("falls back to placed chairs for covers when no guest count is set", () => {
    const items = place(itemByCategory("chair"), 40);
    const q = costQuantitiesFromLayout(items, null);
    expect(q.covers).toBe(40);
    expect(q.coversSource).toBe("placed-chairs");
  });

  it("reports zero covers (source none) for an empty layout", () => {
    const q = costQuantitiesFromLayout([], null);
    expect(q.covers).toBe(0);
    expect(q.coversSource).toBe("none");
    expect(q.lightingFixtures).toBe(0);
  });

  it("passes the rig lighting fixture count through", () => {
    const q = costQuantitiesFromLayout([], 100, 18);
    expect(q.lightingFixtures).toBe(18);
  });
});

describe("coversSourceLabel", () => {
  it("labels every source honestly", () => {
    expect(coversSourceLabel("guest-count")).toMatch(/guest count/i);
    expect(coversSourceLabel("placed-chairs")).toMatch(/chairs/i);
    expect(coversSourceLabel("none")).toMatch(/not set/i);
  });
});
