import type { QuoteSnapshot, QuoteSnapshotLineItem } from "@omnitwin/types";

// ---------------------------------------------------------------------------
// Made-up quotes that say what of them is VAT, and one that does not. The
// figures are worked by hand, each line's VAT to the nearest penny.
// ---------------------------------------------------------------------------

type LineVat = NonNullable<QuoteSnapshotLineItem["vat"]>;

const EXEMPT: LineVat = { treatment: "exempt", rateBasisPoints: 0, vatMinor: 0 };
const at20 = (vatMinor: number): LineVat => ({ treatment: "standard", rateBasisPoints: 2000, vatMinor });

function line(description: string, quantity: number, unitAmountMinor: number, vat?: LineVat): QuoteSnapshotLineItem {
  return { description, quantity, unitAmountMinor, lineTotalMinor: quantity * unitAmountMinor, ...(vat === undefined ? {} : { vat }) };
}

/** Nothing said of VAT, as on every quote from before it could be. */
export const NOTHING_SAID: QuoteSnapshot = {
  quoteId: null, currency: "GBP",
  lineItems: [line("Grand Hall hire", 1, 250_000), line("Dinner", 110, 6_500)],
  subtotalMinor: 965_000, totalMinor: 965_000,
};

/** A venue that is not registered. */
export const NOT_REGISTERED: QuoteSnapshot = { ...NOTHING_SAID, vat: { basis: "not_registered", vatMinor: 0 } };

/** One rate, in the prices. */
export const ONE_RATE: QuoteSnapshot = {
  quoteId: null, currency: "GBP",
  lineItems: [line("Drinks reception", 60, 900, at20(9_000)), line("Buffet supper", 60, 2_250, at20(22_500))],
  subtotalMinor: 189_000, totalMinor: 189_000, vat: { basis: "included", vatMinor: 31_500 },
};

/** A room exempt from VAT among lines at 20%, VAT in the prices: £1,330.00. */
export const VAT_INCLUDED: QuoteSnapshot = {
  quoteId: null, currency: "GBP",
  lineItems: [line("Meeting room", 1, 45_000, EXEMPT), line("Lunch", 40, 1_850, at20(12_333)), line("Technician", 4, 3_500, at20(2_333))],
  subtotalMinor: 133_000, totalMinor: 133_000, vat: { basis: "included", vatMinor: 14_666 },
};

/** The same lines before VAT, £176.00 on them: the client pays £1,506.00. */
export const VAT_ADDED: QuoteSnapshot = {
  ...VAT_INCLUDED, lineItems: [line("Meeting room", 1, 45_000, EXEMPT), line("Lunch", 40, 1_850, at20(14_800)), line("Technician", 4, 3_500, at20(2_800))],
  totalMinor: 150_600, vat: { basis: "added", vatMinor: 17_600 },
};

/** Two rates, an exempt room, a free line and one whose VAT does not share out
 *  in whole pence, all before VAT. */
export const TWO_RATES_ADDED: QuoteSnapshot = {
  quoteId: null, currency: "GBP",
  lineItems: [
    line("Meeting room", 1, 45_000, EXEMPT),
    line("Lunch", 40, 1_850, at20(14_800)),
    line("Child seats, hired", 7, 407, { treatment: "reduced", rateBasisPoints: 500, vatMinor: 142 }),
    line("Lectern", 1, 0, at20(0)),
  ],
  subtotalMinor: 121_849, totalMinor: 136_791, vat: { basis: "added", vatMinor: 14_942 },
};

/** Every line exempt: VAT is stated, and there is none. */
export const NONE_CARRIED: QuoteSnapshot = {
  quoteId: null, currency: "GBP", lineItems: [line("Meeting room", 2, 45_000, EXEMPT)],
  subtotalMinor: 90_000, totalMinor: 90_000, vat: { basis: "included", vatMinor: 0 },
};
