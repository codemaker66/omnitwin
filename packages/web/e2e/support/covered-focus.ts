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

export async function walkBackUp(page: Page): Promise<WalkBack> {
  await page.evaluate((reachable) => {
    const all = Array.from(document.querySelectorAll<HTMLElement>(`.dashboard-layout-content :is(${reachable})`)).filter((one) => one.checkVisibility());
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
    all.at(-1)?.focus();
  }, REACHABLE);
  const covered: string[] = [];
  let places = 0;
  for (; places < 200; places += 1) {
    const at = await page.evaluate(async () => {
      // A page glides when it scrolls: it is looked at once it has come to rest.
      let [y, still] = [window.scrollY, 0];
      while (still < 4) {
        await new Promise(requestAnimationFrame);
        still = window.scrollY === y ? still + 1 : 0;
        y = window.scrollY;
      }
      const here = document.activeElement;
      if (here === null || here.closest(".dashboard-layout-content") === null) return null;
      const box = here.getBoundingClientRect();
      // Its first line: of something taller than the window, that is what is read first.
      const top = document.elementFromPoint(box.left + box.width / 2, box.top + Math.min(box.height / 2, 12));
      const seen = top !== null && (here.contains(top) || top.contains(here));
      return { seen, name: `${here.tagName.toLowerCase()} "${(here.getAttribute("aria-label") ?? here.textContent).trim().slice(0, 60)}" at ${String(Math.round(box.top))}` };
    });
    if (at === null) break;
    if (!at.seen) covered.push(at.name);
    await page.keyboard.press("Shift+Tab");
  }
  return { places, covered };
}
