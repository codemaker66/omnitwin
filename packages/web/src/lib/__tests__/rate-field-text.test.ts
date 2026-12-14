import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { FIGURE_ENDINGS, isFigureInProgress, rateFieldMinor } from "../rate-field-text.js";

// ---------------------------------------------------------------------------
// The rate field leaves text unmarked while it is on its way to a figure:
// unread now, but read once one of FIGURE_ENDINGS is added. That is only safe
// if the endings are complete: every proper beginning of a text the field
// reads must itself be read or on its way, or typing a good figure would show
// the mark on the way to it. These cases walk every text up to DEPTH
// characters over the characters the reader cares about, and hand-written
// long texts beyond that depth.
// ---------------------------------------------------------------------------

/** Digits, the figure's marks, the tail's marks, a letter, and marks the reader refuses. */
const ALPHABET = ["0", "1", ",", ".", "£", " ", "p", "P", "/", "+", "h", "_", "#", "½"] as const;
/** Every text of one to this many characters is walked: 14 + 14^2 + … + 14^6, 8,108,730 texts. */
const DEPTH = 6;

interface Step {
  readonly text: string;
  readonly read: boolean;
  onItsWay?: boolean;
}

function onItsWay(step: Step): boolean {
  step.onItsWay ??= isFigureInProgress(step.text);
  return step.onItsWay;
}

/** Every proper beginning of a readable text that is neither read nor on its way. */
function walkFailures(depth: number): { readonly readable: number; readonly failures: readonly string[] } {
  const failures: string[] = [];
  const path: Step[] = [];
  let readable = 0;
  const visit = (text: string): void => {
    const step: Step = { text, read: rateFieldMinor(text) !== null };
    path.push(step);
    if (step.read) {
      readable += 1;
      for (let i = 0; i < path.length - 1; i += 1) {
        const before = path[i];
        if (before !== undefined && !before.read && !onItsWay(before) && failures.length < 20) {
          failures.push(`${JSON.stringify(before.text)} of ${JSON.stringify(text)}`);
        }
      }
    }
    if (text.length < depth) for (const c of ALPHABET) visit(text + c);
    path.pop();
  };
  for (const c of ALPHABET) visit(c);
  return { readable, failures };
}

function beginningsNotOnTheirWay(text: string): readonly string[] {
  const found: string[] = [];
  for (let i = 1; i < text.length; i += 1) {
    const before = text.slice(0, i);
    if (rateFieldMinor(before) === null && !isFigureInProgress(before)) found.push(before);
  }
  return found;
}

describe("the rate field's reader: text on its way to a figure", () => {
  it(`finds every proper beginning of a readable text read or on its way, over every text of up to ${String(DEPTH)} characters`, () => {
    const { readable, failures } = walkFailures(DEPTH);
    expect(failures).toEqual([]);
    expect(readable, "the walk reaches readable texts").toBeGreaterThan(100_000);
  });

  it("finds the same for long texts beyond the walk: two comma groups, pence and tails", () => {
    const long = [
      "1,234,567", "9,999,999", "1,234,567.50", "£1,234,567.5", "£ 9,999,999.99 + VAT", "12,345.67 pp",
      "1,000,000/yr", "£2,800,000", "2,000,000.00", "£ 1,234,567.5 PP", "1,234,567/head", "£12,345 + VAT", "999,999.99/hr",
    ];
    for (const text of long) {
      expect(rateFieldMinor(text), text).not.toBeNull();
      expect(beginningsNotOnTheirWay(text), text).toEqual([]);
    }
  });

  it("calls text on its way exactly when it is unread and one of the endings makes it read", () => {
    const texts: string[] = [];
    const add = (text: string): void => {
      texts.push(text);
      if (text.length < 4) for (const c of ALPHABET) add(text + c);
    };
    add("");
    const wrong = texts.filter((text) => {
      const expected = rateFieldMinor(text) === null && FIGURE_ENDINGS.some((ending) => rateFieldMinor(`${text}${ending}`) !== null);
      return isFigureInProgress(text) !== expected;
    });
    expect(texts.length, "every text of up to four characters, and the empty text").toBe(41_371);
    expect(wrong).toEqual([]);
  });

  it("needs each ending: without it a beginning of a readable text is neither read nor on its way", () => {
    const needs: Readonly<Record<(typeof FIGURE_ENDINGS)[number], readonly [string, string]>> = {
      "0": ["10,00", "10,000"],
      "00": ["10,0", "10,000"],
      "000": ["10,", "10,000"],
      p: ["45p", "45pp"],
    };
    for (const ending of ["0", "00", "000", "p"] as const) {
      expect(FIGURE_ENDINGS as readonly string[], `the endings hold "${ending}"`).toContain(ending);
      const [beginning, figure] = needs[ending];
      const others = FIGURE_ENDINGS.filter((other) => other !== ending);
      expect(rateFieldMinor(figure), figure).not.toBeNull();
      expect(rateFieldMinor(beginning), beginning).toBeNull();
      expect(others.some((other) => rateFieldMinor(`${beginning}${other}`) !== null), `${beginning} without "${ending}"`).toBe(false);
      expect(isFigureInProgress(beginning), beginning).toBe(true);
    }
  });

  it("leaves text that cannot become a figure off its way", () => {
    for (const text of ["12:", "12:30", "2,8000", "0,5", "2,80/hr", "-", "1,234,567,", "2,80 ", "45p ", ". ", "45ppp", "2 8", "p"]) {
      expect(isFigureInProgress(text), JSON.stringify(text)).toBe(false);
    }
    for (const text of ["2,", "2,8", "2,80", "£", "£ ", ".", "£.", "45p", "45 p", "45 P", "1,234,56", "2,800,"]) {
      expect(isFigureInProgress(text), JSON.stringify(text)).toBe(true);
    }
  });

  // A tripwire. The walk above covers only ALPHABET, so a change to the reader
  // that lets in a new character (the tail taking a word, say) would still pass
  // it. When this case fails, first look at ALPHABET and FIGURE_ENDINGS: add
  // every character the changed patterns care about to ALPHABET, see the walk
  // pass (adding an ending if it finds a beginning off its way), and only then
  // update the pinned text here. Exporting a pattern changes nothing it reads,
  // so a leading "export" is set aside.
  it("is held to the two patterns the walk was built for", () => {
    // Found from this file, not from the directory the tests run in.
    const source = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../rate-field-text.ts"), "utf8");
    const lines = source.split(/\r?\n/u).map((line) => line.replace(/^export /u, ""));
    const pattern = (name: string): string | undefined => lines.find((line) => line.startsWith(`const ${name} = `));
    expect(pattern("LEADING_FIGURE")).toBe(String.raw`const LEADING_FIGURE = /^(?:£\s*)?((?:[1-9]\d{0,2}(?:,\d{3})+|\d+)(?:\.\d{0,2})?|\.\d{1,2})(.*)$/su;`);
    expect(pattern("TAIL_START")).toBe(String.raw`const TAIL_START = /^\s*(?:\/|\+|pp(?![\p{L}\p{N}_]))/iu;`);
    // The tail rule holds a third pattern of its own.
    const tailRule = lines.find((line) => line.includes("TAIL_START.test(tail)"));
    expect(tailRule).toBe(String.raw`  return tail === "" || (TAIL_START.test(tail) && !/\p{N}/u.test(tail));`);
  });
});
