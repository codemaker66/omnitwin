// -----------------------------------------------------------------------------
// The browser checks' one reader of a colour.
//
// A browser answers getComputedStyle in the space a colour was mixed in:
// "rgb(…)" for a plain one, "color(srgb …)" for color-mix(in srgb, …), and
// "oklab(…)" or "oklch(…)" for a mix in those. A check that reads only some of
// these measures the colour behind the one it cannot read, and calls a readable
// button unreadable or, worse, an unreadable one fine. So there is one reader,
// and a colour it does not know stops the check by name; it is never passed
// over.
//
// Both functions here run inside the page: e2e/support/in-page.ts sends their
// source to the browser. So each is self-contained (it uses nothing declared
// outside itself) and this file imports nothing. It lives under src so that a
// unit test can run the very same code
// (src/__tests__/browser-audit-colour.test.ts).
// -----------------------------------------------------------------------------

/** A colour as sRGB bytes, 0 to 255, and its opacity, 0 to 1. */
export interface Colour {
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly a: number;
}

/** The colours a layer of a background is painted with, as the browser wrote them, for readColour. In a gradient whatever is
 *  no length counts as a colour, so one in a space that nobody foresaw is named and not passed over. */
export function coloursNamed(layer: string): readonly string[] {
  const painted = layer.replace(/url\((?:"[^"]*"|'[^']*'|[^)]*)\)/giu, "");
  return Array.from(painted.matchAll(/(?<![\w-])([a-z][a-z-]*)\([^()]*\)/giu))
    .filter(([, name = ""]) => !/^(?:calc|min|max|clamp|env)$/iu.test(name))
    .map(([said]) => said);
}

/** What a browser's computed style says of a colour, as sRGB. Throws, naming it, on one it cannot read. */
export function readColour(value: string): Colour {
  const text = value.trim().toLowerCase();
  if (text === "transparent") return { r: 0, g: 0, b: 0, a: 0 };

  const [, name = "", body = ""] = /^(rgba?|color|oklab|oklch)\((.*)\)$/u.exec(text) ?? [];
  const parts = body.split(/[\s,/]+/u).filter((part) => part !== "");
  const space = name === "color" ? parts.shift() : name;
  // A channel left out ("none") counts as nothing; a percentage is of the channel's whole.
  const channels = parts.map((part) => part === "none" ? 0 : part.endsWith("%") ? Number(part.slice(0, -1)) / 100 : Number(part));
  const [one = 0, two = 0, three = 0, alpha = 1] = channels;
  if (channels.length < 3 || channels.length > 4 || channels.some((channel) => !Number.isFinite(channel))) {
    throw new Error(`The check cannot read the colour "${value}".`);
  }
  const within = (channel: number, most: number): number => Math.min(most, Math.max(0, channel));
  const a = within(alpha, 1);

  if (space === "rgb" || space === "rgba") {
    const byte = (channel: number, at: number): number => within((parts[at] ?? "").endsWith("%") ? channel * 255 : channel, 255);
    return { r: byte(one, 0), g: byte(two, 1), b: byte(three, 2), a };
  }
  if (space === "srgb") return { r: within(one * 255, 255), g: within(two * 255, 255), b: within(three * 255, 255), a };
  if (space === "oklab" || space === "oklch") {
    const hue = (three / 180) * Math.PI;
    const [green, blue] = space === "oklab" ? [two, three] : [two * Math.cos(hue), two * Math.sin(hue)];
    const long = (one + 0.3963377774 * green + 0.2158037573 * blue) ** 3;
    const medium = (one - 0.1055613458 * green - 0.0638541728 * blue) ** 3;
    const short = (one - 0.0894841775 * green - 1.291485548 * blue) ** 3;
    const byte = (light: number): number => {
      const channel = within(light, 1);
      return 255 * (channel <= 0.0031308 ? 12.92 * channel : 1.055 * channel ** (1 / 2.4) - 0.055);
    };
    return {
      r: byte(4.0767416621 * long - 3.3077115913 * medium + 0.2309699292 * short),
      g: byte(-1.2684380046 * long + 2.6097574011 * medium - 0.3413193965 * short),
      b: byte(-0.0041960863 * long - 0.7034186147 * medium + 1.707614701 * short),
      a,
    };
  }
  throw new Error(`The check cannot read the colour "${value}".`);
}
