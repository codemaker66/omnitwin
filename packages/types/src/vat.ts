// ---------------------------------------------------------------------------
// VAT on a quote: the words, the two sums, and what a page reads from them.
//
// A quote's `totalMinor` is what the client pays, on every version, whether or
// not it says anything of VAT. What of it is VAT is written on each line when
// the quote is written and stays there: nothing looks it up again later, from
// a price list or from today's rates.
//
// A quote that carries no `vat` says nothing about it, which is true of every
// version saved before it could be. That is not "no VAT": no page may say
// anything of VAT for one.
//
// Whole pence throughout, and rounded once for each line. A quote's VAT is the
// sum of its lines' VAT, so the page adds up with a pencil. No total is ever
// multiplied by a rate.
// ---------------------------------------------------------------------------

/** How a line stands with VAT. The last three all come to nothing, but a
 *  venue's own VAT return treats them differently, so the word is kept. */
export const VAT_TREATMENTS = ["standard", "reduced", "zero", "exempt", "outside"] as const;
export type VatTreatment = (typeof VAT_TREATMENTS)[number];

/** The treatments that carry a rate above nought. */
const RATED: readonly VatTreatment[] = ["standard", "reduced"];

/** Whether a line under this treatment has VAT in it at all. */
export function carriesVat(treatment: VatTreatment): boolean {
  return RATED.includes(treatment);
}

/** How a quote's lines are written: with VAT in them, before VAT, or by a
 *  venue that is not registered and charges none. */
export const VAT_BASES = ["included", "added", "not_registered"] as const;
export type VatBasis = (typeof VAT_BASES)[number];

/** One whole, in the hundredths of a percent that rates are kept in: 20% is 2000. */
export const VAT_RATE_WHOLE = 10_000;

interface RateFrom {
  /** The day it began. */
  readonly from: string;
  readonly rate: number;
}

/** The United Kingdom's rates in hundredths of a percent, the oldest first: a
 *  new rate is one new row at the end of its list. */
const RATES: Readonly<Record<"standard" | "reduced", readonly [RateFrom, ...RateFrom[]]>> = {
  standard: [{ from: "2010-01-01", rate: 1750 }, { from: "2011-01-04", rate: 2000 }],
  reduced: [{ from: "1997-09-01", rate: 500 }],
};

/** The rate a treatment has on a day, written "2027-03-04". */
export function vatRateOn(treatment: VatTreatment, day: string): number {
  if (treatment !== "standard" && treatment !== "reduced") return 0;
  const [oldest, ...newer] = RATES[treatment];
  return newer.reduce((rate, row) => (row.from <= day ? row.rate : rate), oldest.rate);
}

/** The VAT inside an amount that includes it: to the nearest penny, an exact
 *  half going up. Exact for any line a quote can hold: every product stays far
 *  below what a number counts without loss. */
export function vatIncludedIn(amountMinor: number, rateBasisPoints: number): number {
  const withVat = VAT_RATE_WHOLE + rateBasisPoints;
  return Math.floor((2 * amountMinor * rateBasisPoints + withVat) / (2 * withVat));
}

/** The VAT to add to an amount written before it: to the nearest penny, an
 *  exact half going up. */
export function vatAddedTo(amountMinor: number, rateBasisPoints: number): number {
  return Math.floor((amountMinor * rateBasisPoints + VAT_RATE_WHOLE / 2) / VAT_RATE_WHOLE);
}

/** What can say how a line stands with VAT, and whether the whole quote is at the standard rate. */
export interface LineVatSaid {
  /** The quote's tick: everything on it at the standard rate. */
  readonly whole: boolean;
  /** What the person who writes the quote said of this line. */
  readonly own: VatTreatment | null | undefined;
  /** What the price on the list that the line came from says. */
  readonly entry: VatTreatment | null | undefined;
  /** The venue's usual. */
  readonly usual: VatTreatment;
}

/** How a line stands with VAT: the first that speaks, of the tick, the person,
 *  the price it came from and the venue. The tick leaves a line alone that is
 *  outside VAT: money passed on for somebody else is no part of the sale. */
export function lineTreatment({ whole, own, entry, usual }: LineVatSaid): VatTreatment {
  const its = own ?? entry ?? usual;
  return whole && its !== "outside" ? "standard" : its;
}

/** What a line of a quote keeps of its VAT. */
export interface LineVat {
  readonly treatment: VatTreatment;
  readonly rateBasisPoints: number;
  readonly vatMinor: number;
}

/** What a quote keeps of its VAT. */
export interface QuoteVat {
  readonly basis: VatBasis;
  readonly vatMinor: number;
}

/** A line whose VAT is to be worked out: what it comes to as it is written, and how it stands. */
export interface LineToReckon {
  readonly lineTotalMinor: number;
  readonly treatment: VatTreatment;
}

export interface QuoteMoney {
  /** Each line's VAT in the order given; null for a venue that is not registered, whose lines have none to keep. */
  readonly lineVat: readonly LineVat[] | null;
  readonly subtotalMinor: number;
  readonly vatMinor: number;
  /** What the client pays. */
  readonly totalMinor: number;
}

/** What a quote comes to on a day, written "2027-03-04". The page works out
 *  with this what somebody reads before they save, and the server what is
 *  saved, so that the two are one figure. */
export function quoteMoney(basis: VatBasis, lines: readonly LineToReckon[], day: string): QuoteMoney {
  const subtotalMinor = lines.reduce((sum, line) => sum + line.lineTotalMinor, 0);
  if (basis === "not_registered") return { lineVat: null, subtotalMinor, vatMinor: 0, totalMinor: subtotalMinor };
  const reckon = basis === "included" ? vatIncludedIn : vatAddedTo;
  const lineVat = lines.map(({ lineTotalMinor, treatment }): LineVat => {
    const rateBasisPoints = vatRateOn(treatment, day);
    return { treatment, rateBasisPoints, vatMinor: reckon(lineTotalMinor, rateBasisPoints) };
  });
  const vatMinor = lineVat.reduce((sum, line) => sum + line.vatMinor, 0);
  return { lineVat, subtotalMinor, vatMinor, totalMinor: basis === "added" ? subtotalMinor + vatMinor : subtotalMinor };
}

interface PricedLine {
  readonly lineTotalMinor: number;
  readonly vat?: LineVat | undefined;
}

interface PricedQuote {
  readonly lineItems: readonly PricedLine[];
  readonly vat?: QuoteVat | undefined;
}

/** Whether a quote says what of its total is VAT. One from before it could,
 *  and one of a venue that is not registered, say nothing of it. */
export function statesVat(quote: Pick<PricedQuote, "vat">): boolean {
  return quote.vat !== undefined && quote.vat.basis !== "not_registered";
}

/** What the client pays for a line: as it is written, with its VAT put on
 *  where the quote's lines are written before it. */
export function linePaysMinor(quote: Pick<PricedQuote, "vat">, line: PricedLine): number {
  return quote.vat?.basis === "added" ? line.lineTotalMinor + (line.vat?.vatMinor ?? 0) : line.lineTotalMinor;
}

/** A quote's VAT at each of its rates, the highest rate first. A rate whose
 *  lines come to no VAT, a free line's for one, is left out. */
export function vatByRate(quote: Pick<PricedQuote, "lineItems">): readonly { readonly rateBasisPoints: number; readonly vatMinor: number }[] {
  const byRate = new Map<number, number>();
  for (const { vat } of quote.lineItems) {
    if (vat === undefined || vat.vatMinor === 0) continue;
    byRate.set(vat.rateBasisPoints, (byRate.get(vat.rateBasisPoints) ?? 0) + vat.vatMinor);
  }
  return [...byRate].map(([rateBasisPoints, vatMinor]) => ({ rateBasisPoints, vatMinor }))
    .sort((a, b) => b.rateBasisPoints - a.rateBasisPoints);
}
