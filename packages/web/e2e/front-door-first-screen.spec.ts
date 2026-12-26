import { expect, test, type Page } from "@playwright/test";

// ---------------------------------------------------------------------------
// The front door's first screen stands in index.html, and the page takes its
// place when it has come (src/lib/front-door-block.ts). Its words are held to
// the page's by a unit test. That it looks the same, that nobody sees the
// change, and that a press before it still counts are the browser's to show.
// ---------------------------------------------------------------------------

const STANDING = "#vv-front-door";
const PAGE = "[data-testid='rooms-home']";
/** The page's own script, by the name each server gives it: the development server, and the app built for these cases. */
const PAGE_SCRIPT = /\/(?:src\/pages\/RoomsHomePage\.tsx|assets\/RoomsHomePage-[\w-]+\.js)/u;

/** The ways in light up slowly: this one is under the keyboard here, the other under a resting mouse. */
const WAY_IN = "Walk the room";
const OTHER_WAY_IN = "Plan Grand Hall";

interface Watched { frames: number; without: number; bare: number; moved: number; faded: number; shift: number }
declare global { interface Window { __watched: Watched } }

/** From now on, frame by frame: is the hall's name ever gone, or elsewhere? Does one of the ways in change its colours?
 *  Does the page ever stand there with a photograph that has no picture yet? */
function watch(): void {
  const seen: Watched = { frames: 0, without: 0, bare: 0, moved: 0, faded: 0, shift: 0 };
  window.__watched = seen;
  const names = (): Element[] => [...document.querySelectorAll("h1.rooms__heroName")].filter((name) => name.checkVisibility({ opacityProperty: true }));
  const first = names()[0]?.getBoundingClientRect().top;
  const lit = (): string => [...document.querySelectorAll(".rooms__heroActions a")].map((way) => {
    const { color, backgroundColor } = getComputedStyle(way);
    return `${color} on ${backgroundColor}`;
  }).join(", ");
  const was = lit();
  const look = (): void => {
    const now = names();
    seen.frames += 1;
    if (now.length !== 1) seen.without += 1;
    else if (now[0]?.getBoundingClientRect().top !== first) seen.moved += 1;
    if ([...document.querySelectorAll<HTMLImageElement>(".rooms__hero img")].some((image) => !image.complete || image.naturalWidth === 0)) seen.bare += 1;
    if (lit() !== was) seen.faded += 1;
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries() as (PerformanceEntry & { readonly value: number })[]) seen.shift += entry.value;
  }).observe({ type: "layout-shift" });
}

/** Everything down to the hall: where it is, and every property of how it is drawn, once nothing of it fades any more. */
async function drawn(page: Page, root: string): Promise<readonly object[]> {
  return page.evaluate(async (selector) => {
    const screen = document.querySelector(selector);
    const hall = screen?.querySelector(".rooms__hero");
    if (screen === null || hall === null || hall === undefined) return [];
    const upToTheHall = [...screen.querySelectorAll("*")].filter((element) => element.tagName !== "STYLE"
      && (hall.contains(element) || (element.compareDocumentPosition(hall) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0));
    await Promise.all(upToTheHall.flatMap((element) => element.getAnimations()).map((fade) => fade.finished));
    return upToTheHall.map((element) => {
      const { x, y, width, height } = element.getBoundingClientRect();
      const around = element.contains(hall) && element !== hall;
      const style = getComputedStyle(element);
      const properties = [...style].filter((name) => !(
        // The page names its web fonts, which this test keeps away; the fade is for whoever has no first screen. A value with a
        // name (--) draws nothing until a property uses it.
        name === "font-family" || name.startsWith("transition") || name.startsWith("--")
        // What holds the hall goes on below it on the page. It writes no words itself, and only the development server gives
        // it another colour for them, because the site's styles come in another order.
        || (around && /^(?:height|block-size|padding-bottom|padding-block-end|perspective-origin|transform-origin|(?!background-).*color)$/u.test(name))));
      return {
        what: `${element.tagName.toLowerCase()}.${element.getAttribute("class") ?? ""}`,
        at: around ? [x, y, width] : [x, y, width, height],
        ...Object.fromEntries(properties.map((name) => [name, style.getPropertyValue(name)])),
      };
    });
  }, root);
}

test("the front door's first screen stands before its page is there, and the page takes its place unseen", async ({ page }) => {
  let letIn = (): void => undefined;
  let held = Promise.resolve();
  const hold = (): void => { held = new Promise((resolve) => { letIn = resolve; }); };
  const pictures: string[] = [];
  page.on("request", (request) => { if (request.url().includes("/ladder/grand-hall-room")) pictures.push(request.url()); });
  // Not with page.route: that keeps the browser from using what it has already, and the page's own photograph is the one on
  // the screen. A picture that it does ask for anew takes its time.
  const line = await page.context().newCDPSession(page);
  line.on("Fetch.requestPaused", ({ requestId, request: { url } }) => {
    const wait = PAGE_SCRIPT.test(url) ? held : new Promise<void>((resolve) => { setTimeout(resolve, url.includes("/ladder/grand-hall-room") ? 200 : 0); });
    const answer = async (): Promise<void> => {
      if (url.endsWith(".woff2")) await line.send("Fetch.failRequest", { requestId, errorReason: "Failed" });
      else await line.send("Fetch.continueRequest", { requestId });
    };
    // Refused only where the page that asked has gone.
    void wait.then(answer).catch(() => undefined);
  });
  await line.send("Fetch.enable", { patterns: ["*RoomsHomePage*", "*.woff2", "*/ladder/grand-hall-room*"].map((urlPattern) => ({ urlPattern })) });

  for (const [width, height] of [[390, 844], [1440, 900]] as const) {
    const at = `at ${String(width)} by ${String(height)}`;
    await page.setViewportSize({ width, height });
    hold();
    await page.goto("/");
    const standing = page.locator(STANDING);
    await expect(standing.getByRole("heading", { level: 1, name: "Grand Hall" })).toBeVisible();
    await expect.poll(() => standing.locator("img").evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)).toBe(true);
    // The app runs, and with it, on the development server, come the site's common styles, which a built page has from the
    // start. The wait is still said below the hall.
    await expect(page.locator("#vv-bootstrap")).toHaveCount(0);
    await expect(page.getByRole("status").filter({ hasText: "Opening Venviewer" })).toBeInViewport();
    // The keyboard: past the skip link, the head's three links and the planner.
    for (let step = 0; step < 6; step += 1) await page.keyboard.press("Tab");
    await expect(standing.getByRole("link", { name: WAY_IN })).toBeFocused();
    await standing.getByRole("link", { name: OTHER_WAY_IN }).hover();

    const before = await drawn(page, STANDING);
    expect(before.length).toBeGreaterThan(12);
    await page.evaluate(watch);
    letIn();
    await expect(page.locator(PAGE)).toBeVisible();
    await expect(standing).toHaveCount(0);
    // The link under the mouse is let go once the browser has found the mouse on it.
    await expect.poll(() => page.locator(PAGE).getByRole("link", { name: OTHER_WAY_IN }).evaluate((way) => way.style.length)).toBe(0);
    expect.soft(await drawn(page, PAGE), `the same screen ${at}`).toEqual(before);
    await expect(page.locator(PAGE).getByRole("link", { name: WAY_IN })).toBeFocused();
    await expect(page.getByRole("heading", { name: "More rooms" })).toBeVisible();
    const watched = await page.evaluate(() => window.__watched);
    expect(watched.frames).toBeGreaterThan(5);
    expect.soft(watched, `nothing went, moved or lit up again ${at}`).toMatchObject({ without: 0, bare: 0, moved: 0, faded: 0, shift: 0 });
  }

  // Pressed before the page and its form are there: the page brings them to it.
  hold();
  await page.goto("/");
  await page.locator(STANDING).getByRole("link", { name: "Ask about a date" }).click();
  letIn();
  await expect(page.getByTestId("enquiry-composer")).toBeInViewport();

  // The same document at another address: it neither shows nor asks for any of it.
  pictures.length = 0;
  await page.goto("/privacy");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.locator(`${STANDING}, template`)).toHaveCount(0);
  expect(pictures).toEqual([]);
});
