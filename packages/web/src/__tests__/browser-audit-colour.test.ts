import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { coloursNamed, readColour, type Colour } from "../test/in-page-colour.js";

// ---------------------------------------------------------------------------
// The browser checks' one reader of a colour.
//
// The daily check of the live site once in a while called a dark green button
// unreadable: it lay under the pointer, its ground was then a color-mix in
// srgb, the check could not read "color(srgb …)", passed it over and measured
// the paper behind the button instead: paper on paper, 1 to 1.
// ---------------------------------------------------------------------------

const rounded = ({ r, g, b, a }: Colour): readonly number[] => [Math.round(r), Math.round(g), Math.round(b), Number(a.toFixed(3))];

describe("what a browser says of a colour", () => {
  it.each([
    // As Chromium gives a plain colour, one with an opacity, and none at all.
    ["rgb(46, 56, 46)", [46, 56, 46, 1]],
    ["rgba(255, 253, 248, 0.5)", [255, 253, 248, 0.5]],
    ["rgba(0, 0, 0, 0)", [0, 0, 0, 0]],
    ["transparent", [0, 0, 0, 0]],
    ["rgb(46 56 46 / 25%)", [46, 56, 46, 0.25]],
    // A color-mix in srgb: the button under the pointer.
    ["color(srgb 0.13 0.25 0.21)", [33, 64, 54, 1]],
    ["color(srgb 0.180392 0.219608 0.180392 / 0.12)", [46, 56, 46, 0.12]],
    ["color(srgb 1.02 -0.01 0.5)", [255, 0, 128, 1]],
    ["color(srgb none 1 0 / 0.5)", [0, 255, 0, 0.5]],
    // White, black and pure red in the two spaces a colour passes through as it changes.
    ["oklab(1 0 0)", [255, 255, 255, 1]],
    ["oklab(0 0 0 / 0.3)", [0, 0, 0, 0.3]],
    ["oklab(0.627955 0.224863 0.125846)", [255, 0, 0, 1]],
    ["oklch(0.627955 0.257683 29.2339)", [255, 0, 0, 1]],
    ["oklch(0.866440 0.294827 142.4953 / 0.75)", [0, 255, 0, 0.75]],
  ])("reads %s", (said, bytes) => {
    expect(rounded(readColour(said))).toEqual(bytes);
  });

  it.each(["color(display-p3 1 0 0)", "lab(50 20 30)", "color-mix(in srgb, red, blue)", "rgb(1, 2)", "rgb(a, b, c)", "color(srgb 1 1)", "red", "currentcolor", ""])(
    "stops the check by name at %j, and never passes it over", (said) => {
      expect(() => readColour(said)).toThrow(`The check cannot read the colour "${said}".`);
    });

  it("works from its source alone, which is how it reaches the page", () => {
    const sent: unknown = runInNewContext(`(${readColour.toString()})("color(srgb 0.13 0.25 0.21)")`);
    expect(sent).toEqual(readColour("color(srgb 0.13 0.25 0.21)"));
  });
});

describe("the colours of a background's layer", () => {
  it.each([
    ["linear-gradient(90deg, rgb(46, 56, 46) 0%, rgba(0, 0, 0, 0) calc(50% + 2px), color(srgb 1 0 0 / 0.5) 100%)",
      ["rgb(46, 56, 46)", "rgba(0, 0, 0, 0)", "color(srgb 1 0 0 / 0.5)"]],
    ["radial-gradient(circle at 50% 0px, oklab(0.5 0.1 0.1) 0px, oklch(0.5 0.1 30) 100%)", ["oklab(0.5 0.1 0.1)", "oklch(0.5 0.1 30)"]],
    // An address is no colour, whatever stands in it.
    [`url("data:image/svg+xml,<svg fill='rgb(1, 2, 3)'/>")`, []],
    ["url(paper.png)", []],
    ["none", []],
  ])("finds those of %s", (layer, colours) => {
    expect(coloursNamed(layer)).toEqual(colours);
    const sent: unknown = runInNewContext(`(${coloursNamed.toString()})(${JSON.stringify(layer)})`);
    expect(sent).toEqual(colours);
  });

  it.each(["lab(50 20 30)", "lch(50 20 30)", "color(display-p3 1 0 0)", "a-new-space(1 0 0)"])(
    "stops the check by name at %s in a gradient, and never passes it over", (said) => {
      expect(() => coloursNamed(`linear-gradient(rgb(1, 2, 3), ${said} 40%)`).map(readColour)).toThrow(`The check cannot read the colour "${said}".`);
    });
});
