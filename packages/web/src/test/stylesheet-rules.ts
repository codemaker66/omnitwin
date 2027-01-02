import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// ---------------------------------------------------------------------------
// Reads a stylesheet as its rules, for the tests of what the sheet itself
// promises: a page test lays nothing out, so it can show an element is there
// but not that a rule keeps it in view or on paper.
// ---------------------------------------------------------------------------

export interface Rule {
  readonly selectors: readonly string[];
  readonly declarations: ReadonlyMap<string, string>;
}

/** A stylesheet of this package, its comments taken out. */
export function sheetText(path: string): string {
  return readFileSync(resolve(path), "utf8").replaceAll(/\/\*[\s\S]*?\*\//g, "");
}

/** The text inside the braces that open at `open`, braces balanced. */
function braced(text: string, open: number): string {
  let depth = 0;
  for (let index = open; index < text.length; index += 1) {
    if (text[index] === "{") depth += 1;
    if (text[index] === "}") {
      depth -= 1;
      if (depth === 0) return text.slice(open + 1, index);
    }
  }
  throw new Error("Unbalanced braces in the stylesheet");
}

/** The body of every block whose prelude matches `prelude`. Write \s where the
 *  sheet may be spaced otherwise: "@media (max-width:760px)" is the same block. */
export function atBlocks(css: string, prelude: RegExp): readonly string[] {
  return [...css.matchAll(new RegExp(prelude.source, "gu"))]
    .map((match) => braced(css, css.indexOf("{", match.index)));
}

/** The plain rules in a block: "a, b { x: y; }". A selector is cut at every
 *  comma, so one with a comma inside, ":is(a, b)", is not found by its name. */
export function rules(body: string): readonly Rule[] {
  const found: Rule[] = [];
  for (const match of body.matchAll(/([^{}]+)\{([^{}]*)\}/gu)) {
    const declarations = new Map<string, string>();
    for (const declaration of (match[2] ?? "").split(";")) {
      const colon = declaration.indexOf(":");
      if (colon === -1) continue;
      declarations.set(declaration.slice(0, colon).trim(), declaration.slice(colon + 1).trim());
    }
    // A selector's whitespace collapsed, so a selector split over lines is
    // the selector a test names.
    found.push({ selectors: (match[1] ?? "").split(",").map((selector) => selector.trim().replaceAll(/\s+/gu, " ")).filter((selector) => selector !== ""), declarations });
  }
  return found;
}

/** The declarations a selector ends with in a block, later rules winning. */
export function cascaded(block: readonly Rule[], selector: string): ReadonlyMap<string, string> {
  const merged = new Map<string, string>();
  for (const rule of block) {
    if (!rule.selectors.includes(selector)) continue;
    for (const [property, value] of rule.declarations) merged.set(property, value);
  }
  return merged;
}
