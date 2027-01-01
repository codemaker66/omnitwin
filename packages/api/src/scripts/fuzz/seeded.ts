// ---------------------------------------------------------------------------
// The fuzzers' dice: one small seeded generator, so every run can be repeated
// from the seed it prints, and the values that people, devices and broken
// clients really send and that code most often forgets.
// ---------------------------------------------------------------------------

export interface Dice {
  /** A number from 0 up to 1. */
  readonly next: () => number;
  /** A whole number from `low` to `high`, both included. */
  readonly between: (low: number, high: number) => number;
  readonly chance: (share: number) => boolean;
  readonly pick: <T>(from: readonly [T, ...T[]]) => T;
  /** The same things in another order. */
  readonly shuffled: <T>(from: readonly T[]) => T[];
}

/** A stable 32-bit number for a text, so each route or parser gets dice of its own whatever runs beside it. */
export function seedFrom(text: string): number {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) hash = Math.imul(hash ^ text.charCodeAt(index), 16777619);
  return hash >>> 0;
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
  return {
    next,
    between,
    chance: (share) => next() < share,
    pick: (from) => from[between(0, from.length - 1)] ?? from[0],
    shuffled: (from) => {
      const order = [...from];
      for (let last = order.length - 1; last > 0; last -= 1) {
        const other = between(0, last);
        const [a, b] = [order[last], order[other]];
        if (a !== undefined && b !== undefined) [order[last], order[other]] = [b, a];
      }
      return order;
    },
  };
}

const NUL = "\u0000";

/** Texts that break things, the most telling first: a budgeted run reaches those before the rest. */
export const EXTREME_TEXTS: readonly string[] = [
  `a${NUL}b`, "", "\ud800", " ", "\\", "%", "x".repeat(300), "x".repeat(20_000),
  "👩‍👩‍👧‍👦".repeat(12), "\u202eabc\u202c", "\r\n\t", NUL, "'", "\"", "\u2028", "e\u0301".repeat(40), "ﷺ", "İ",
  "NaN", "Infinity", "-0", "1e999", "0x10", "1,000", "１２", "-1", "null", "undefined", "true", "[object Object]",
  "__proto__", "constructor", "toString", "hasOwnProperty", "$1", "${1}", "{{x}}", "<b>", "&amp;", "(", "[", "*", "a & | !", "_",
  "../..", "C:\\path\\to\\x", "file:///x", "javascript:alert(1)", "https://user:pass@127.0.0.1:0/", "//", "?", "#", "%00", "%E0%A4%A",
  "=1+1", "@SUM(A1)", "\ufeffabc", "\ufffe", "\u0007", "\u001b[31m",
];

/** Dates and times at the edges of calendars, clocks, PostgreSQL and JavaScript. */
export const EXTREME_DATES: readonly string[] = [
  "+275760-09-13T00:00:00.000Z", "-271821-04-20T00:00:00.000Z", "0001-01-01T00:00:00Z", "0000-01-01T00:00:00Z", "9999-12-31T23:59:59.999Z",
  "0000-01-01", "0001-01-01", "9999-12-31", "1582-10-10", "1970-01-01", "2028-02-29", "2027-02-29", "2100-02-29", "2026-02-30", "2026-13-01", "2026-00-00",
  "2026-03-29T01:30:00", "2026-03-29T01:30:00+00:00", "2026-10-25T01:30:00+01:00", "2026-10-25T01:30:00+00:00", "2026-03-29", "2026-10-25",
  "2026-12-31T24:00:00Z", "2026-12-31T23:59:60Z", "2026-06-01T10:00:00+14:00", "2026-06-01T10:00:00-12:00", "2026-06-01T10:00:00+23:59", "2026-06-01T10:00:00.123456789Z",
  "2026-06-01T10:00Z", "20260601", "1/2/2026", "2026-W10", "2026-06", "00:00", "24:00", "23:59", "25:61", "01:30", "9:5",
];

/** Numbers at the edges of 16, 32 and 64 bits, of decimals and of sense. */
export const EXTREME_NUMBERS: readonly number[] = [
  2_147_483_648, -1, 0, 9_007_199_254_740_991, 1e308, 0.1 + 0.2, -2_147_483_649, 2_147_483_647, -0, 1, 32_768, 65_536, 1e21, 5e-324, -1e308, 1e-7,
  99_999_999.99, 1.005, 12_345_678_901, -9_007_199_254_740_991, 8.64e15, 8.64e15 + 1, 4_294_967_296, 100, 1_000_000,
];

/** A random text: letters, digits, spaces, punctuation and now and then something from far outside them. */
export function anyText(roll: Dice, longest = 24): string {
  const odd = [NUL, "\ud83d", "\ude00", "é", "😀", "\u200b", "\u0301", "٣", "Ω", "\n", "\t", "\"", "'", "\\", ",", ";", ":", "-", "+", ".", "/", "£", "%", "(", ")"];
  const usual = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789      ";
  let text = "";
  const length = roll.between(0, longest);
  for (let index = 0; index < length; index += 1) {
    text += roll.chance(0.25) ? (odd[roll.between(0, odd.length - 1)] ?? "") : usual.charAt(roll.between(0, usual.length - 1));
  }
  return text;
}
