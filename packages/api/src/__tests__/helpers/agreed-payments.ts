import type { QuoteSnapshot, Schedule } from "@omnitwin/types";

/** One made-up wedding on 5 June 2027, £12,889.80. */
export const PRICE: QuoteSnapshot = {
  quoteId: null, currency: "GBP",
  lineItems: [
    { description: "Grand Hall hire", quantity: 1, unitAmountMinor: 440_000, lineTotalMinor: 440_000 },
    { description: "Dinner", quantity: 110, unitAmountMinor: 7_718, lineTotalMinor: 848_980 },
  ],
  subtotalMinor: 1_288_980, totalMinor: 1_288_980,
};

/** A quarter on acceptance, half sixty days before it and the rest a fortnight before, worked by hand. */
export const THREE_PAYMENTS: Schedule = { parts: [
  { share: { of: "percent", basisPoints: 2_500 }, due: { on: "acceptance" }, amountMinor: 322_245, dueOn: null },
  { share: { of: "percent", basisPoints: 5_000 }, due: { on: "before_event", days: 60 }, amountMinor: 644_490, dueOn: "2027-04-06" },
  { share: { of: "rest" }, due: { on: "before_event", days: 14 }, amountMinor: 322_245, dueOn: "2027-05-22" },
] };
