// ---------------------------------------------------------------------------
// Free text that names an erased person (release audit people-privacy-5).
//
// Staff-facing rows the venue keeps after an erasure (a deal, a released hold
// in the Diary, its event, a proposal) were titled from the enquiry, for
// example "Wedding — Morag Smith" or "morag@example.com — Dinner". The row
// stays, because it is the venue's own record of work done; the person's name
// and addresses leave its text. Only whole words are replaced, so "Al" never
// turns "Hall" into "HErased", and the longest names go first, so "Morag
// Smith" becomes one "Erased", not two.
// ---------------------------------------------------------------------------

export const ERASED_TEXT = "Erased";

/** Letters and digits in any script: a name only matches as a whole word. */
const WORD_EDGE_BEFORE = "(?<![\\p{L}\\p{N}])";
const WORD_EDGE_AFTER = "(?![\\p{L}\\p{N}])";
/** An address can end another person's: "smith@example.test" is the end of
 *  "anna.smith@example.test", which is Anna's. So it matches only where no
 *  letter or digit stands before it, nor one joined to it by the marks an
 *  address is written with; a dash or a full stop alone before it is not
 *  part of one. An address has 64 characters before its "@" at most. */
const ADDRESS_EDGE_BEFORE = "(?<![\\p{L}\\p{N}][._%+'-]{0,63})";

function escapeForPattern(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

/** Whether the value is an email address (matched in any case). */
export function isAddress(value: string): boolean {
  return value.includes("@");
}

/** Whether a name field holds a phone number and nothing else: a caller who
 *  gave no name is filed under the number they rang from (T-1024). */
export function isNumberForAName(value: string): boolean {
  const digits = value.replace(/\D/gu, "").length;
  return digits >= 6 && digits <= 15 && /^\+?[\d\s().-]+(?:,?\s*\(?(?:extension|extn|ext|x)\.?\s*\d+\s*\)?)?$/iu.test(value);
}

/**
 * The names and addresses to take out of text, longest first.
 *   - A name is a full name: two words or more, each of two letters or more
 *     once its full stop is set aside ("Isla Erasable", "M. Erasable" is not).
 *     A single word ("May", "Will", "Rose") is a word in other people's
 *     sentences too, and an initial matches far too much.
 *   - Names are kept in every casing they were written in, because a name
 *     only matches as written: "isla erasable" typed into an enquiry is
 *     reworded where it was copied, beside "Isla Erasable" on the record.
 *   - Addresses are matched in any case, so one lower-cased copy each.
 *   - A phone number somebody is filed under is their name: a deal or a hold
 *     made for them is titled by it, as it was written there.
 */
export function namesToErase(values: readonly (string | null | undefined)[]): readonly string[] {
  const letters = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  const long = (word: string): boolean => [...letters.segment(word.replace(/\.$/u, ""))].length >= 2;
  const seen = new Set<string>();
  for (const value of values) {
    const name = value?.trim().replace(/\s+/gu, " ") ?? "";
    if (isAddress(name)) {
      if (long(name)) seen.add(name.toLowerCase());
      continue;
    }
    const words = name.split(" ");
    if (isNumberForAName(name) || (words.length >= 2 && words.every(long))) seen.add(name);
  }
  return [...seen].sort((a, b) => b.length - a.length || (a < b ? -1 : a > b ? 1 : 0));
}

/** Whether a field that holds only a name (an accepted name, a signature, a
 *  change's client label, a day-of contact) is one of the full names, in any
 *  case and spacing: "isla erasable" typed on a share page is her. The
 *  "Will Smith will call" risk that keeps text matching as written does not
 *  arise in a field that is nothing but a name. */
export function isOnlyName(text: string | null, names: readonly string[]): boolean {
  if (text === null) return false;
  const typed = text.trim().replace(/\s+/gu, " ").toLowerCase();
  return typed.length > 0 && names.some((name) => !isAddress(name) && name.toLowerCase() === typed);
}

/** Whether the text names them, in any case: a bank prints a payer's reference
 *  in capitals ("JANE SMITH DEPOSIT"), and a client types it as they like.
 *  For words that are taken out whole, where a name is never put back into a
 *  sentence; the names are full ones, so "will call" is nobody's. */
export function namesThem(text: string | null, names: readonly string[]): boolean {
  if (text === null) return false;
  return withoutNames(text, names) !== text || wholeWords(names.filter((name) => !isAddress(name)), "iu")?.test(text) === true;
}

/** LIKE patterns for a cheap SQL-side test before the exact one: does the
 *  text hold any of the names, anywhere? The caller lowers both sides in the
 *  database (`lower(column) like lower(pattern)`), so one case mapping applies
 *  to both, and every row withoutNames would change passes. */
export function mentionPatterns(names: readonly string[]): readonly string[] {
  return names.map((name) => `%${name.replace(/[\\%_]/gu, "\\$&").replace(/ /gu, "%")}%`);
}

/** The same for a search in any case, before `namesThem`. A database set up by
 *  plain "C" rules lowers A to Z and no other letter, so "JOSÉ" would never
 *  meet "josé" there: every other letter in a name stands for anything. */
export function mentionPatternsInAnyCase(names: readonly string[]): readonly string[] {
  return mentionPatterns(names).map((pattern) => pattern.replace(/[^ -~]+/gu, "%"));
}

/** LIKE patterns for the names inside JSON text (a jsonb value cast to text),
 *  where a double quote or a backslash in a name is escaped: each name as
 *  written and as JSON writes it. */
export function jsonTextPatterns(names: readonly string[]): readonly string[] {
  return [...new Set([...mentionPatterns(names), ...mentionPatterns(names.map((name) => JSON.stringify(name).slice(1, -1)))])];
}

function wholeWords(names: readonly string[], flags: string, edgeBefore = WORD_EDGE_BEFORE): RegExp | null {
  if (names.length === 0) return null;
  const alternatives = names.map((name) => escapeForPattern(name).replace(/ /gu, "\\s+")).join("|");
  return new RegExp(`${edgeBefore}(?:${alternatives})${WORD_EDGE_AFTER}`, flags);
}

/**
 * The text with every whole-word occurrence of the names replaced by
 * "Erased", and runs of "Erased" left by a name in parts joined into one.
 * A name matches as written (capitals and all), so a client called "Will
 * Smith" never touches "will call back"; an address matches in any case, and
 * never the end of another person's.
 * Null and text without a name come back unchanged (the same string), so
 * callers can tell nothing changed.
 */
export function withoutNames(text: string | null, names: readonly string[]): string | null {
  if (text === null || names.length === 0) return text;
  const patterns = [
    wholeWords(names.filter((name) => !isAddress(name)), "gu"),
    wholeWords(names.filter(isAddress), "giu", ADDRESS_EDGE_BEFORE),
  ].flatMap((pattern) => (pattern === null ? [] : [pattern]));
  if (!patterns.some((pattern) => pattern.test(text))) return text;
  let rewritten = text;
  for (const pattern of patterns) {
    pattern.lastIndex = 0;
    rewritten = rewritten.replace(pattern, ERASED_TEXT);
  }
  return rewritten.replace(new RegExp(`${ERASED_TEXT}(?:[\\s,&]+${ERASED_TEXT})+`, "gu"), ERASED_TEXT);
}

/** The value with every string in it, at any depth, without the names; the
 *  same value when nothing changed. Keys are left as they are. */
export function deepWithoutNames<T>(value: T, names: readonly string[]): T {
  if (typeof value === "string") return (withoutNames(value, names) ?? value) as T;
  if (Array.isArray(value)) {
    const items: unknown[] = value;
    const mapped = items.map((item) => deepWithoutNames(item, names));
    return (mapped.some((item, index) => item !== items[index]) ? mapped : value) as T;
  }
  if (typeof value === "object" && value !== null) {
    const entries = Object.entries(value);
    const mapped = entries.map(([key, item]) => [key, deepWithoutNames(item, names)] as const);
    return (mapped.some(([, item], index) => item !== entries[index]?.[1]) ? Object.fromEntries(mapped) : value) as T;
  }
  return value;
}
