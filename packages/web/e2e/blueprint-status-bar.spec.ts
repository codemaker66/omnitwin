import { expect, test, type Locator, type Page } from "@playwright/test";

// ---------------------------------------------------------------------------
// The 2D room page's status bar (T-962). The bar at the foot of /blueprint
// says whether the room's escape routes and maximum are on record. On a
// laptop the drawing of the room was painted over the middle of it: the left
// pane did not scroll, so its controls set the height of the body's one grid
// row, the row ran past the foot of the body, and the canvas, stretched to
// the row and positioned, is painted above the bar that follows it. A
// stylesheet, a window's height and what is painted on top decide this, which
// no component case has a layout to show, so it is held here: in desk windows
// every word of the bar is the bar's own at its centre, and each side pane's
// last control scrolls into view above the bar and takes a press, while the
// page itself never scrolls. Windows where the page was already whole, the
// tablet's and the phone's among them, are read the same way.
// ---------------------------------------------------------------------------

interface Viewport {
  readonly width: number;
  readonly height: number;
}

/** Three laptops' windows, and the narrowest desk window, where the drawing covered the bar. */
const LAPTOPS: readonly Viewport[] = [
  { width: 1024, height: 768 },
  { width: 1366, height: 650 },
  { width: 1440, height: 780 },
  { width: 900, height: 700 },
];

/** Where the page was whole already: a tall desk window, a tablet upright and a phone. */
const NARROWER: readonly Viewport[] = [
  { width: 900, height: 1024 },
  { width: 768, height: 1024 },
  { width: 390, height: 844 },
];

/** How the bar reads in one window, measured in one browser task. */
interface BarReading {
  /** Every word of the bar, in order. */
  readonly words: string;
  /** Words with something other than the bar at their centre: nothing should be. */
  readonly covered: readonly string[];
  /** The page scrolls as a whole: it should not; the side panes scroll instead. */
  readonly pageScrolls: boolean;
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
  const bar = document.querySelector(".bp-status-bar");
  if (bar === null) throw new Error("the page has no status bar");
  const words: string[] = [];
  const covered: string[] = [];
  const walker = document.createTreeWalker(bar, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    for (const match of (node.textContent ?? "").matchAll(/\S+/gu)) {
      const range = document.createRange();
      range.setStart(node, match.index);
      range.setEnd(node, match.index + match[0].length);
      const box = range.getBoundingClientRect();
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      words.push(match[0]);
      if (hit === null || !bar.contains(hit)) covered.push(match[0]);
    }
  }
  const scroller = document.scrollingElement ?? document.documentElement;
  return { words: words.join(" "), covered, pageScrolls: scroller.scrollHeight > innerHeight + 1 };
});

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

test("the 2D room's status bar can be read whole in a laptop's window, and each side pane's last control is in reach above it", async ({ page }) => {
  await page.setViewportSize(LAPTOPS[0] ?? { width: 1024, height: 768 });
  await page.goto("/blueprint");
  const bar = page.locator(".bp-status-bar");
  await expect(bar).toContainText("Escape routes and maximum");
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const help = page.getByRole("dialog", { name: "Keyboard shortcuts" });

  const readings: unknown[] = [];
  for (const view of [...LAPTOPS, ...NARROWER]) {
    await page.setViewportSize(view);
    const size = `${String(view.width)}x${String(view.height)}`;
    const reading = await readBar(page);
    expect(reading.words, size).toContain("Escape routes and maximum Not recorded");

    // The left pane ends with the keyboard's help, the right with the last layer's lock.
    const leftEnd = page.locator(".bp-left").locator(CONTROLS).last();
    const rightEnd = page.locator(".bp-right").locator(CONTROLS).last();
    await expect(leftEnd, size).toHaveAccessibleName(/^Keyboard shortcuts/u);
    await expect(rightEnd, size).toHaveAccessibleName(/^(Lock|Unlock) /u);

    await leftEnd.scrollIntoViewIfNeeded();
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
    const right = await standing(rightEnd);
    let rightPressed = false;
    if (right.inView && right.onTop) {
      const was = await rightEnd.getAttribute("aria-pressed");
      await rightEnd.click({ timeout: 3_000 });
      await expect(rightEnd).toHaveAttribute("aria-pressed", was === "true" ? "false" : "true");
      rightPressed = true;
    }

    readings.push({
      size, covered: reading.covered, pageScrolls: reading.pageScrolls,
      left: { ...left, pressed: leftPressed }, right: { ...right, pressed: rightPressed },
    });
  }

  const inReach = { inView: true, onTop: true, pageScrolled: false, pressed: true };
  expect(readings).toEqual([...LAPTOPS, ...NARROWER].map((view) => ({
    size: `${String(view.width)}x${String(view.height)}`, covered: [], pageScrolls: false, left: inReach, right: inReach,
  })));
});
