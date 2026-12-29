// ---------------------------------------------------------------------------
// What a client wrote that nobody at the venue has opened yet (T-1117), as one
// line quotes it: on the Day Board's strip and list, and on the first screen.
// The request's own card shows the messages whole.
// ---------------------------------------------------------------------------

/** What fits a line beside the request it is about. */
const LINE_MAX = 120;

/** `“Two are broken.”`, on one line, the end left out of more than it holds. */
export function quoteUnheard(words: string, max: number = LINE_MAX): string {
  const line = words.replaceAll(/\s+/gu, " ").trim();
  // By code points, as the API clips: half of an emoji would be a broken mark.
  const letters = Array.from(line);
  return `“${letters.length <= max ? line : `${letters.slice(0, max - 1).join("").trimEnd()}…`}”`;
}
