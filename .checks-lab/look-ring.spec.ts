import { expect, test, type Page } from "@playwright/test";
import type { ReplyAlarm } from "@omnitwin/types";
import type { Enquiry } from "../src/api/enquiries.js";

// Pictures of the first screen's line about deposits (T-943), and of the privacy page's words about payments,
// at phone and desktop size. Put beside the browser stories (packages/web/e2e/) to run; LAB_OUT names the folder.
// Every name is made up.
const OUT = process.env.LAB_OUT ?? "test-results";
const API = "http://localhost:3001";
const VENUE_ID = "00000000-0000-4000-8000-000000009301";
const HALL_ID = "00000000-0000-4000-8000-000000009302";
const FIRST_ID = "00000000-0000-4000-8000-000000009303";
const HOUR = 3_600_000;

const FIRST: Enquiry = {
  id: FIRST_ID, venueId: VENUE_ID, spaceId: HALL_ID, configurationId: null, userId: null, guestEmail: "elaine@first.example.test", guestPhone: null,
  guestName: null, state: "submitted", name: "Elaine Fraser", email: "elaine@first.example.test", preferredDate: "2027-05-14", eventType: "wedding",
  estimatedGuests: 120, message: "We loved the Grand Hall. Is 14 May free?", source: "website", roomChosen: true,
  createdAt: new Date(Date.now() - 30 * HOUR).toISOString(), updatedAt: new Date(Date.now() - 30 * HOUR).toISOString(),
};
const SECOND: Enquiry = { ...FIRST, id: "00000000-0000-4000-8000-000000009304", name: "Hamish Baird", email: "hamish@first.example.test", guestEmail: "hamish@first.example.test",
  eventType: "corporate dinner", estimatedGuests: 80, preferredDate: "2027-03-04", createdAt: new Date(Date.now() - 2 * HOUR).toISOString(), updatedAt: new Date(Date.now() - 2 * HOUR).toISOString() };

interface House { readonly deposits: number | "unread" | "late"; readonly alarm: boolean }

async function serve(page: Page, house: House): Promise<() => void> {
  let letGo = (): void => undefined;
  const late = new Promise<void>((done) => { letGo = done; });
  await page.addInitScript(({ venueId }) => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", {
      value: { id: "00000000-0000-4000-8000-000000009391", email: "sales@first.example.test", role: "sales", platformRole: "none", venueId, name: "Sorcha Reid" }, writable: false,
    });
  }, { venueId: VENUE_ID });
  await page.route(`${API}/**`, async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/proposals/desk") {
      if (house.deposits === "unread") { await route.fulfill({ status: 503, json: { error: "Not now", code: "UNAVAILABLE" } }); return; }
      if (house.deposits === "late") await late;
      await route.fulfill({ json: { data: [], meta: { total: 0 }, statusCounts: {}, depositsToCome: house.deposits === "late" ? 3 : house.deposits } });
    } else if (pathname === "/enquiries/reply-alarm") {
      const waits = { id: FIRST_ID, arrivedAt: FIRST.createdAt };
      const alarm = { thresholdHours: 24, asOf: new Date().toISOString(), overdue: house.alarm ? 1 : 0, longest: house.alarm ? waits : null,
        enquiries: house.alarm ? [waits] : [], nextDueAt: null } satisfies ReplyAlarm;
      await route.fulfill({ json: { data: alarm } });
    } else if (pathname === "/enquiries") {
      await route.fulfill({ json: { data: [SECOND, FIRST], meta: { total: 2, limit: 20, offset: 0, order: "created_desc" } } });
    } else if (pathname === `/venues/${VENUE_ID}` || pathname === "/venues") {
      const venue = { id: VENUE_ID, name: "Trades Hall Glasgow", slug: "trades-hall", address: "85 Glassford Street", logoUrl: null, brandColour: null,
        spaces: [{ id: HALL_ID, venueId: VENUE_ID, name: "Grand Hall", slug: "grand-hall", widthM: "21", lengthM: "10.5", heightM: "7", floorPlanOutline: [], sortOrder: 0 }] };
      await route.fulfill({ json: { data: pathname === "/venues" ? [venue] : venue } });
    } else if (pathname === "/notifications/unread-count") await route.fulfill({ json: { data: { unread: 0 } } });
    else if (pathname.startsWith("/notifications")) await route.fulfill({ json: { data: [] } });
    else await route.fulfill({ status: 404, json: { error: `Not mocked: ${pathname}` } });
  });
  return () => { letGo(); };
}

async function settled(page: Page): Promise<void> {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.evaluate(() => Promise.all(document.getAnimations()
    .filter((one) => one.effect?.getComputedTiming().endTime !== Infinity).map((one) => one.finished.catch(() => undefined))).then(() => undefined));
}

async function look(page: Page, name: string, width: number): Promise<void> {
  await settled(page);
  await page.screenshot({ path: `${OUT}/${name}-${String(width)}.png` });
  expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `${name} at ${String(width)} is not wider than the screen`).toBeLessThanOrEqual(1);
}

async function open(page: Page, house: House, width: number): Promise<() => void> {
  await page.setViewportSize({ width, height: width < 500 ? 844 : 900 });
  const letGo = await serve(page, house);
  await page.goto("/dashboard");
  await expect(page.getByRole("button", { name: /^Elaine Fraser,/u })).toBeVisible({ timeout: 20_000 });
  return letGo;
}

for (const width of [320, 390, 1440]) {
  test(`the ring at ${String(width)}`, async ({ page }) => {
    await open(page, { deposits: 3, alarm: false }, width);
    const line = page.getByTestId("deposits-not-on-record");
    await expect(line).toBeVisible();
    const words = (await line.evaluate((one) => { const range = document.createRange(); range.selectNodeContents(one); return range.getBoundingClientRect().left; }));
    const heading = (await page.getByRole("heading", { name: "Enquiries", level: 1 }).boundingBox())?.x ?? -1;
    console.log(`WORDS ${String(width)} ${String(words)} heading ${String(heading)}`);
    await line.focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    await expect(line).toBeFocused();
    await look(page, "ring-after", width);
    await page.locator(".enq-head").screenshot({ path: `${OUT}/ring-after-${String(width)}-part.png` });
    const height = (await line.boundingBox())?.height ?? 0;
    expect(height).toBeGreaterThanOrEqual(44);
    await page.addStyleTag({ content: ".enq-desk .enq-waits a:focus-visible { outline-offset: 2px; } .enq-desk .enq-waits a { margin-inline: 0; padding-inline: 0; }" });
    await page.locator(".enq-head").screenshot({ path: `${OUT}/ring-before-${String(width)}-part.png` });
  });
}
