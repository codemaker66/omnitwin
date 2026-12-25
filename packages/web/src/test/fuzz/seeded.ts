// ---------------------------------------------------------------------------
// The web fuzzers' dice: one small seeded generator, so a run can be repeated
// from the seed it prints, and the texts people really type and paste that
// code most often forgets. The API's fuzzer has its own
// (packages/api/src/scripts/fuzz/seeded.ts): neither package reads the other.
// ---------------------------------------------------------------------------

export interface Dice {
  /** A whole number from `low` to `high`, both included. */
  readonly between: (low: number, high: number) => number;
  readonly chance: (share: number) => boolean;
  readonly pick: <T>(from: readonly [T, ...T[]]) => T;
}

/** mulberry32: small, quick and good enough to choose test values. */
export function dice(seed: number): Dice {
  let state = seed >>> 0;
  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
  const between = (low: number, high: number): number => low + Math.floor(next() * (high - low + 1));
  return { between, chance: (share) => next() < share, pick: (from) => from[between(0, from.length - 1)] ?? from[0] };
}

/** A stable number for a text, so each page or reader has dice of its own whatever runs beside it. */
export function seedFrom(text: string): number {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) hash = Math.imul(hash ^ text.charCodeAt(index), 16777619);
  return hash >>> 0;
}

export const EXTREME_TEXTS: readonly [string, ...string[]] = [
  "", " ", "\u0000", "a\u0000b", "\ud800", "👩\u200d👩\u200d👧\u200d👦", "\u202eabc\u202c", "\r\n\t", "'", "\"", "\"\"", "\"a", "\\", "%", "%E0%A4%A", "\u2028", "e\u0301", "İ", "ﷺ",
  "NaN", "Infinity", "-0", "1e999", "0x10", "1,000", "１２", "-1", "0", "null", "undefined", "__proto__", "constructor", "$1", "<b>", "&amp;", "(", "[", "*", "=1+1", "\ufeffabc",
  "2027-02-29", "29/2/27", "31/4", "0000-01-01", "9999-12-31", "24:00", "25:61", "01:30", "9:5", "7 for 7:30", "12-4pm", "half 7", "£12.50", "£1,234,567.89", "12.345", "100%", "5th of June", "Sat 30 Feb",
  "x".repeat(5_000), "9".repeat(400),
];

/** A random text: letters, digits, spaces, and now and then something from far outside them. */
export function anyText(roll: Dice, longest = 30): string {
  const odd = ["\u0000", "\ud83d", "\ude00", "é", "😀", "\u200b", "\u0301", "٣", "\n", "\r\n", "\t", "\"", "\"\"", "'", "\\", ",", ", ", ";", ":", "-", "–", "+", ".", "/", "£", "%", "(", ")", "=", "@"];
  const usual = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789      ";
  let text = "";
  const length = roll.between(0, longest);
  for (let index = 0; index < length; index += 1) text += roll.chance(0.3) ? (odd[roll.between(0, odd.length - 1)] ?? "") : usual.charAt(roll.between(0, usual.length - 1));
  return text;
}
