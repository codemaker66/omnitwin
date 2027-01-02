import { expect, test, type Page } from "@playwright/test";
import { contrastBetween, contrastOnPicture, unreadableText } from "./support/readability.js";

// ---------------------------------------------------------------------------
// The front door — responsive audit (T-616). Successor to
// landing-rite-responsive.spec.ts: on 26 September 2026 Blake retired the
// Rite and the other older home page designs from public addresses, and `/`
// became the one home page, carrying the Grand Hall, the rooms, capacities by
// layout, the wedding rates and the enquiry form.
//
// Every viewport must: render the hero, never overflow horizontally, keep the
// whole page reachable (rooms → capacities → rates → the form → the legal
// links beside it), and produce zero runtime errors. Reduced motion is
// emulated so assertions run against the settled page.
//
// On a phone and on a computer its words are measured as well: 12 px or more,
// and 4.5:1 against what is behind them (3:1 for large ones). A word over a
// photograph is read against the ground that its own block paints, and not
// against the picture.
// ---------------------------------------------------------------------------

interface ViewportSpec {
  readonly label: string;
  readonly width: number;
  readonly height: number;
  /** Where the words are measured too, and how wide the page is then. */
  readonly wordsMeasuredAt?: number;
}

const VIEWPORTS: readonly ViewportSpec[] = [
  { label: "320x568 phone", width: 320, height: 568 },
  { label: "390x844 phone", width: 390, height: 844, wordsMeasuredAt: 390 },
  { label: "768x1024 tablet portrait", width: 768, height: 1024 },
  { label: "1280x800 desktop", width: 1280, height: 800, wordsMeasuredAt: 1440 },
  { label: "2048x1000 desktop", width: 2048, height: 1000 },
];

function collectRuntimeErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (error) => {
    errors.push(error.message);
  });
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  return errors;
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow, "the front door must never overflow horizontally").toBeLessThanOrEqual(1);
}

for (const viewport of VIEWPORTS) {
  test(`the front door holds its composition at ${viewport.label}`, async ({ page }) => {
    const errors = collectRuntimeErrors(page);
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.emulateMedia({ reducedMotion: "reduce" });

    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1, name: "Grand Hall", exact: true })).toBeVisible();
    await expectNoHorizontalOverflow(page);

    // The rooms, then the facts that decide a booking.
    await page.getByRole("heading", { name: "More rooms", exact: true }).scrollIntoViewIfNeeded();
    await expect(page.getByTestId("room-card-saloon")).toBeVisible();
    const capacities = page.getByRole("table");
    await capacities.scrollIntoViewIfNeeded();
    await expect(capacities.getByRole("row", { name: /The Grand Hall/u })).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await page.getByRole("heading", { name: "Wedding hire", exact: true }).scrollIntoViewIfNeeded();
    await expect(page.getByText("£2,900", { exact: true })).toBeVisible();
    // Last year's prices went with last year, and no price stands far from what it is for.
    await expect(page.getByRole("heading", { level: 3, name: "2026", exact: true })).toHaveCount(0);
    const widths = await page.locator(".fr-rate-card").evaluateAll((cards) => cards.map((card) => card.getBoundingClientRect().width));
    expect(Math.max(...widths), "the widest list of prices").toBeLessThan(600);

    // The form that reaches the venue, and the privacy notice beside it.
    const composer = page.getByTestId("enquiry-composer");
    await composer.scrollIntoViewIfNeeded();
    await expect(composer.getByRole("button", { name: "Send enquiry" })).toBeVisible();
    await expectNoHorizontalOverflow(page);
    const legal = page.getByRole("navigation", { name: "Legal" });
    await legal.scrollIntoViewIfNeeded();
    await expect(legal.getByRole("link", { name: "Privacy" })).toHaveAttribute("href", "/privacy");

    if (viewport.wordsMeasuredAt !== undefined) {
      await page.setViewportSize({ width: viewport.wordsMeasuredAt, height: viewport.height });
      expect(await unreadableText(page, ".rooms", `the front door, ${String(viewport.wordsMeasuredAt)} wide`)).toEqual([]);
    }

    expect(errors).toEqual([]);
  });
}

test("every Ask about a date reaches the composer, from the front door and from a link that went nowhere", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "Grand Hall", exact: true })).toBeVisible();
  await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Ask about a date" }).click();
  await expect(page).toHaveURL((url) => url.pathname === "/" && url.hash === "#enquire");
  await expect(page.getByTestId("enquiry-composer")).toBeInViewport();

  // The designed not-found page sends a visitor to the same form; the front
  // door loads after the hash was read, so it must find the form itself.
  await page.goto("/an-old-link-that-has-moved");
  await expect(page.getByRole("heading", { level: 1, name: "There is no page at this address" })).toBeVisible();
  await page.getByRole("link", { name: "Ask about a date" }).click();
  await expect(page).toHaveURL((url) => url.pathname === "/" && url.hash === "#enquire");
  await expect(page.getByTestId("enquiry-composer")).toBeInViewport();
});

// About's card for the panorama tour has a picture of the building behind its words. On a phone they stood across the
// bright middle of it, where up to two thirds of a line stayed below the contrast that small words need. They stand
// beneath the picture there.
test("the words on about's tour card can be read over its picture, on phones and on a computer", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/fresh");
  const card = page.locator(".fr-tour-door");
  const picture = card.getByRole("img");
  // The smallest phone, a usual one, up to where the card changes and beyond it, a phone held sideways, a laptop.
  for (const [width, height] of [[320, 568], [390, 844], [600, 844], [640, 844], [641, 844], [844, 390], [1366, 768]] as const) {
    await page.setViewportSize({ width, height });
    await card.evaluate((element) => { element.scrollIntoView({ block: "center" }); });
    await expect.poll(() => picture.evaluate((image: HTMLImageElement) => image.decode().then(() => true, () => false)),
      `the picture is there, ${String(width)} wide`).toBe(true);
    for (const words of [card.getByRole("heading"), card.getByRole("paragraph")]) {
      expect(await contrastOnPicture(page, words), `${await words.innerText()}, ${String(width)} wide`).toBeGreaterThanOrEqual(4.5);
    }
    // The words that stand in for the picture when it does not come stand on the card's own ground.
    const ink = await picture.evaluate((image) => getComputedStyle(image).color);
    const ground = await card.evaluate((element) => getComputedStyle(element).backgroundColor);
    expect(contrastBetween(ink, ground), `the picture's own words, ${String(width)} wide`).toBeGreaterThanOrEqual(4.5);
  }
});
