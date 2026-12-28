import type { QuoteSnapshot } from "@omnitwin/types";

// ---------------------------------------------------------------------------
// One made-up conference, quoted both ways a venue may write its prices: with
// VAT in them, and before it. A room exempt from VAT, lunch and a technician
// at 20%. The figures are worked by hand, so a test that stores one and reads
// it back holds the server to what the client was told.
// ---------------------------------------------------------------------------

const at20 = (vatMinor: number) => ({ treatment: "standard" as const, rateBasisPoints: 2000, vatMinor });
const none = { treatment: "exempt" as const, rateBasisPoints: 0, vatMinor: 0 };

/** £1,330.00, of which £146.66 is VAT. */
export const QUOTE_VAT_INCLUDED: QuoteSnapshot = {
  quoteId: null,
  currency: "GBP",
  lineItems: [
    { description: "Meeting room", quantity: 1, unitAmountMinor: 45_000, lineTotalMinor: 45_000, vat: none },
    { description: "Lunch", quantity: 40, unitAmountMinor: 1_850, lineTotalMinor: 74_000, vat: at20(12_333) },
    { description: "Technician", quantity: 4, unitAmountMinor: 3_500, lineTotalMinor: 14_000, vat: at20(2_333) },
  ],
  subtotalMinor: 133_000,
  totalMinor: 133_000,
  vat: { basis: "included", vatMinor: 14_666 },
};

/** The same lines before VAT, and £176.00 on them: the client pays £1,506.00. */
export const QUOTE_VAT_ADDED: QuoteSnapshot = {
  quoteId: null,
  currency: "GBP",
  lineItems: [
    { description: "Meeting room", quantity: 1, unitAmountMinor: 45_000, lineTotalMinor: 45_000, vat: none },
    { description: "Lunch", quantity: 40, unitAmountMinor: 1_850, lineTotalMinor: 74_000, vat: at20(14_800) },
    { description: "Technician", quantity: 4, unitAmountMinor: 3_500, lineTotalMinor: 14_000, vat: at20(2_800) },
  ],
  subtotalMinor: 133_000,
  totalMinor: 150_600,
  vat: { basis: "added", vatMinor: 17_600 },
};
