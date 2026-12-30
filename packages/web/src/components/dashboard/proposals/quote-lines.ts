import { MAX_LINE_ITEM_QUANTITY, MAX_MINOR_UNIT_AMOUNT, MAX_QUOTE_LINE_DESCRIPTION_LENGTH, MAX_QUOTE_LINE_ITEMS, MAX_QUOTE_NAME_LENGTH, type VatTreatment } from "@omnitwin/types";
import { formatMinorAsCurrency, parsePoundsToMinor, poundsRefusal, tooManyPounds } from "../../../lib/money-input.js";
import type { QuoteLineDraft } from "./proposals-desk-format.js";

// ---------------------------------------------------------------------------
// The composer's quote lines, read once and one way: what a save sends, what
// the start line says is changed, and what a refusal names all come from
// here. Money and hours are whole pennies and hundredths throughout, never
// fractions, and every limit the API holds a line to is said here first, by
// the line it is about.
// ---------------------------------------------------------------------------

/** A line as the quote takes it. */
export interface QuoteLineRead {
  readonly description: string;
  readonly quantity: number;
  readonly unitAmountMinor: number;
  /** The price-list entry the line was added from, while its words are unchanged. */
  readonly pricingRuleId?: string;
  /** How it stands with VAT, on the quote of a venue that is registered (composer-vat.ts). */
  readonly vatTreatment?: VatTreatment;
}

/** `tooMuch`: nothing is missing; it is more than a quote can hold. */
interface Refused {
  readonly ok: false;
  readonly problem: string;
  readonly tooMuch?: true;
}

export type LineRead =
  | { readonly ok: true; readonly line: QuoteLineRead }
  /** What is wrong, to follow the line's name: "needs a description." */
  | Refused;

export type LinesRead =
  | { readonly ok: true; readonly lines: readonly QuoteLineRead[] }
  | Refused;

function money(minor: number): string {
  return formatMinorAsCurrency(minor, "GBP").replace(/\.00$/u, "");
}

/** Whether the line's quantity is hours: it was added from a price an hour.
 *  Its words may have been changed since, and it is still by the hour. */
export function pricedByTheHour(line: Pick<QuoteLineDraft, "listed">): boolean {
  return line.listed?.ruleType === "per_hour";
}

const HOURS = /^(\d{1,6})(?:\.(\d{1,2}))?$/u;

/** "2.5" as 250 hundredths of an hour; null for anything else. */
function hundredthsOfHours(text: string): number | null {
  const match = HOURS.exec(text.trim());
  if (match === null) return null;
  return Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
}

/** "2.5", "0.25". */
function hoursText(hundredths: number): string {
  return (hundredths / 100).toFixed(2).replace(/0$/u, "");
}

/** What part hours come to, a tie to the even penny, as the venue's money
 *  engine rounds (api services/money.ts). */
function forHours(hundredths: number, unitMinor: number): number {
  const exact = hundredths * unitMinor;
  const whole = Math.floor(exact / 100);
  const left = exact % 100;
  return left > 50 || (left === 50 && whole % 2 === 1) ? whole + 1 : whole;
}

/** The words that part hours put after a line's own, as this file writes them. */
const HOURS_IN_WORDS = /( \(\d+(?:\.\d{1,2})? hours at £[\d,]+(?:\.\d\d)? an hour)(?: before VAT)?\)$/u;

/** A line's words with its hourly price said to be before VAT, or not: the
 *  client reads the line with its VAT in it, and would not get from that price
 *  to that line. So in a line carried over from an earlier version too. */
export function hourlyWords(description: string, beforeVat: boolean): string {
  return description.replace(HOURS_IN_WORDS, beforeVat ? "$1 before VAT)" : "$1)");
}

/**
 * One line as the quote takes it. A quote line counts whole things, so part
 * hours of a price an hour go in as one charge for the exact time, and the
 * line says how it is made up: "Sound engineer (2.5 hours at £120 an hour)".
 * Such a line does not name its entry of the price list: its unit price is the
 * whole charge, and the Pricing desk reads the unit prices of lines that name
 * an entry as what that entry sold at. `beforeVat` says of an hourly price
 * whether VAT comes on top of it; null where the venue has not said how its
 * prices stand, and then what the line says of it is left as somebody wrote it.
 */
export function readQuoteLine(line: QuoteLineDraft, beforeVat: boolean | null = null): LineRead {
  const refuse = (problem: string): LineRead => ({ ok: false, problem });
  const tooMuch = (problem: string): LineRead => ({ ok: false, problem, tooMuch: true });
  const words = line.description.trim();
  if (words === "") return refuse("needs a description.");
  const byTheHour = pricedByTheHour(line);
  const hundredths = byTheHour ? hundredthsOfHours(line.quantity) : null;
  if (byTheHour && (hundredths === null || hundredths === 0)) return refuse("needs its hours, like 4 or 2.5.");
  const count = hundredths === null ? Number(line.quantity) : hundredths / 100;
  if (hundredths === null && (!Number.isInteger(count) || count < 1)) return refuse("needs a whole-number quantity of at least 1.");
  if (count > MAX_LINE_ITEM_QUANTITY) {
    return tooMuch(`can be for at most ${MAX_LINE_ITEM_QUANTITY.toLocaleString("en-GB")}${byTheHour ? " hours" : ""}.`);
  }
  const unitMinor = parsePoundsToMinor(line.pounds);
  if (tooManyPounds(line.pounds) || (unitMinor ?? 0) > MAX_MINOR_UNIT_AMOUNT) return tooMuch(`can be priced at most ${money(MAX_MINOR_UNIT_AMOUNT)} each.`);
  if (unitMinor === null) return refuse(poundsRefusal(line.pounds, "needs a price like 120 or 120.50."));
  const inPart = hundredths !== null && !Number.isInteger(count);
  const quantity = inPart ? 1 : count;
  const unitAmountMinor = inPart ? forHours(hundredths, unitMinor) : unitMinor;
  if (quantity * unitAmountMinor > MAX_MINOR_UNIT_AMOUNT) return tooMuch(`comes to more than ${money(MAX_MINOR_UNIT_AMOUNT)}, the most one line can hold.`);
  const written = inPart ? `${words} (${hoursText(hundredths)} hours at ${money(unitMinor)} an hour)` : words;
  const description = beforeVat === null ? written : hourlyWords(written, beforeVat);
  if (description.length > MAX_QUOTE_LINE_DESCRIPTION_LENGTH) {
    return tooMuch(`has a description of ${String(description.length)} characters${inPart ? ", its hours with it" : ""}; the most is ${String(MAX_QUOTE_LINE_DESCRIPTION_LENGTH)}.`);
  }
  const listed = !inPart && line.listed !== undefined && line.listed.description === line.description ? line.listed : null;
  return {
    ok: true,
    line: { description, quantity, unitAmountMinor, ...(listed === null ? {} : { pricingRuleId: listed.pricingRuleId }) },
  };
}

/** Every line, or the first thing wrong, in a sentence that names its line. */
export function readQuoteLines(lines: readonly QuoteLineDraft[], beforeVat: (line: QuoteLineDraft) => boolean | null = () => null): LinesRead {
  if (lines.length > MAX_QUOTE_LINE_ITEMS) {
    return { ok: false, tooMuch: true, problem: `A quote holds at most ${String(MAX_QUOTE_LINE_ITEMS)} lines, and this one has ${lines.length.toLocaleString("en-GB")}.` };
  }
  const read: QuoteLineRead[] = [];
  for (const [index, line] of lines.entries()) {
    const one = readQuoteLine(line, beforeVat(line));
    if (!one.ok) return { ...one, problem: `Quote line ${String(index + 1)} ${one.problem}` };
    read.push(one.line);
  }
  if (quoteTotal(read) > MAX_MINOR_UNIT_AMOUNT) {
    return { ok: false, tooMuch: true, problem: `The quote comes to more than ${money(MAX_MINOR_UNIT_AMOUNT)}, the most one can hold.` };
  }
  return { ok: true, lines: read };
}

/** What the lines come to, in pence. */
export function quoteTotal(lines: readonly QuoteLineRead[]): number {
  return lines.reduce((sum, line) => sum + line.quantity * line.unitAmountMinor, 0);
}

/** The quote's own name, from the proposal's: a long one is cut, never refused. */
export function quoteName(title: string): string {
  const after = " quote";
  const room = MAX_QUOTE_NAME_LENGTH - after.length;
  return `${title.length <= room ? title : `${title.slice(0, room - 1).trimEnd()}…`}${after}`;
}
