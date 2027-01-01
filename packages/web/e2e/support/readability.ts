import type { Locator, Page } from "@playwright/test";
import { readColour } from "../../src/test/in-page-colour.js";
import { withColours } from "./in-page.js";

// ---------------------------------------------------------------------------
// Readability in the browser: labels by size and contrast against what is
// really behind them, and a control's boundary against its surround. Shared by
// the Diary and the setup sheet (roadmap N3 and N4).
// ---------------------------------------------------------------------------

/** How light a colour is, 0 to 1, by WCAG's relative luminance. `colour` is as a computed style gives it. */
export function luminanceOf(colour: string): number {
  const { r, g, b } = readColour(colour);
  const linear = (channel: number): number => {
    const value = channel / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

/** WCAG's contrast between two opaque colours, 1 to 21. */
export function contrastBetween(one: string, other: string): number {
  const [a, b] = [luminanceOf(one), luminanceOf(other)];
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/**
 * Every visible label under `scope` smaller than 12 px, or below 4.5:1
 * against the colour actually behind it (3:1 for large text), as
 * "state: tag.class "text" 11px 3.9:1". The background is composited from
 * the element's own and its ancestors' backgrounds, with the sheet of paper
 * that some of them draw as a layer behind their content, and the text carries
 * its ancestors' opacity; hidden and aria-hidden text is not a label.
 */
export async function unreadableText(page: Page, scope: string, state: string): Promise<string[]> {
  return unreadable(page, scope, state, false);
}

/**
 * The same reading for paper: each label against white, as a printer that
 * leaves backgrounds out puts it. Call it with print media emulated.
 */
export async function unreadableOnPaper(page: Page, scope: string, state: string): Promise<string[]> {
  return unreadable(page, scope, state, true);
}

/**
 * The same reading where a picture is behind the words, which no computed style can tell: the screen is drawn once
 * without any words, and the colour of these is set against every point under their lines. Gives the contrast that 99 in
 * 100 of those points reach, and 0 for words that are not wholly on the screen or have something in front of them.
 */
export async function contrastOnPicture(page: Page, words: Locator): Promise<number> {
  await settled(page);
  // A picture that has just been decoded is drawn with the next frame.
  await page.evaluate(() => new Promise((next) => { requestAnimationFrame(() => { requestAnimationFrame(next); }); }));
  const { ink, shown, lines } = await words.evaluate((element) => {
    const all = document.createRange();
    all.selectNodeContents(element);
    const boxes = Array.from(all.getClientRects()).filter(({ width, height }) => width >= 1 && height >= 1);
    const onTop = boxes.every(({ x, y, width, height }) => element.contains(document.elementFromPoint(x + width / 2, y + height / 2)));
    let shown = 1;
    for (let node: Element | null = element; node !== null; node = node.parentElement) shown *= Number(getComputedStyle(node).opacity);
    return { ink: getComputedStyle(element).color, shown, lines: onTop ? boxes.map(({ x, y, width, height }) => [x, y, width, height] as const) : [] };
  });
  const drawn = (await page.screenshot({ scale: "css", style: "*, *::before, *::after { color: transparent !important; transition: none !important; }" })).toString("base64");
  return withColours(page, async (readColour, { drawn, ink, shown, lines }) => {
    const linear = (channel: number): number => {
      const value = channel / 255;
      return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    };
    const luminance = (r: number, g: number, b: number): number => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
    const screen = await createImageBitmap(new Blob([Uint8Array.from(atob(drawn), (letter) => letter.charCodeAt(0))]));
    const canvas = new OffscreenCanvas(screen.width, screen.height).getContext("2d", { willReadFrequently: true });
    if (canvas === null || lines.length === 0) return 0;
    canvas.drawImage(screen, 0, 0);
    const { r, g, b, a: own } = readColour(ink);
    const a = own * shown;
    const reached: number[] = [];
    for (const [x, y, width, height] of lines) {
      const points = canvas.getImageData(Math.round(x), Math.round(y), Math.round(width), Math.round(height)).data;
      for (let at = 0; at < points.length; at += 4) {
        const [red, green, blue, there] = [points[at] ?? 0, points[at + 1] ?? 0, points[at + 2] ?? 0, points[at + 3] ?? 0];
        if (there === 0) return 0; // beyond the edge of the screen
        const [one, two] = [luminance(red, green, blue), luminance(r * a + red * (1 - a), g * a + green * (1 - a), b * a + blue * (1 - a))];
        reached.push((Math.max(one, two) + 0.05) / (Math.min(one, two) + 0.05));
      }
    }
    return reached.sort((one, two) => one - two)[Math.floor(reached.length / 100)] ?? 0;
  }, { drawn, ink, shown, lines });
}

/**
 * Waits for every change of look under way to end. Halfway through a button's change from dark on pale to pale on
 * dark, neither colour is one anybody designed, and a reading taken there says the words cannot be read. What never
 * ends (a breath) is left alone, and so are what is paused and what follows the scroll, which only a scroll moves on.
 */
async function settled(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const ending = (): Animation[] => document.getAnimations().filter((animation) =>
      animation.playState === "running" && animation.timeline === document.timeline && animation.effect?.getComputedTiming().endTime !== Infinity);
    for (let under = ending(); under.length > 0; under = ending()) await Promise.allSettled(under.map((animation) => animation.finished));
  });
}

async function unreadable(page: Page, scope: string, state: string, paper: boolean): Promise<string[]> {
  await settled(page);
  return withColours(page, (readColour, { scope, state, paper }) => {
    const parse = (value: string): number[] => {
      const { r, g, b, a } = readColour(value);
      return [r, g, b, a];
    };
    const over = (top: number[], under: number[]): number[] => {
      const alpha = top[3] ?? 1;
      return [0, 1, 2].map((index) => (top[index] ?? 0) * alpha + (under[index] ?? 0) * (1 - alpha)).concat(1);
    };
    const linear = (channel: number): number => {
      const value = channel / 255;
      return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    };
    const luminance = (colour: number[]): number =>
      0.2126 * linear(colour[0] ?? 0) + 0.7152 * linear(colour[1] ?? 0) + 0.0722 * linear(colour[2] ?? 0);
    // A desk's sheet is drawn so: a ::before under everything in the sheet and over the sheet's own ground. It counts only
    // where it covers the whole of a node that keeps it to itself; anywhere else what it lies behind is not known here.
    const sheetOf = (node: Element, style: CSSStyleDeclaration): string => {
      const sheet = getComputedStyle(node, "::before");
      const covers = sheet.position === "absolute" && [sheet.top, sheet.right, sheet.bottom, sheet.left].every((inset) => Number.parseFloat(inset) === 0);
      const under = Number(sheet.zIndex) < 0 && style.isolation === "isolate" && style.position !== "static";
      return sheet.content !== "none" && covers && under && Number(sheet.opacity) === 1 ? sheet.backgroundColor : "transparent";
    };
    const behind = (element: Element): number[] => {
      const layers: number[][] = [];
      for (let node: Element | null = element; node !== null; node = node.parentElement) {
        const style = getComputedStyle(node);
        for (const background of [parse(sheetOf(node, style)), parse(style.backgroundColor)]) {
          if ((background[3] ?? 0) > 0) layers.push(background);
          if ((background[3] ?? 0) >= 1) return layers.reverse().reduce((under, layer) => over(layer, under), [255, 255, 255, 1]);
        }
      }
      return layers.reverse().reduce((under, layer) => over(layer, under), [255, 255, 255, 1]);
    };
    const opacity = (element: Element): number => {
      let product = 1;
      for (let node: Element | null = element; node !== null; node = node.parentElement) product *= Number(getComputedStyle(node).opacity);
      return product;
    };
    const found: string[] = [];
    const seen = new Set<Element>();
    const root = document.querySelector(scope) ?? document.body;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const text = (node.textContent ?? "").trim();
      const element = node.parentElement;
      if (text.length === 0 || element === null || seen.has(element)) continue;
      seen.add(element);
      const style = getComputedStyle(element);
      const box = element.getBoundingClientRect();
      if (box.width === 0 || box.height === 0 || style.visibility === "hidden" || opacity(element) === 0) continue;
      if (element.closest("[aria-hidden='true'], option, select") !== null) continue;
      const background = paper ? [255, 255, 255, 1] : behind(element);
      const ink = parse(style.color);
      const colour = over([ink[0] ?? 0, ink[1] ?? 0, ink[2] ?? 0, (ink[3] ?? 1) * opacity(element)], background);
      const lighter = Math.max(luminance(colour), luminance(background));
      const darker = Math.min(luminance(colour), luminance(background));
      const ratio = (lighter + 0.05) / (darker + 0.05);
      const px = Number.parseFloat(style.fontSize);
      const large = px >= 24 || (px >= 18.66 && Number(style.fontWeight) >= 700);
      if (px < 12 || ratio < (large ? 3 : 4.5)) {
        found.push(`${state}: ${element.tagName.toLowerCase()}.${[...element.classList].join(".")} "${text.slice(0, 40)}" ${String(px)}px ${ratio.toFixed(2)}:1`);
      }
    }
    return found;
  }, { scope, state, paper });
}

/**
 * The contrast of the first `selector` match's border against the colour
 * behind it (the nearest ancestor with a background), as WCAG's non-text
 * contrast asks of a control's boundary.
 */
export async function edgeContrast(page: Page, selector: string): Promise<number> {
  return withColours(page, (readColour, selector) => {
    const parse = (value: string): number[] => {
      const { r, g, b, a } = readColour(value);
      return [r, g, b, a];
    };
    const linear = (channel: number): number => {
      const value = channel / 255;
      return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    };
    const luminance = (colour: number[]): number =>
      0.2126 * linear(colour[0] ?? 0) + 0.7152 * linear(colour[1] ?? 0) + 0.0722 * linear(colour[2] ?? 0);
    const element = document.querySelector(selector);
    if (element === null) return 0;
    let behind = [255, 255, 255, 1];
    for (let node = element.parentElement; node !== null; node = node.parentElement) {
      const background = parse(getComputedStyle(node).backgroundColor);
      if ((background[3] ?? 0) > 0) { behind = background; break; }
    }
    const edge = parse(getComputedStyle(element).borderTopColor);
    const [a, b] = [luminance(edge), luminance(behind)];
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  }, selector);
}
