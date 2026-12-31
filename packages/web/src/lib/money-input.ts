// ---------------------------------------------------------------------------
// Exact money input parsing — pounds string → integer minor units.
//
// The money discipline (api services/money.ts, T-427 schema layer) is that
// amounts are NEVER floating-point. parseFloat("0.29") * 100 === 28.999…;
// this module never multiplies decimals — it splits the string and does
// integer arithmetic only.
// ---------------------------------------------------------------------------

/** Whole pounds, plain or in full thousands ("2800", "2,800"), then the pence after a point. */
const POUNDS_INPUT_PATTERN = /^(\d+|[1-9]\d{0,2}(?:,\d{3})+)(?:\.(\d{1,2}))?$/;
const MOST_POUND_DIGITS = 7;

/** A pounds amount as it is written: its pounds without their commas, and its pence. */
function writtenPounds(input: string): RegExpExecArray | null {
  return POUNDS_INPUT_PATTERN.exec(input.trim().replace(/^£\s*/, ""));
}

/**
 * Parses a staff-entered pounds amount ("12", "12.5", "£12.50", "2,800") into
 * integer pence. A comma is read only where it groups thousands. Returns null
 * for anything ambiguous: empty input, negative values, more than 2 decimal
 * places, any other comma ("42,50" is neither £42.50 nor £4,250), or
 * non-numeric text; and for more than seven digits of pounds.
 */
export function parsePoundsToMinor(input: string): number | null {
  const match = writtenPounds(input);
  const digits = match?.[1]?.replace(/,/g, "") ?? "";
  if (match === null || digits.length > MOST_POUND_DIGITS) return null;
  const pounds = Number(digits);
  const penceDigits = match[2] ?? "";
  const pence = penceDigits.length === 0 ? 0 : Number(penceDigits.padEnd(2, "0"));
  return pounds * 100 + pence;
}

/** Said wherever a comma stands where it groups no thousands. */
export const COMMA_RULE = "A comma is for thousands, as in 2,800. The pence come after a point, as in 42.50.";

/** Whether an amount is written as one, and only has more digits than any field takes. */
export function tooManyPounds(input: string): boolean {
  return writtenPounds(input) !== null && parsePoundsToMinor(input) === null;
}

/**
 * What to say of an amount a field does not take: the field's own words, with
 * the comma's rule after them when a comma is what is wrong. Of one that is
 * only too large, `most`: a deal, a rate, a quote's line and a deposit are kept
 * up to a million.
 */
export function poundsRefusal(input: string, own: string, most = "£1,000,000"): string {
  if (tooManyPounds(input)) return `The most that can be entered is ${most}.`;
  return input.includes(",") && writtenPounds(input) === null ? `${own} ${COMMA_RULE}` : own;
}

/** Said of an event's budget, in the request form and in the brief it is read from. */
export function budgetRefusal(input: string): string {
  return poundsRefusal(input, "Enter the budget in pounds, like 12,500 or 12,500.50.", "£9,999,999.99");
}

/** Formats integer minor units for display ("£12.50"). Display only — the
 *  formatted string is never parsed back. */
export function formatMinorAsCurrency(minor: number, currency = "GBP"): string {
  return new Intl.NumberFormat("en-GB", { style: "currency", currency }).format(minor / 100);
}
