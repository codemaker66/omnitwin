// Reading the API's own source in a test, as code: what a comment or a string
// says is never read as a call, a bracket or a throw.

/** The text with its strings and comments blanked, so brackets in them are not counted. Same length as the text. */
export function codeOnly(text: string): string {
  let out = "";
  let at = 0;
  while (at < text.length) {
    const two = text.slice(at, at + 2);
    const one = text.charAt(at);
    if (two === "//") {
      const end = text.indexOf("\n", at);
      const stop = end === -1 ? text.length : end;
      out += " ".repeat(stop - at);
      at = stop;
    } else if (two === "/*") {
      const end = text.indexOf("*/", at + 2);
      const stop = end === -1 ? text.length : end + 2;
      out += text.slice(at, stop).replace(/[^\n]/gu, " ");
      at = stop;
    } else if (one === "\"" || one === "'" || one === "`") {
      let stop = at + 1;
      while (stop < text.length && text.charAt(stop) !== one) stop += text.charAt(stop) === "\\" ? 2 : 1;
      out += " ".repeat(Math.min(stop + 1, text.length) - at);
      at = stop + 1;
    } else {
      out += one;
      at += 1;
    }
  }
  return out;
}
