import { carriesVat, linePaysMinor, statesVat, vatByRate, type QuoteSnapshot, type QuoteSnapshotLineItem } from "@omnitwin/types";
import { documentMoney } from "./proposal-document-format.js";

// ---------------------------------------------------------------------------
// What a quote says of its VAT, in the same words to the client and to the
// venue: on the client's page and its print, in the contract, and beside the
// latest version on the desk.
//
// Every figure is what the client pays. Where the venue writes its prices
// before VAT, a line is shown with its VAT in it, so the column adds up to the
// total under it. A line's own words are the venue's and are shown as written:
// a price in them ("2.5 hours at £120 an hour") is not worked out again here.
//
// A quote that does not say how it stands with VAT gets not one word of it,
// and neither does one of a venue that is not registered. "£0.00 VAT" and
// "0%" are never written: where nothing on a quote carries VAT, that is said.
// ---------------------------------------------------------------------------

const money = (minor: number, quote: Pick<QuoteSnapshot, "currency">): string => documentMoney(minor, quote.currency);

/** "20%", "5%", "17.5%". */
function rateWords(rateBasisPoints: number): string {
  return `${String(rateBasisPoints / 100)}%`;
}

/** "a", "a and b", "a, b and c". */
export function listed(parts: readonly string[]): string {
  return parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1] ?? ""}`;
}

/** What the client pays for a line. */
export function lineAmount(quote: QuoteSnapshot, line: QuoteSnapshotLineItem): string {
  return money(linePaysMinor(quote, line), quote);
}

/** What one of a line's things costs the client: "£22.20", or "about £4.28"
 *  where the line's VAT does not share out in whole pence. */
export function lineEach(quote: QuoteSnapshot, line: QuoteSnapshotLineItem): string {
  const pays = linePaysMinor(quote, line);
  const each = Math.round(pays / line.quantity);
  return each * line.quantity === pays ? money(each, quote) : `about ${money(each, quote)}`;
}

/** The mark under a line that stands apart from the rest: "no VAT" where
 *  others carry it, "5% VAT" where others are at a higher rate. Null for a line
 *  like the rest, for a free one, and wherever the quote says nothing of VAT. */
export function lineVatMark(quote: QuoteSnapshot, line: QuoteSnapshotLineItem): string | null {
  if (!statesVat(quote) || line.vat === undefined || line.lineTotalMinor === 0) return null;
  const highest = vatByRate(quote)[0]?.rateBasisPoints ?? null;
  if (highest === null) return null;
  if (!carriesVat(line.vat.treatment)) return "no VAT";
  return line.vat.rateBasisPoints === highest ? null : `${rateWords(line.vat.rateBasisPoints)} VAT`;
}

/** Under the total: "VAT is included: £146.66 at 20%. Items marked “no VAT”
 *  carry none." Null where nothing is to be said of VAT. */
export function vatSentence(quote: QuoteSnapshot): string | null {
  if (!statesVat(quote)) return null;
  const rates = vatByRate(quote);
  if (rates.length === 0) return "There is no VAT in this total.";
  const included = `VAT is included: ${listed(rates.map(({ rateBasisPoints, vatMinor }) => `${money(vatMinor, quote)} at ${rateWords(rateBasisPoints)}`))}.`;
  // The mark is quoted whole: no line of a narrow page ends in the middle of it.
  return quote.lineItems.some((line) => lineVatMark(quote, line) === "no VAT") ? `${included} Items marked “no\u00a0VAT” carry none.` : included;
}

/** Under that, for an organisation, which wants the sum without its VAT: "Before VAT: £1,183.34." */
export function beforeVatWords(quote: QuoteSnapshot): string {
  return `Before VAT: ${money(quote.totalMinor - (quote.vat?.vatMinor ?? 0), quote)}.`;
}

/** What the client says yes to: "£1,890.00, VAT included". */
export function comesToWords(quote: QuoteSnapshot): string {
  const total = money(quote.totalMinor, quote);
  if (!statesVat(quote)) return total;
  return vatByRate(quote).length === 0 ? `${total}, with no VAT` : `${total}, VAT included`;
}

/** The price a contract binds: "£1,890.00, including £315.00 VAT". */
export function priceWords(quote: QuoteSnapshot): string {
  const total = money(quote.totalMinor, quote);
  if (!statesVat(quote)) return total;
  const vatMinor = quote.vat?.vatMinor ?? 0;
  return vatMinor === 0 ? `${total}, with no VAT` : `${total}, including ${money(vatMinor, quote)} VAT`;
}

/** A line of a contract's price, the same to the venue and the client, with the
 *  number it is counted for: "Dinner × 110: £7,150.00", and its mark where it
 *  has one: "Meeting room: £450.00 (no VAT)". The mark stays in one piece at
 *  the end of a narrow line. */
export function contractLineWords(quote: QuoteSnapshot, line: QuoteSnapshotLineItem): string {
  const mark = lineVatMark(quote, line);
  return `${line.description}${line.quantity === 1 ? "" : ` × ${line.quantity.toLocaleString("en-GB")}`}: ${lineAmount(quote, line)}${mark === null ? "" : ` (${mark.replace(" ", "\u00a0")})`}`;
}
