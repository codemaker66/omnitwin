import type { Page } from "@playwright/test";

// ---------------------------------------------------------------------------
// The keyboard's place is seen (WCAG 2.4.11).
//
// The staff header stays at the top of a page that scrolls under it, and what
// lies under it counts as seen to the browser: going back up a page, Shift+Tab
// would leave the keyboard on a button that nobody can see. This walks a page
// from its end to its header, and names each place that something else covers.
// ---------------------------------------------------------------------------

const REACHABLE = "a[href], button:not([disabled]), input:not([type='hidden']):not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex='-1'])";

export interface WalkBack {
  /** How many places the keyboard came to below the header. */
  readonly places: number;
  readonly covered: readonly string[];
}

/** The page glides when it scrolls, and a slow machine can take many frames to begin: looked at before that, the
 *  keyboard would still stand where the page was. So while it is walked the page goes at once to where it would glide. */
async function withoutGliding(page: Page): Promise<void> {
  await page.evaluate(() => {
    const still = new CSSStyleSheet();
    still.replaceSync("* { scroll-behavior: auto !important; }");
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, still];
  });
}

/** What the keyboard is on now, and whether its first line can be seen; null once it has left the page for its header. */
async function placeNow(page: Page): Promise<{ readonly seen: boolean; readonly name: string } | null> {
  return page.evaluate(async () => {
    // What a page brings into view by itself comes a moment after the key: it is looked at once it has come to rest.
    let [y, still] = [window.scrollY, 0];
    while (still < 4) {
      await new Promise(requestAnimationFrame);
      still = window.scrollY === y ? still + 1 : 0;
      y = window.scrollY;
    }
    const here = document.activeElement;
    if (here === null || here.closest(".dashboard-layout-content") === null) return null;
    const box = here.getBoundingClientRect();
    // What scrolls inside a box of its own is cut off at that box, and the window's page is all that stands where it would be.
    let [top, right, bottom, left] = [box.top, box.right, box.bottom, box.left];
    for (let one: Element = here; one.parentElement !== null && one.parentElement !== document.body && getComputedStyle(one).position !== "fixed"; one = one.parentElement) {
      const { overflowX, overflowY } = getComputedStyle(one.parentElement);
      if (overflowX === "visible" && overflowY === "visible") continue;
      const round = one.parentElement.getBoundingClientRect();
      [top, right, bottom, left] = [Math.max(top, round.top), Math.min(right, round.right), Math.min(bottom, round.bottom), Math.max(left, round.left)];
    }
    const name = `${here.tagName.toLowerCase()} "${(here.getAttribute("aria-label") ?? here.textContent ?? "").trim().slice(0, 60)}" at ${String(Math.round(box.top))}`;
    if (right - left < Math.min(box.width, 24) || bottom - top < Math.min(box.height, 24)) return { seen: false, name: `${name}, scrolled out of its own box` };
    // Just under its upper edge: something can hide the start of its first line and no more, and of a thing taller than the window that line is read first.
    const over = document.elementFromPoint((left + right) / 2, top + Math.min((bottom - top) / 2, 4));
    return { seen: over !== null && (here.contains(over) || over.contains(here)), name };
  });
}

/** Presses one key again and again from where the keyboard is, and names each place that it brings there and nobody can
 *  see. A walk that is not on the page at all has looked at nothing, and says so. */
export async function coveredBy(page: Page, key: string, times: number): Promise<readonly string[]> {
  await withoutGliding(page);
  const covered: string[] = [];
  for (let press = 0; press < times; press += 1) {
    await page.keyboard.press(key);
    const at = await placeNow(page);
    if (at === null) return [...covered, `press ${String(press + 1)}: the keyboard is nowhere on the page`];
    if (!at.seen) covered.push(at.name);
  }
  return covered;
}

export async function walkBackUp(page: Page): Promise<WalkBack> {
  await withoutGliding(page);
  await page.evaluate((reachable) => {
    const all = Array.from(document.querySelectorAll<HTMLElement>(`.dashboard-layout-content :is(${reachable})`)).filter((one) => one.checkVisibility());
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
    all.at(-1)?.focus();
  }, REACHABLE);
  const covered: string[] = [];
  let places = 0;
  for (; places < 200; places += 1) {
    const at = await placeNow(page);
    if (at === null) break;
    if (!at.seen) covered.push(at.name);
    await page.keyboard.press("Shift+Tab");
  }
  return { places, covered };
}
