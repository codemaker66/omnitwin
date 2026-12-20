import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// What the When ribbon's style sheet draws for what it says: the say line, the
// note that stands in for the bar, and a button that cannot be pressed.
// The component suite does not load the sheet, so these cases read its rules
// (as the foot's cases do): a change to them is then a change someone meant.
// The lab's browser frames show what they draw.
const css = readFileSync(resolve("src/components/editor/cockpit/when-ribbon.css"), "utf8").replace(/\r\n/gu, "\n");

/** The declarations of the rule with exactly this selector, or "" when there is none. */
function declarations(selector: string): string {
  const start = css.indexOf(`\n${selector} {`);
  if (start < 0) return "";
  const open = css.indexOf("{", start);
  const close = css.indexOf("}", open);
  return css.slice(open + 1, close);
}

/** One property's value in the rule with exactly this selector, or "" when it is not set there. */
function valueOf(selector: string, property: string): string {
  const found = new RegExp(`(?:^|[;\\s])${property}:\\s*([^;]+);`, "u").exec(declarations(selector));
  return found?.[1]?.trim() ?? "";
}

/** The alpha of an rgba() colour. */
function alphaOf(colour: string): number {
  const found = /rgba\([^)]*,\s*([\d.]+)\)/u.exec(colour);
  return found?.[1] === undefined ? Number.NaN : Number(found[1]);
}

describe("the When ribbon's say line", () => {
  it("never leaves one word alone on the last line of a question or a sentence", () => {
    expect(valueOf(".when-ribbon__confirm,\n.when-ribbon__notice", "text-wrap")).toBe("pretty");
  });

  it("puts what is said of a typed time on a line of its own, under what is said of the bar", () => {
    expect(valueOf(".when-ribbon__aside", "flex-basis")).toBe("100%");
  });
});

describe("the note that stands in for the bar", () => {
  it("is as legible as the day beside it, and whole", () => {
    expect(alphaOf(valueOf(".when-ribbon__note--alone", "color"))).toBeGreaterThanOrEqual(alphaOf(valueOf(".when-ribbon__day", "color")));
    expect(valueOf(".when-ribbon__note--alone", "font-size")).toBe(valueOf(".when-ribbon__day", "font-size"));
    expect(valueOf(".when-ribbon__note--alone", "white-space")).toBe("normal");
    // The faint hint keeps its own look.
    expect(alphaOf(valueOf(".when-ribbon__note", "color"))).toBeLessThan(alphaOf(valueOf(".when-ribbon__note--alone", "color")));
  });
});

describe("a button that cannot be pressed now", () => {
  it("looks it, beside the sentence that says why", () => {
    expect(Number(valueOf(".when-ribbon__button:disabled", "opacity"))).toBeLessThan(0.6);
    expect(valueOf(".when-ribbon__button:disabled", "cursor")).toBe("default");
  });
});
