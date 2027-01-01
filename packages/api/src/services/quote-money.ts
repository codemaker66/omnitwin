import {
  MAX_MINOR_UNIT_AMOUNT, QUOTE_TOTAL_CHANGED, QUOTE_VAT_NOT_STATED, VENUE_VAT_CHANGED, quoteMoney, resolveRotaTimeZone, rotaLocalDate,
  type CreateQuote, type CreateQuoteLineItem, type LineVat, type QuoteVatStands,
} from "@omnitwin/types";
import { eq } from "drizzle-orm";
import type { Database } from "../db/client.js";
import { quoteLineItems, quotes, venues } from "../db/schema.js";
import { holdVenueVat } from "./billing-details.js";
import { multiplyMinor, sumMinor } from "./money.js";

// ---------------------------------------------------------------------------
// What a quote comes to, with its VAT (T-NNN): the one place its figures are
// made, for a quote written whole and for a line added to one.
//
// The figures somebody read before they saved are never stored. They are held
// against these, and where the two differ nothing is written, and the answer
// says how the venue stands and what the quote comes to. So what is saved is
// what was read. The rate is that of the venue's own day on which it is saved.
// ---------------------------------------------------------------------------

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type QuoteRow = typeof quotes.$inferSelect;
type LineRow = typeof quoteLineItems.$inferSelect;

/** The columns that keep a line's VAT. */
type LineVatRow = Pick<LineRow, "vatTreatment" | "vatRateBp" | "vatMinor">;
type LineFigures = LineVatRow & Pick<LineRow, "lineTotalMinor">;
type QuoteFigures = Pick<QuoteRow, "subtotalMinor" | "totalMinor" | "vatBasis" | "vatMinor">;

export interface Refusal {
  readonly status: 409 | 422;
  readonly body: { readonly error: string; readonly code: string; readonly details?: QuoteVatStands };
}

/** Thrown inside the transaction that writes, so that nothing of it stays. */
export class QuoteRefused extends Error {
  constructor(readonly refusal: Refusal) {
    super(refusal.body.error);
  }
}

const refuse = (status: Refusal["status"], code: string, error: string, details?: QuoteVatStands): QuoteRefused =>
  new QuoteRefused({ status, body: { error, code, ...(details === undefined ? {} : { details }) } });

export const TOO_MUCH = { error: "Quote total exceeds the supported ceiling", code: "QUOTE_TOTAL_EXCEEDS_LIMIT" } as const;

/** Refuses more than a quote can be, and says so where it is the VAT that takes it over. */
function withinCeiling({ subtotalMinor, totalMinor }: { readonly subtotalMinor: number; readonly totalMinor: number }): void {
  if (totalMinor <= MAX_MINOR_UNIT_AMOUNT) return;
  throw refuse(422, TOO_MUCH.code, subtotalMinor > MAX_MINOR_UNIT_AMOUNT ? TOO_MUCH.error
    : "With its VAT this quote comes to more than £1,000,000, the most a quote can be. Nothing was saved.");
}

const kept = (vat: LineVat | null | undefined): LineVatRow =>
  ({ vatTreatment: vat?.treatment ?? null, vatRateBp: vat?.rateBasisPoints ?? null, vatMinor: vat?.vatMinor ?? null });

function withVat({ sent, lineTotalMinor }: { readonly sent: CreateQuoteLineItem; readonly lineTotalMinor: number }, vat: LineVat | null | undefined): LineFigures & { readonly sent: CreateQuoteLineItem } {
  return { sent, lineTotalMinor, ...kept(vat) };
}

/** The venue's own today. */
async function venueDay(tx: Tx, venueId: string): Promise<string> {
  const [venue] = await tx.select({ timezone: venues.timezone }).from(venues).where(eq(venues.id, venueId)).limit(1);
  return rotaLocalDate(Date.now(), resolveRotaTimeZone(venue?.timezone));
}

const statedBasis = (basis: string | null): basis is "included" | "added" => basis === "included" || basis === "added";

/**
 * The figures of a quote about to be written. The venue's answers are held as
 * they are until it is, so call it after the proposal and the enquiry are held
 * (services/billing-details.ts). A quote that says nothing of VAT is written as
 * it always was, but not at a venue that adds it: its total would be too low.
 */
export async function newQuoteFigures(tx: Tx, { venueId, lineItems, vat: sent }: Pick<CreateQuote, "venueId" | "lineItems" | "vat">):
  Promise<{ readonly quote: QuoteFigures; readonly lines: readonly (LineFigures & { readonly sent: CreateQuoteLineItem })[] }> {
  const { vat, since } = await holdVenueVat(tx, venueId);
  const stands: QuoteVatStands = { vat, since, vatMinor: null, totalMinor: null };
  // CreateQuoteSchema holds every line of a registered venue to a word of its own; of another venue's none is asked.
  const lines = lineItems.map((line) => ({ sent: line, lineTotalMinor: multiplyMinor(line.unitAmountMinor, line.quantity), treatment: line.vatTreatment ?? "outside" }));
  if (sent === undefined) {
    if (vat?.basis === "added") {
      throw refuse(409, QUOTE_VAT_NOT_STATED,
        "This page is older than the venue's VAT settings, so its total could be too low. Nothing is saved. Copy what you wrote, then reload the page.", stands);
    }
    const subtotalMinor = sumMinor(lines.map((line) => line.lineTotalMinor));
    withinCeiling({ subtotalMinor, totalMinor: subtotalMinor });
    return { quote: { subtotalMinor, totalMinor: subtotalMinor, vatBasis: null, vatMinor: null }, lines: lines.map((line) => withVat(line, null)) };
  }
  if (vat?.basis !== sent.basis) {
    throw refuse(409, VENUE_VAT_CHANGED, "How the venue's prices stand with VAT was changed after this page read it. Nothing is saved.", stands);
  }
  const money = quoteMoney(sent.basis, lines, await venueDay(tx, venueId));
  withinCeiling(money);
  if (money.vatMinor !== sent.vatMinor || money.totalMinor !== sent.totalMinor) {
    throw refuse(409, QUOTE_TOTAL_CHANGED, "The quote comes to another total than the page had. Nothing is saved.",
      { ...stands, vatMinor: money.vatMinor, totalMinor: money.totalMinor });
  }
  return {
    quote: { subtotalMinor: money.subtotalMinor, totalMinor: money.totalMinor, vatBasis: sent.basis, vatMinor: money.vatMinor },
    lines: lines.map((line, index) => withVat(line, money.lineVat?.[index])),
  };
}

export const VAT_NOT_WHOLE = {
  error: "What this quote says of its VAT does not add up, so nothing can be made of it. Write the quote again. Nothing was saved.",
  code: "QUOTE_VAT_NOT_WHOLE",
} as const;

/**
 * The figures of a quote with one more line on it. It goes on saying of VAT
 * what it says: the line has to say how it stands exactly where the others do.
 * The lines there keep the VAT they were written with; the new one takes
 * today's rate.
 */
export async function figuresWithLine(tx: Tx, quote: QuoteRow, lines: readonly LineRow[], line: CreateQuoteLineItem):
  Promise<{ readonly quote: QuoteFigures; readonly line: LineFigures }> {
  const lineTotalMinor = multiplyMinor(line.unitAmountMinor, line.quantity);
  const subtotalMinor = sumMinor([...lines.map((one) => one.lineTotalMinor), lineTotalMinor]);
  const { vatBasis } = quote;
  if (!statedBasis(vatBasis)) {
    if (line.vatTreatment !== undefined) throw refuse(422, "LINE_VAT_NOT_TAKEN", "This quote says nothing of VAT, so a line on it cannot either. Nothing was added.");
    withinCeiling({ subtotalMinor, totalMinor: subtotalMinor });
    return { quote: { subtotalMinor, totalMinor: subtotalMinor, vatBasis, vatMinor: quote.vatMinor }, line: { lineTotalMinor, ...kept(null) } };
  }
  if (line.vatTreatment === undefined) {
    throw refuse(422, "LINE_VAT_NOT_STATED", "Every line of this quote says how it stands with VAT, and this one does not. Nothing was added.");
  }
  const its = quoteMoney(vatBasis, [{ lineTotalMinor, treatment: line.vatTreatment }], await venueDay(tx, quote.venueId));
  const before = lines.map((one) => one.vatMinor);
  if (before.includes(null)) throw refuse(422, VAT_NOT_WHOLE.code, VAT_NOT_WHOLE.error);
  const vatMinor = sumMinor([...before.map((one) => one ?? 0), its.vatMinor]);
  const totalMinor = vatBasis === "added" ? subtotalMinor + vatMinor : subtotalMinor;
  withinCeiling({ subtotalMinor, totalMinor });
  return { quote: { subtotalMinor, totalMinor, vatBasis, vatMinor }, line: { lineTotalMinor, ...kept(its.lineVat?.[0]) } };
}
