import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// ---------------------------------------------------------------------------
// Focus can be seen on a date or time field. Such a field is typed in its
// parts (day, month, year; hours, minutes); measured in Chrome on 9 December,
// tabbing into one drew no ring at all, on Event Architect's "Preferred date",
// "Start time" and "End time" and the Day Board's "Day", because the house
// ring is drawn for keyboard-visible focus, which the field does not count as
// while a part of it has the focus. The house ring is drawn on such a field
// whenever it holds the focus, as on a text field, and weighs no more than
// input:focus (its kinds inside :where), so a focus style a form gives its own
// fields by class still wins.
// happy-dom applies no stylesheet, so this reads the rules the browser will
// and asks the DOM which fields their selectors reach.
// ---------------------------------------------------------------------------

const KINDS = ["date", "time", "datetime-local", "month", "week"] as const;

/** Each top-level rule of the sheet: its selectors and its declarations. */
async function rules(): Promise<{ readonly selectors: readonly string[]; readonly body: string }[]> {
  const css = (await readFile(resolve("src/global.css"), "utf8")).replace(/\/\*[\s\S]*?\*\//gu, "");
  return css.split("}").map((block) => {
    const [head = "", body = ""] = block.split("{");
    return { selectors: head.split(/,(?![^(]*\))/u).map((part) => part.trim()).filter(Boolean), body: body.replace(/\s+/gu, " ") };
  });
}

describe("a date or time field shows where the focus is", () => {
  it("wears the house ring whenever it, or a part of it, holds the focus", async () => {
    const ringed = new Set<string>();
    for (const { selectors, body } of await rules()) {
      if (!body.includes("outline: var(--vv-focus-ring)") || !body.includes("box-shadow: var(--vv-focus-halo)")) continue;
      for (const selector of selectors) {
        // Only a rule for focus of any kind: the keyboard-visible kind is the one the field misses.
        if (!/:focus(?!-visible)/u.test(selector)) continue;
        // The fields it reaches, with the focus part taken off; a :where list
        // is read one selector at a time.
        const reached = selector.replace(/:is\(:focus, :focus-within\)|:focus-within|:focus/gu, "");
        const inner = /^input:where\((.*)\)$/u.exec(reached)?.[1];
        const each = inner === undefined ? [reached] : inner.split(",").map((part) => `input${part.trim()}`);
        for (const kind of KINDS) {
          const field = document.createElement("input");
          field.type = kind;
          if (each.some((one) => field.matches(one))) ringed.add(kind);
        }
      }
    }
    expect([...ringed].sort()).toEqual([...KINDS].sort());
  });

  it("weighs no more than input:focus, so a form's own focus style for its fields still wins", async () => {
    const weights: string[] = [];
    for (const { selectors, body } of await rules()) {
      if (!body.includes("outline: var(--vv-focus-ring)")) continue;
      for (const selector of selectors) if (/\[type="(date|time|week|month|datetime-local)"\]/u.test(selector)) weights.push(selector);
    }
    expect(weights.length).toBeGreaterThan(0);
    for (const selector of weights) expect(selector).toMatch(/^input:where\([^)]*\):is\(:focus, :focus-within\)$/u);
  });
});
