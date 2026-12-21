import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// The When ribbon's foot is one row, and what gives way when the row is short
// does so in turn. That order lives in its style sheet alone, which the
// component suite does not load, so these cases read the rules themselves: a
// change to them is then a change someone meant. The lab's browser steps show
// what the rules draw at four window widths.
const css = readFileSync(resolve("src/components/editor/cockpit/when-ribbon.css"), "utf8").replace(/\r\n/gu, "\n");

/** The declarations of the rule with exactly this selector, or "" when there is none. */
function declarations(selector: string): string {
  const start = css.indexOf(`\n${selector} {`);
  if (start < 0) return "";
  const open = css.indexOf("{", start);
  const close = css.indexOf("}", open);
  return css.slice(open + 1, close);
}

/** How readily the item gives way: its flex shrink, read from `flex: 0 <shrink> auto`. */
function shrinkOf(selector: string): number {
  const found = /flex:\s*0\s+([\d.]+)\s+auto/u.exec(declarations(selector));
  return found?.[1] === undefined ? Number.NaN : Number(found[1]);
}

describe("the When ribbon's foot gives way in turn", () => {
  it("the disclosure gives way first, then the price, then the work in hand, and the legend last", () => {
    const disclosure = shrinkOf(".when-ribbon__foot > .when-ribbon__disclosure");
    const price = shrinkOf(".when-ribbon__foot > .when-ribbon__price");
    const work = shrinkOf(".when-ribbon__foot > .vv-activity-status");
    const legend = shrinkOf(".when-ribbon__foot > .when-ribbon__legend");
    expect([disclosure, price, work, legend].every(Number.isFinite)).toBe(true);
    expect(disclosure).toBeGreaterThan(price);
    expect(price).toBeGreaterThan(work);
    expect(work).toBeGreaterThan(legend);
  });

  it("the price keeps its amount, and the work in hand its mark and first letter: each has a floor", () => {
    expect(declarations(".when-ribbon__foot > .when-ribbon__price")).toMatch(/min-width:\s*3\.75rem;/u);
    expect(declarations(".when-ribbon__foot > .vv-activity-status")).toMatch(/min-width:\s*3\.75rem;/u);
  });

  it("while a save is out beside \"Confirm this time\", the price gives way wholly to the working line", () => {
    expect(declarations(".when-ribbon__foot > .vv-activity-status ~ .when-ribbon__price:has(~ .when-ribbon__button)")).toMatch(/min-width:\s*0;/u);
  });

  it("the buttons never give way, and the row keeps one height in every state", () => {
    expect(declarations(".when-ribbon__foot > .when-ribbon__button,\n.when-ribbon__foot > .when-ribbon__toggle")).toMatch(/flex:\s*none;/u);
    expect(declarations(".when-ribbon__foot")).toMatch(/height:\s*1\.25rem;/u);
  });
});
