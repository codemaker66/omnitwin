/** The first `max` characters of a text, as PostgreSQL and the shared schemas
 *  count them: whole characters, never half of one. `slice` counts an emoji or
 *  a rarer letter as two, and cuts a name the column would have held. */
export function cutToCharacters(text: string, max: number): string {
  if (text.length <= max) return text;
  return Array.from(text).slice(0, max).join("");
}
