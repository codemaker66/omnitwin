/**
 * One line of Markdown read as CommonMark 0.31 reads code spans (section 6.1):
 * a run of n backticks opens a span that the next run of exactly n closes, and
 * a run with no closer is plain text. Returns the text outside the spans, and
 * each span's content as rendered (one space dropped from each end when both
 * ends are spaces and it is not all spaces). Shared by the tests of review.md
 * and of the night shift's pull-request body.
 */
export function codeSpans(line: string): { readonly outside: string; readonly spans: readonly string[] } {
  const runAt = (at: number): number => {
    let end = at;
    while (line[end] === "`") end += 1;
    return end - at;
  };
  let outside = "";
  const spans: string[] = [];
  for (let at = 0; at < line.length; ) {
    if (line[at] !== "`") {
      outside += line[at] ?? "";
      at += 1;
      continue;
    }
    const length = runAt(at);
    let close = -1;
    for (let next = at + length; next < line.length; ) {
      if (line[next] !== "`") next += 1;
      else if (runAt(next) === length) {
        close = next;
        break;
      } else next += runAt(next);
    }
    if (close === -1) {
      outside += line.slice(at, at + length);
      at += length;
      continue;
    }
    const content = line.slice(at + length, close);
    spans.push(content.length > 1 && content.startsWith(" ") && content.endsWith(" ") && content.trim() !== "" ? content.slice(1, -1) : content);
    at = close + length;
  }
  return { outside, spans };
}

/**
 * Every line of a Markdown text outside its fenced blocks (a fence of three or
 * more backticks, with or without an info string, closed by the same fence),
 * each read with codeSpans, and the content of every code span on them.
 * `unclosed` is true when the text ends inside a fence.
 */
export function outsideFences(text: string): {
  readonly lines: readonly { readonly line: string; readonly outside: string }[];
  readonly spans: readonly string[];
  readonly unclosed: boolean;
} {
  const lines: { line: string; outside: string }[] = [];
  const spans: string[] = [];
  let fence: string | null = null;
  for (const line of text.split("\n")) {
    if (fence !== null) {
      if (line === fence) fence = null;
      continue;
    }
    const open = /^(`{3,})[a-z]*$/u.exec(line);
    if (open !== null) {
      fence = open[1] ?? null;
      continue;
    }
    const read = codeSpans(line);
    lines.push({ line, outside: read.outside });
    spans.push(...read.spans);
  }
  return { lines, spans, unclosed: fence !== null };
}
