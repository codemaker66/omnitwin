/** The whole number a number field holds, or null when it is empty or holds something else. "1e2" is 100, as the browser reads it. */
export function wholeNumber(text: string): number | null {
  const trimmed = text.trim();
  if (trimmed === "") return null;
  const value = Number(trimmed);
  return Number.isSafeInteger(value) ? value : null;
}
