// ---------------------------------------------------------------------------
// whole-characters — cutting typed text to a length without splitting a
// character in two.
//
// A length limit counts UTF-16 units, as String.length does, and a character
// outside the Basic Multilingual Plane (most emoji) takes two. Cutting between
// the two leaves half of a surrogate pair, which PostgreSQL cannot store: a
// note or label so cut would be refused by the change record. This keeps the
// whole character or none of it.
// ---------------------------------------------------------------------------

/** The text cut to at most `max` UTF-16 units, one fewer when the cut would
 *  fall between the two halves of a surrogate pair. */
export function cutToLength(text: string, max: number): string {
  if (text.length <= max) return text;
  const last = text.charCodeAt(max - 1);
  return text.slice(0, last >= 0xd800 && last <= 0xdbff ? max - 1 : max);
}
