import { expect, test, type Locator, type Page } from "@playwright/test";

// ---------------------------------------------------------------------------
// The 2D room page's status bar (T-962). The bar at the foot of /blueprint
// says whether the room's escape routes and maximum are on record. In laptop
// windows the drawing of the room was painted over the middle of it: a side
// pane that did not scroll set the height of the drawing's grid row, the row
// ran past the foot of the body, and the canvas, stretched to the row and
// positioned, is painted above the bar that follows it. The side panes now
// scroll, but only in windows where that costs nothing the page showed
// before: elsewhere the page is left as it was. A stylesheet, a window's size
// and what is painted on top decide this, which no component case has a
// layout to show, so it is held here, on both sides of each limit. Inside:
// every word of the bar is the bar's own at its centre, the page does not
// scroll, the drawing's toolbar and coordinates stand over none of the room,
// and each side pane's last control scrolls into view above the bar and takes
// a press. Outside: the panes do not scroll, and on a short phone the page
// keeps the window's height. The planner's 2D mode draws the same page inside
// its own shell and is left as it was: a copy of the page placed in a shell,
// as the planner places it, keeps panes that do not scroll.
// ---------------------------------------------------------------------------

/** Inside the windows the change reaches, or outside them on a desk, a tablet or a phone. */
type Where = "inside" | "desk" | "tablet" | "phone";

interface View {
  readonly width: number;
  readonly height: number;
  readonly where: Where;
}

const at = (width: number, height: number, where: Where): View => ({ width, height, where });

const WINDOWS: readonly View[] = [
  // Inside. Three laptops and the narrowest desk where the drawing covered the bar, a tablet's short window, a window
  // just inside each limit (a desk at most twice as wide as tall; from 1280 px wide, 2.15 times; a tablet from 740 to
  // 860 px tall, below 768 px wide from 670), and a tall desk where the bar was whole already.
  at(1024, 768, "inside"), at(1366, 650, "inside"), at(1440, 780, "inside"), at(900, 700, "inside"), at(640, 700, "inside"),
  at(1100, 550, "inside"), at(1366, 636, "inside"), at(800, 740, "inside"), at(800, 860, "inside"), at(640, 670, "inside"),
  at(900, 1024, "inside"),
  // Outside, just past each limit, tall tablets where the bar was whole already, and a phone on its side and upright:
  // left as they were.
  at(1100, 548, "desk"), at(1366, 634, "desk"), at(800, 738, "tablet"), at(800, 862, "tablet"), at(640, 668, "tablet"),
  at(640, 360, "tablet"), at(640, 960, "tablet"), at(768, 1024, "tablet"), at(568, 320, "phone"), at(320, 568, "phone"),
];

/** How the page stands in one window, measured in one browser task. */
interface Reading {
  /** Every word of the bar, in order. */
  readonly words: string;
  /** Words with something other than the bar at their centre: nothing should be. */
  readonly covered: readonly string[];
  /** The page scrolls as a whole. */
  readonly pageScrolls: boolean;
  /** The drawing's toolbar and coordinates stand over none of the room's outline. */
  readonly toolClear: boolean;
  /** Each pane holds more than it shows and scrolls. */
  readonly leftScrolls: boolean;
  readonly rightScrolls: boolean;
}

/** Where a pane's last control stands once it has been scrolled into view. */
interface ControlStanding {
  /** Wholly inside the window and the pane, and above the bar. */
  readonly inView: boolean;
  /** At its centre, the control itself is what a press reaches. */
  readonly onTop: boolean;
  readonly pageScrolled: boolean;
}

const read = (page: Page): Promise<Reading> => page.evaluate(() => {
  const bar = document.querySelector(".bp-status-bar");
  const canvas = document.querySelector(".bp-canvas");
  const left = document.querySelector(".bp-left");
  const right = document.querySelector(".bp-right");
  const room = canvas?.querySelector("svg > g > rect[fill='none']") ?? null;
  if (bar === null || canvas === null || left === null || right === null || room === null) throw new Error("the page is missing its bar, canvas, panes or room");
  const scroller = document.scrollingElement ?? document.documentElement;
  // The page's own scrolling is smooth; this one is instant, so the reads below see where it lands.
  scroller.scrollTo({ top: 0, left: 0, behavior: "instant" });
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
  // The drawing's toolbar stands 14 px in from the canvas's top left, its coordinates 14 px in from its top right.
  const c = canvas.getBoundingClientRect();
  const r = room.getBoundingClientRect();
  const floating = [...canvas.children].map((one) => one.getBoundingClientRect())
    .filter((b) => b.width > 0 && Math.abs(b.top - c.top - 14) < 2 && (Math.abs(b.left - c.left - 14) < 2 || Math.abs(c.right - b.right - 14) < 2));
  const over = floating.some((b) => Math.min(r.right, b.right) - Math.max(r.left, b.left) > 0 && Math.min(r.bottom, b.bottom) - Math.max(r.top, b.top) > 0);
  return {
    words: words.join(" "), covered, pageScrolls: scroller.scrollHeight > innerHeight + 1, toolClear: floating.length === 2 && !over,
    leftScrolls: left.scrollHeight > left.clientHeight + 1, rightScrolls: right.scrollHeight > right.clientHeight + 1,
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

test("the 2D room's status bar can be read whole in a laptop's window, and each side pane's last control is in reach above it", async ({ page }) => {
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
    const reading = await read(page);
    expect(reading.words, size).toContain("Escape routes and maximum Not recorded");
    if (view.where === "desk") { readings.push({ size, leftScrolls: reading.leftScrolls, rightScrolls: reading.rightScrolls }); continue; }
    if (view.where === "tablet") { readings.push({ size, rightScrolls: reading.rightScrolls }); continue; }
    if (view.where === "phone") { readings.push({ size, pageScrolls: reading.pageScrolls }); continue; }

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

    readings.push({
      size, covered: reading.covered, pageScrolls: reading.pageScrolls, toolClear: reading.toolClear,
      left: { ...left, pressed: leftPressed }, right: { ...right, pressed: rightPressed },
    });
  }

  // The planner's shell: a copy of the page inside it, in a window where the stand-alone page's panes scroll.
  await page.setViewportSize({ width: 1366, height: 650 });
  readings.push({ size: "1366x650 in a shell", panes: await page.evaluate(() => {
    const original = document.querySelector(".bp-root");
    const root = document.getElementById("root");
    if (original === null || root === null) throw new Error("the page has no root");
    const shell = document.createElement("div");
    shell.append(original.cloneNode(true));
    root.append(shell);
    const panes = [...shell.querySelectorAll(".bp-left, .bp-right")].map((pane) => getComputedStyle(pane).overflowY);
    shell.remove();
    return panes;
  }) });

  const inReach = { inView: true, onTop: true, pageScrolled: false, pressed: true };
  expect(readings).toEqual([...WINDOWS.map((view) => {
    const size = `${String(view.width)}x${String(view.height)}`;
    if (view.where === "desk") return { size, leftScrolls: false, rightScrolls: false };
    if (view.where === "tablet") return { size, rightScrolls: false };
    if (view.where === "phone") return { size, pageScrolls: false };
    return { size, covered: [], pageScrolls: false, toolClear: true, left: inReach, right: inReach };
  }), { size: "1366x650 in a shell", panes: ["visible", "visible"] }]);
});
