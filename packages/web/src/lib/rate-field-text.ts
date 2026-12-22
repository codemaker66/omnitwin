// ---------------------------------------------------------------------------
// What a Costs lens rate field reads its text as: one figure at the start of
// the text and the tails a rate may carry, and whether text it does not read
// yet is still on its way to a figure. Pure, so it is tested on its own.
// ---------------------------------------------------------------------------

import { parsePoundsToMinor } from "./money-input.js";

/**
 * One figure at the start of a rate's text, after one optional "£" and
 * spaces, then whatever follows it. The figure is whole pounds, plain or in
 * full thousands form whose first group does not start with 0 ("2,800"),
 * with a point and up to two decimals or a trailing point while the pence
 * are still to come ("42."), or a point and one or two decimals alone (".5").
 */
const LEADING_FIGURE = /^(?:£\s*)?((?:[1-9]\d{0,2}(?:,\d{3})+|\d+)(?:\.\d{0,2})?|\.\d{1,2})(.*)$/su;

/** A tail may begin, after any spaces, with "/", "+" or "pp" as a whole word in either case. */
const TAIL_START = /^\s*(?:\/|\+|pp(?![\p{L}\p{N}_]))/iu;

/** What may follow the figure: nothing, or text with no number of any kind
 *  that begins, after any spaces, with "/", "+" or "pp" ("45/hr", "45 + VAT",
 *  "45 pp"). Plain words are not read ("2800 p.a.", "120 guests"). */
function isTailAfterAFigure(tail: string): boolean {
  return tail === "" || (TAIL_START.test(tail) && !/\p{N}/u.test(tail));
}

/**
 * The pence a rate field's text stands for, or null when it stands for none.
 * Empty text is 0. Otherwise the text must be one figure at its start (see
 * LEADING_FIGURE) followed only by a tail isTailAfterAFigure takes; anything
 * else stands for no amount, so a time ("12:30", "7.30 pm"), a date
 * ("12/6/27", "12 June"), a range ("40-50"), pence ("50p", "50 pence"), a
 * sign ("-42"), brackets, another currency ("45 euros", or a euro or dollar
 * sign before the figure), an exponent
 * ("1e3"), a stray key ("2800#"), a second figure ("42 50") or any word after
 * a space is not read as some number of pounds. The figure is the pounds
 * parser's to read, so its limits (seven digits of pounds) hold here too.
 */
export function rateFieldMinor(text: string): number | null {
  const trimmed = text.trim();
  if (trimmed === "") return 0;
  const match = LEADING_FIGURE.exec(trimmed);
  const figure = match?.[1];
  if (figure === undefined || !isTailAfterAFigure(match?.[2] ?? "")) return null;
  const plain = figure.replace(/,/gu, "");
  const pounds = plain.startsWith(".") ? `0${plain}` : plain.endsWith(".") ? plain.slice(0, -1) : plain;
  return parsePoundsToMinor(pounds);
}

/**
 * What a rate's text may still be on its way to: one more digit, two or
 * three for a thousands group, or the second "p" of "pp". With these, every
 * proper beginning of a text the field reads is itself read or completed by
 * one of them ("£" and "." by a digit, "2," by "000", "2,8" by "00", "45p" by
 * "p"); without any one of them that stops being so.
 */
export const FIGURE_ENDINGS = ["0", "00", "000", "p"] as const;

/**
 * Whether text that stands for no amount is still on its way to a figure:
 * one of FIGURE_ENDINGS added would make it read ("2,8" on the way to
 * "2,800"). The field already reads "42." as a figure in progress; this
 * extends that to text that cannot be read yet. It is judged by the reader
 * itself, so there is no second grammar to drift from it.
 */
export function isFigureInProgress(text: string): boolean {
  return rateFieldMinor(text) === null && FIGURE_ENDINGS.some((ending) => rateFieldMinor(`${text}${ending}`) !== null);
}
