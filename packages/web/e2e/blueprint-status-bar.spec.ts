import { expect, test, type Locator, type Page } from "@playwright/test";

// ---------------------------------------------------------------------------
// The 2D room page's status bar (T-962). The bar at the foot of /blueprint
// says whether the room's escape routes and maximum are on record. On a
// laptop, on a tablet in a short window and on a phone on its side the
// drawing of the room was painted over the middle of it: a side pane that did
// not scroll set the height of the drawing's grid row, the row ran past the
// foot of the body, and the canvas, stretched to the row and positioned, is
// painted above the bar that follows it. On a phone in a short window the
// drawing's own floor of 45% of the window did the same. A stylesheet, a
// window's size and what is painted on top decide this, which no component
// case has a layout to show, so it is held here. In every window each word of
// the bar is the bar's own at its centre, scrolled to where the page scrolls.
// Where the rows fit, each side pane's last control scrolls into view above
// the bar and takes a press while the page itself does not scroll, and in a
// short window the drawing keeps at least half the body. On a phone in a
// window under 600 px tall the page scrolls instead: the drawing keeps between
// 45% and 80% of the window, clear of the bar, and both last controls are
// still in reach. On a small phone 600 px tall, where the rows still do not
// quite fit, nothing is painted anywhere over the bar's own box.
// ---------------------------------------------------------------------------

/** How a window holds the page: the rows fit, the page scrolls, or only the bar's words are asked. */
type Hold = "fits" | "scrolls" | "bar";

interface View {
  readonly width: number;
  readonly height: number;
  readonly hold: Hold;
  /** A short window of the tablet's layout: the drawing's row holds at least half the body. */
  readonly short: boolean;
}

const at = (width: number, height: number, hold: Hold, short = false): View => ({ width, height, hold, short });

const WINDOWS: readonly View[] = [
  // Where the drawing covered the bar: three laptops, the narrowest desk, a tablet's short window, a phone on its side.
  at(1024, 768, "fits"), at(1366, 650, "fits"), at(1440, 780, "fits"), at(900, 700, "fits"),
  at(640, 700, "fits"), at(667, 375, "fits", true),
  // Where the bar was whole already: a tall desk window, two tablets upright and a phone.
  at(900, 1024, "fits"), at(768, 1024, "fits"), at(640, 960, "fits"), at(390, 844, "fits"),
  // The tablet's layout in short windows: the commonest phone on its side, a 1366 laptop at 200% zoom, 300 px tall.
  at(640, 360, "fits", true), at(683, 330, "fits", true), at(700, 300, "fits", true),
  // Phone-width windows under 600 px tall, where the page scrolls: a small phone on its side, two short phone
  // windows, a 1366 laptop at 300% zoom and a small phone upright.
  at(568, 320, "scrolls"), at(390, 420, "scrolls"), at(320, 480, "scrolls"), at(455, 220, "scrolls"), at(320, 568, "scrolls"),
  // A small phone 600 px tall: the page keeps its height, the rows do not quite fit beside the wrapped bar, and the
  // bar is painted over the foot of the drawing and of the right pane, which run under it.
  at(320, 600, "bar"),
];

/** How the bar reads in one window, measured in one browser task. */
interface BarReading {
  /** Every word of the bar, in order. */
  readonly words: string;
  /** Words with something other than the bar at their centre: nothing should be. */
  readonly covered: readonly string[];
  /** The page scrolls as a whole. */
  readonly pageScrolls: boolean;
  /** The drawing's row holds at least half the body. */
  readonly drawingHalf: boolean;
  /** The drawing ends before the bar begins and takes between 45% and 80% of the window's height, so a finger always
   *  has somewhere beside it to scroll the page from. */
  readonly drawingClear: boolean;
  /** Points of the bar's own box, every 6 px, where something else is on top: none should be. */
  readonly strays: number;
}

/** Where a pane's last control stands once it has been scrolled into view. */
interface ControlStanding {
  /** Wholly inside the window and the pane, and above the bar. */
  readonly inView: boolean;
  /** At its centre, the control itself is what a press reaches. */
  readonly onTop: boolean;
  readonly pageScrolled: boolean;
}

const readBar = (page: Page): Promise<BarReading> => page.evaluate(() => {
  const strayPoints = (bar: Element): number => {
    const box = bar.getBoundingClientRect();
    let found = 0;
    for (let y = Math.max(0, box.top) + 1; y < Math.min(innerHeight, box.bottom) - 1; y += 6) {
      for (let x = box.left + 1; x < box.right - 1; x += 6) {
        const hit = document.elementFromPoint(x, y);
        if (hit === null || !bar.contains(hit)) found += 1;
      }
    }
    return found;
  };
  const bar = document.querySelector(".bp-status-bar");
  const body = document.querySelector(".bp-body");
  const canvas = document.querySelector(".bp-canvas");
  if (bar === null || body === null || canvas === null) throw new Error("the page has no status bar, body or canvas");
  const scroller = document.scrollingElement ?? document.documentElement;
  scroller.scrollTo({ top: 0, left: 0, behavior: "instant" });
  const words: string[] = [];
  const covered: string[] = [];
  const walker = document.createTreeWalker(bar, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    for (const match of (node.textContent ?? "").matchAll(/\S+/gu)) {
      const range = document.createRange();
      range.setStart(node, match.index);
      range.setEnd(node, match.index + match[0].length);
      let box = range.getBoundingClientRect();
      // A word past the window is read once scrolled to. The page's own scroll is smooth, so this one is instant.
      if (box.top + box.height / 2 >= innerHeight || box.top + box.height / 2 < 0) {
        node.parentElement?.scrollIntoView({ block: "center", behavior: "instant" });
        box = range.getBoundingClientRect();
      }
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      words.push(match[0]);
      if (hit === null || !bar.contains(hit)) covered.push(match[0]);
    }
  }
  scroller.scrollTo({ top: 0, left: 0, behavior: "instant" });
  const drawing = canvas.getBoundingClientRect();
  const strays = strayPoints(bar);
  return {
    words: words.join(" "), covered, pageScrolls: scroller.scrollHeight > innerHeight + 1,
    drawingHalf: drawing.height >= body.getBoundingClientRect().height / 2 - 1,
    drawingClear: drawing.bottom <= bar.getBoundingClientRect().top + 1 && drawing.height >= innerHeight * 0.45 - 1
      && drawing.height <= innerHeight * 0.8 + 1,
    strays,
  };
});

/** Waits until neither the page nor any pane has moved for three frames: the page's own scroll is smooth. */
const scrollsSettled = (page: Page): Promise<void> => page.evaluate(() => new Promise<void>((done) => {
  const where = (): string => [document.scrollingElement?.scrollTop ?? 0, ...[...document.querySelectorAll(".bp-left, .bp-right")].map((pane) => pane.scrollTop)].join(",");
  let last = where();
  let still = 0;
  const look = (): void => {
    const now = where();
    still = now === last ? still + 1 : 0;
    last = now;
    if (still >= 3) done();
    else requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
}));

const standing = (control: Locator): Promise<ControlStanding> => control.evaluate((one) => {
  const pane = one.closest(".bp-left, .bp-right");
  const bar = document.querySelector(".bp-status-bar");
  if (pane === null || bar === null) throw new Error("the control is not in a side pane, or the page has no status bar");
  const box = one.getBoundingClientRect();
  const within = pane.getBoundingClientRect();
  const floor = Math.min(within.bottom, bar.getBoundingClientRect().top, innerHeight);
  const inView = box.width > 0 && box.height > 0 && box.top >= Math.max(0, within.top) - 1 && box.bottom <= floor + 1
    && box.left >= Math.max(0, within.left) - 1 && box.right <= Math.min(innerWidth, within.right) + 1;
  const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
  const scroller = document.scrollingElement ?? document.documentElement;
  return { inView, onTop: hit !== null && (hit === one || one.contains(hit)), pageScrolled: scroller.scrollTop !== 0 || scroller.scrollLeft !== 0 };
});

const CONTROLS = "button, a[href], input, select, textarea";

test("the 2D room's status bar can be read whole in desk, tablet and phone windows, and each side pane's last control is in reach above it", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto("/blueprint");
  const bar = page.locator(".bp-status-bar");
  // A dev server that has not yet built this page, on a busy runner, has drawn it in just over 5 s.
  await expect(bar).toContainText("Escape routes and maximum", { timeout: 15_000 });
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const help = page.getByRole("dialog", { name: "Keyboard shortcuts" });

  const readings: unknown[] = [];
  for (const view of WINDOWS) {
    await page.setViewportSize({ width: view.width, height: view.height });
    const size = `${String(view.width)}x${String(view.height)}`;
    const reading = await readBar(page);
    expect(reading.words, size).toContain("Escape routes and maximum Not recorded");
    if (view.hold === "bar") {
      readings.push({ size, covered: reading.covered, strays: reading.strays });
      continue;
    }

    // The left pane ends with the keyboard's help, the right with the last layer's lock.
    const leftEnd = page.locator(".bp-left").locator(CONTROLS).last();
    const rightEnd = page.locator(".bp-right").locator(CONTROLS).last();
    await expect(leftEnd, size).toHaveAccessibleName(/^Keyboard shortcuts/u);
    await expect(rightEnd, size).toHaveAccessibleName(/^(Lock|Unlock) /u);

    await leftEnd.scrollIntoViewIfNeeded();
    await scrollsSettled(page);
    const left = await standing(leftEnd);
    let leftPressed = false;
    if (left.inView && left.onTop) {
      await leftEnd.click({ timeout: 3_000 });
      await expect(help).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(help).toHaveCount(0);
      leftPressed = true;
    }

    await rightEnd.scrollIntoViewIfNeeded();
    await scrollsSettled(page);
    const right = await standing(rightEnd);
    let rightPressed = false;
    if (right.inView && right.onTop) {
      const was = await rightEnd.getAttribute("aria-pressed");
      await rightEnd.click({ timeout: 3_000 });
      await expect(rightEnd).toHaveAttribute("aria-pressed", was === "true" ? "false" : "true");
      rightPressed = true;
    }

    if (view.hold === "scrolls") {
      readings.push({
        size, covered: reading.covered, pageScrolls: reading.pageScrolls, drawingClear: reading.drawingClear,
        left: { inView: left.inView, onTop: left.onTop, pressed: leftPressed },
        right: { inView: right.inView, onTop: right.onTop, pressed: rightPressed },
      });
      continue;
    }
    readings.push({
      size, covered: reading.covered, pageScrolls: reading.pageScrolls,
      left: { ...left, pressed: leftPressed }, right: { ...right, pressed: rightPressed },
      ...(view.short ? { drawingHalf: reading.drawingHalf } : {}),
    });
  }

  const inReach = { inView: true, onTop: true, pageScrolled: false, pressed: true };
  const reached = { inView: true, onTop: true, pressed: true };
  expect(readings).toEqual(WINDOWS.map((view) => {
    const size = `${String(view.width)}x${String(view.height)}`;
    if (view.hold === "bar") return { size, covered: [], strays: 0 };
    if (view.hold === "scrolls") return { size, covered: [], pageScrolls: true, drawingClear: true, left: reached, right: reached };
    return { size, covered: [], pageScrolls: false, left: inReach, right: inReach, ...(view.short ? { drawingHalf: true } : {}) };
  }));
});
