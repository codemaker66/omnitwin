/**
 * The shift's two measures, shared so every module counts and shows them the
 * same way: money as integer cents, and days as the machine's local calendar
 * day (YYYY-MM-DD), the day the ledger's sums and the pots' cycles are judged on.
 */

export const toCents = (usd: number): number => Math.round(usd * 100);

export const dollars = (cents: number): string => `$${(cents / 100).toFixed(2)}`;

const pad = (n: number, width: number): string => String(n).padStart(width, "0");

/** The local calendar day of `at`, YYYY-MM-DD. */
export function localDay(at: Date): string {
  return `${pad(at.getFullYear(), 4)}-${pad(at.getMonth() + 1, 2)}-${pad(at.getDate(), 2)}`;
}
