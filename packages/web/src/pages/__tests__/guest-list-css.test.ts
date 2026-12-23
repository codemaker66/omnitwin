import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ROUND_SEATS_MAX } from "../../lib/guest-list/model.js";
import { computeTableRingLayout } from "../../lib/guest-list/table-ring-layout.js";

// ---------------------------------------------------------------------------
// Where the guest list page draws its keyboard focus, read from the stylesheet
// itself: happy-dom applies no stylesheet, so a page test cannot see a ring.
// The house accessibility audit reads the ring on the focused control itself,
// so the ring must be drawn by that control, and a person must still see the
// one ring they saw before: round the whole count tile, and round the date
// field at each of its stops.
// ---------------------------------------------------------------------------

interface Rule {
  readonly selectors: readonly string[];
  readonly declarations: ReadonlyMap<string, string>;
}

const CSS = readFileSync(resolve("src/pages/GuestListPage.css"), "utf8").replaceAll(/\/\*[\s\S]*?\*\//g, "");
/** The page's own ring for every control it holds. */
const SHARED_RING = ".gl :is(button, input, select, textarea, a):focus-visible";

/** Where the braces that open at `open` close. */
function closing(text: string, open: number): number {
  let depth = 0;
  for (let index = open; index < text.length; index += 1) {
    if (text[index] === "{") depth += 1;
    if (text[index] === "}") {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  throw new Error("Unbalanced braces in GuestListPage.css");
}

/** A selector list split at its top-level commas, so ":is(a, b)" stays whole. */
function selectorList(text: string): string[] {
  const selectors: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] === "(") depth += 1;
    if (text[index] === ")") depth -= 1;
    if (text[index] === "," && depth === 0) {
      selectors.push(text.slice(start, index).trim());
      start = index + 1;
    }
  }
  selectors.push(text.slice(start).trim());
  return selectors.filter((selector) => selector !== "");
}

function rules(body: string): Rule[] {
  const found: Rule[] = [];
  for (const match of body.matchAll(/([^{}]+)\{([^{}]*)\}/gu)) {
    const declarations = new Map<string, string>();
    for (const declaration of (match[2] ?? "").split(";")) {
      const colon = declaration.indexOf(":");
      if (colon === -1) continue;
      declarations.set(declaration.slice(0, colon).trim(), declaration.slice(colon + 1).trim());
    }
    found.push({ selectors: selectorList(match[1] ?? ""), declarations });
  }
  return found;
}

/** The stylesheet with its @-blocks taken out, and each @-block's body by its prelude. */
function split(css: string): { readonly top: string; readonly blocks: ReadonlyMap<string, string> } {
  let top = "";
  const blocks = new Map<string, string>();
  let from = 0;
  for (let at = css.indexOf("@", from); at !== -1; at = css.indexOf("@", from)) {
    const open = css.indexOf("{", at);
    const close = closing(css, open);
    top += css.slice(from, at);
    blocks.set(css.slice(at, open).trim(), css.slice(open + 1, close));
    from = close + 1;
  }
  return { top: top + css.slice(from), blocks };
}

const SHEET = split(CSS);
const TOP = rules(SHEET.top);

function narrow(): Rule[] {
  const body = SHEET.blocks.get("@media (max-width: 900px)");
  if (body === undefined) throw new Error("GuestListPage.css has no 900px block");
  return rules(body);
}

/** The declarations rules matching `applies` end with, later rules winning. */
function cascaded(block: readonly Rule[], applies: (selector: string) => boolean): ReadonlyMap<string, string> {
  const merged = new Map<string, string>();
  for (const rule of block) {
    if (!rule.selectors.some(applies)) continue;
    for (const [property, value] of rule.declarations) merged.set(property, value);
  }
  return merged;
}

function exactly(selector: string): (candidate: string) => boolean {
  return (candidate) => candidate === selector;
}

describe("GuestListPage.css: the notices region", () => {
  it("stays in the page while empty, so a notice that arrives in it is announced, and takes no space then", () => {
    const notices = [...TOP, ...narrow()].filter((rule) => rule.selectors.some((selector) => selector.startsWith(".gl-notices")));
    expect(notices.length).toBeGreaterThan(0);
    for (const rule of notices) {
      expect(rule.declarations.get("display") ?? "").not.toMatch(/^none/u);
      expect(rule.declarations.get("visibility") ?? "").not.toMatch(/^hidden/u);
    }
    expect(cascaded(TOP, exactly(".gl-notices:empty")).get("margin-top")).toBe("0");
  });

  it("keeps a refused move's status region in the Moving group while empty, out of the group's flow", () => {
    const refusal = [...TOP, ...narrow()].filter((rule) => rule.selectors.some((selector) => selector.startsWith(".gl-moving__refusal")));
    for (const rule of refusal) {
      expect(rule.declarations.get("display") ?? "").not.toMatch(/^none/u);
      expect(rule.declarations.get("visibility") ?? "").not.toMatch(/^hidden/u);
    }
    // Visually hidden and out of the grid, so the group's gap does not open round it; still in the accessibility tree.
    const empty = cascaded(TOP, exactly(".gl-moving__refusal:empty"));
    expect([empty.get("position"), empty.get("width"), empty.get("height"), empty.get("overflow"), empty.get("clip-path")])
      .toEqual(["absolute", "1px", "1px", "hidden", "inset(50%)"]);
  });
});

describe("GuestListPage.css: the ledger at a laptop's window", () => {
  it("is never taller than the window less a margin, and hands the wheel on to the page at either end", () => {
    // The journey's wheel case shows it at 1366 x 641, 1536 x 704 and 1920 x 953; this keeps the rule that does it.
    const ledger = cascaded(TOP, exactly(".gl-ledger"));
    expect(ledger.get("overflow")).toBe("auto");
    // Its rows' screen-reader text (position: absolute) is placed against the ledger, not the page.
    expect(ledger.get("position")).toBe("relative");
    expect(ledger.get("max-height")).toBe("calc(100dvh - 48px)");
    expect(ledger.get("min-height")).toBe("min(440px, calc(100dvh - 48px))");
    const containing = [...TOP, ...narrow()]
      .filter((rule) => rule.selectors.some((selector) => selector.startsWith(".gl-ledger")))
      .flatMap((rule) => [...rule.declarations].filter(([property]) => property.startsWith("overscroll-behavior")));
    expect(containing).toEqual([]);
    // Under 900px the ledger keeps the bounds it had.
    const phone = cascaded(narrow(), exactly(".gl-ledger"));
    expect([phone.get("flex"), phone.get("min-height"), phone.get("max-height")]).toEqual(["none", "0", "70vh"]);
  });
});

describe("GuestListPage.css: keyboard focus", () => {
  it("draws the house ring on a focused count button itself, and on nothing else for it", () => {
    const ring = cascaded(TOP, (selector) => selector === SHARED_RING || /\.gl-count__button:focus-visible$/u.test(selector));
    expect(ring.get("outline")).toBe("var(--vv-focus-ring)");
    expect(ring.get("outline-offset")).toBe("2px");
    const elsewhere = [...TOP, ...narrow()].flatMap((rule) => rule.selectors).filter((selector) => selector.includes(":has(.gl-count__button:focus"));
    expect(elsewhere).toEqual([]);
  });

  it("lays the count button over its whole tile, the tile's left edge included, so its ring is the tile's ring", () => {
    const button = cascaded(TOP, exactly(".gl-count__button"));
    expect(button.get("position")).toBe("absolute");
    expect(button.get("inset")).toBe("0");
    // A tile with a 1px left edge has its button reach over that edge; a tile without one does not.
    expect(cascaded(TOP, exactly(".gl-count")).get("border-left")).toMatch(/^1px solid /u);
    expect(cascaded(TOP, exactly(".gl-count:first-child")).get("border-left")).toBe("0");
    expect(cascaded(TOP, exactly(".gl-count:not(:first-child) > dd > .gl-count__button")).get("left")).toBe("-1px");
    expect(cascaded(narrow(), exactly(".gl-count:nth-child(3)")).get("border-left")).toBe("0");
    expect(cascaded(narrow(), exactly(".gl-count:nth-child(3) > dd > .gl-count__button")).get("left")).toBe("0");
    // The number keeps the 44px it had as the button, so the tile, and the button over it, keep their height.
    expect(cascaded(TOP, exactly(".gl-count__value")).get("min-height")).toBe("44px");
  });

  it("keeps the house ring on the date field while any part of it has focus, its calendar icon included", () => {
    // Chromium measured (Task 12's probe): with the calendar icon focused, the field is the active element but
    // matches neither :focus nor :focus-visible, so only :focus-within reaches it there.
    const within = cascaded(TOP, exactly(".gl .gl-date__input:focus-within"));
    expect(within.get("outline")).toBe("var(--vv-focus-ring)");
    expect(within.get("outline-offset")).toBe("2px");
  });
});

describe("GuestListPage.css: a round table on a 360 px phone", () => {
  /** A side's length in px: 0, or a px length. Anything else throws, so a value this test cannot read is seen. */
  const length = (word: string | undefined): number => {
    if (word === "0") return 0;
    const match = /^(\d+(?:\.\d+)?)px$/u.exec(word ?? "");
    if (match === null) throw new Error(`not a px length: ${String(word)}`);
    return Number(match[1]);
  };

  /** The rules that apply at 360 px, in the order they cascade: the top level, then each max-width block that holds. */
  const at360 = (): readonly Rule[] => {
    const applying: Rule[] = [...TOP];
    for (const [prelude, body] of SHEET.blocks) {
      const maxWidth = /^@media \(max-width: (\d+)px\)$/u.exec(prelude);
      if (maxWidth !== null && Number(maxWidth[1]) >= 360) applying.push(...rules(body));
    }
    return applying;
  };

  /**
   * The inline padding (start and end) an element matched by exactly `selector` ends with at 360 px. Every
   * form is read as CSS reads it: `padding` by its count of values (one: every side; two: block, then
   * inline; three: top, inline, bottom; four: top, right, bottom, left), `padding-inline` by its one or
   * two, and the longhands. Only the values that win are read as lengths.
   */
  const inlinePadding = (selector: string): { readonly start: number; readonly end: number } => {
    let start = "0";
    let end = "0";
    for (const rule of at360()) {
      if (!rule.selectors.includes(selector)) continue;
      for (const [property, value] of rule.declarations) {
        const words = value.trim().split(/\s+/u);
        if (property === "padding") {
          if (words.length > 4) throw new Error(`padding takes one to four values: ${value}`);
          const right = words.length === 1 ? words[0] : words[1];
          const left = words.length === 4 ? words[3] : right;
          start = left ?? "";
          end = right ?? "";
        } else if (property === "padding-inline") {
          if (words.length > 2) throw new Error(`padding-inline takes one or two values: ${value}`);
          start = words[0] ?? "";
          end = words[1] ?? words[0] ?? "";
        } else if (property === "padding-left" || property === "padding-inline-start") {
          start = value.trim();
        } else if (property === "padding-right" || property === "padding-inline-end") {
          end = value.trim();
        }
      }
    }
    return { start: length(start), end: length(end) };
  };

  /** The width of a border shorthand such as `3px solid transparent`: its one length. */
  const borderWidth = (value: string | undefined): number => {
    const lengths = (value ?? "").trim().split(/\s+/u).filter((word) => word === "0" || /px$/u.test(word));
    if (lengths.length !== 1) throw new Error(`not one border width: ${String(value)}`);
    return length(lengths[0]);
  };

  it("gives an open table's ring the row's full width, and leaves it a stage a 12-seat Initials round fits at three quarters of its size", () => {
    const phone = SHEET.blocks.get("@media (max-width: 400px)");
    const small = SHEET.blocks.get("@media (max-width: 520px)");
    if (phone === undefined || small === undefined) throw new Error("GuestListPage.css has no 400px or 520px block");
    const at520 = rules(small);
    // Below 520 px an open table's name and count stay beside its tile, and its detail (the ring among
    // it) runs under both, across the whole row: without these the ring loses the tile's column.
    expect(cascaded(at520, exactly('.gl-table[data-open="true"] .gl-table__main')).get("display")).toBe("contents");
    expect(cascaded(at520, exactly('.gl-table[data-open="true"] .gl-table__detail')).get("grid-column")).toBe("1 / -1");
    // The side space at 360 px: the page, the sheet, an open table's row with its left border, and the
    // ring card with its two borders.
    const sides = (selector: string): number => {
      const padding = inlinePadding(selector);
      return padding.start + padding.end;
    };
    const row = sides(".gl-table") + borderWidth(cascaded(at360(), exactly(".gl-table")).get("border-left"));
    const card = sides(".gl-ring-card") + 2 * borderWidth(cascaded(at360(), exactly(".gl-ring-card")).get("border"));
    const stage = 360 - sides(".gl") - sides(".gl-sheet") - row - card;
    const needs = Math.ceil(computeTableRingLayout("round", ROUND_SEATS_MAX, { avatarSize: 44 }).width * 0.75);
    expect(stage).toBeGreaterThanOrEqual(needs);
  });
});
