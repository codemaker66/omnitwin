import { describe, expect, it } from "vitest";
import { readColour, type Colour } from "../test/in-page-colour.js";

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
    const sent: unknown = new Function(`return (${readColour.toString()})("color(srgb 0.13 0.25 0.21)")`)();
    expect(sent).toEqual(readColour("color(srgb 0.13 0.25 0.21)"));
  });
});
