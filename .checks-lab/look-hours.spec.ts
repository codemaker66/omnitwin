import { expect, test, type BrowserContext, type Page, type Route } from "@playwright/test";
import { HallkeeperSheetV2Schema } from "@omnitwin/types";
import { unreadableText } from "./support/readability.js";

// Pictures of a setup sheet that is open while its hours are changed in the Diary (T-1165): said, on paper, and read again.
// Every name is made up, and the API is a stand-in that answers every question the sheet asks. Not part of the product.
//
//   Copy beside packages/web/e2e/support as packages/web/e2e/look-hours.spec.ts and play it like any browser case;
//   LAB_OUT names the folder for the pictures.

test.use({ launchOptions: { args: ["--lang=en-GB"] }, locale: "en-GB", timezoneId: "Europe/London" });

const API = "http://localhost:3001";
const uuid = (n: number): string => `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [HALL, ROOM, SHEET] = [uuid(2), uuid(10), uuid(401)];
const NOW = "2026-10-03T08:10:00.000Z";
const ITEM = { afterDepth: 0, isAccessory: false, notes: "" };

interface Look { readonly name: string; readonly drawn: number; readonly starts?: string; readonly again: "comes" | "fails" | "signed out" }
const LOOKS: readonly Look[] = [
  { name: "hours changed", drawn: 120, again: "comes" },
  { name: "hours changed, not read again", drawn: 120, again: "fails" },
  { name: "hours changed, sign-in expired", drawn: 120, again: "signed out" },
];
const CHECK = `http://localhost:5173/sheet-check?${new URLSearchParams({ s: SHEET, v: "3", h: "0123456789abcdef", t: "fedcba9876543210" }).toString()}`;
const QR = { size: 21, rows: Array.from({ length: 21 }, (_, y) => Array.from({ length: 21 }, (_, x) => ((x * 7 + y * 5 + x * y) % 3 === 0 ? "1" : "0")).join("")) };

const before = (iso: string, minutes: number): string => new Date(Date.parse(iso) - minutes * 60_000).toISOString();

function sheetOf(drawn: number, starts: string): unknown {
  return HallkeeperSheetV2Schema.parse({
    venue: { name: "Trades Hall Glasgow", address: "85 Glassford Street", logoUrl: null, timezone: "Europe/London" },
    space: { name: "Grand Hall", widthM: 21, lengthM: 10, heightM: 7 },
    config: { id: SHEET, name: "Chamber dinner", layoutStyle: "dinner-banquet", guestCount: drawn },
    timing: { eventStart: starts, setupBy: before(starts, 150), bufferMinutes: 150 },
    instructions: null, diagramUrl: null,
    approval: { version: 3, approvedAt: "2026-10-01T15:12:00.000Z", approverName: "Fiona Grant" },
    phases: [{ phase: "furniture", zones: [{ zone: "Centre", rows: [
      { key: "furniture|Centre|6ft Round Table|0", name: "6ft Round Table", category: "table", qty: 12, ...ITEM },
      { key: "furniture|Centre|Banquet Chair|0", name: "Banquet Chair", category: "chair", qty: drawn, ...ITEM },
    ].filter((row) => row.qty > 0) }] }],
    totals: { entries: [], totalRows: 2, totalItems: 12 + drawn },
    webViewUrl: `http://localhost:5173/hallkeeper/${SHEET}`, generatedAt: NOW,
    paperCheck: { url: CHECK, qr: QR },
  });
}

/** `press.made`: the sheet was asked for again by hand. The page may read it twice as it opens. */
async function serve(context: BrowserContext, look: Look, press: { made: boolean }): Promise<string[]> {
  const unanswered: string[] = [];
  const json = (route: Route, data: unknown): Promise<void> => route.fulfill({ json: { data } });
  const on = (path: string, answer: (route: Route) => Promise<void>): Promise<unknown> => context.route(`${API}${path}`, answer);
  await on("/**", (route) => { unanswered.push(route.request().url()); return route.fulfill({ status: 404, json: { error: "Not in this fixture", code: "NOT_FOUND" } }); });
  await on("/notifications**", (route) => json(route, new URL(route.request().url()).pathname.endsWith("unread-count") ? { unread: 0 } : []));
  const room = { id: ROOM, venueId: HALL, name: "Grand Hall", slug: "grand-hall", widthM: "21", lengthM: "10", heightM: "7", floorPlanOutline: [{ x: 0, y: 0 }, { x: 21, y: 0 }, { x: 21, y: 10 }, { x: 0, y: 10 }] };
  await on(`/venues/${HALL}`, (route) => json(route, {
    id: HALL, name: "Trades Hall Glasgow", slug: "a-house", address: "85 Glassford Street", logoUrl: null, brandColour: null, timezone: "Europe/London", spaces: [room],
  }));
  await on(`/configurations/${SHEET}`, (route) => json(route, {
    id: SHEET, spaceId: ROOM, venueId: HALL, userId: null, name: "Chamber dinner", isPublicPreview: false, revision: 3, objects: [], metadata: null, reviewStatus: "approved", guestCount: look.drawn,
  }));
  await on(`/configurations/${SHEET}/review/available-transitions`, (route) => json(route, {
    configurationId: SHEET, currentStatus: "approved", availableTransitions: [], internalDemoReviewEligible: false,
  }));
  await on(`/configurations/${SHEET}/snapshot/latest`, (route) => route.fulfill({ status: 404, json: { error: "No snapshot", code: "NOT_FOUND" } }));
  await on(`/hallkeeper/${SHEET}/v2**`, (route) => {
    if (!press.made) return json(route, sheetOf(look.drawn, "2026-10-03T17:30:00.000Z"));
    if (look.again === "fails") return route.fulfill({ status: 503, json: { error: "Service unavailable", code: "SERVICE_UNAVAILABLE" } });
    if (look.again === "signed out") return route.fulfill({ status: 401, json: { error: "Sign in again", code: "UNAUTHORIZED" } });
    return json(route, sheetOf(look.drawn, "2026-10-03T18:30:00.000Z"));
  });
  await on("/public/sheet-check**", (route) => json(route, { state: "current", version: 3, hours: press.made && look.again === "comes" ? "as_printed" : "changed" }));
  await on(`/hallkeeper/${SHEET}/progress**`, (route) => json(route, { configId: SHEET, eventId: null, linkedEvents: 0, checked: {}, quantities: {} }));
  await context.addInitScript(() => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: {
      id: "20000000-0000-4000-8000-000000000901", name: "Elaine", email: "elaine@venue.test", role: "hallkeeper", platformRole: "none", venueId: "20000000-0000-4000-8000-000000000002",
    }, writable: false });
  });
  return unanswered;
}

const kept = (name: string): string => `${process.env["LAB_OUT"] ?? "test-results"}/${name.replaceAll(", ", "-").replaceAll(" ", "-")}`;
const insidePage = async (page: Page, name: string): Promise<void> => {
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(wide, `${name}: the page does not scroll sideways`).toBeLessThanOrEqual(0);
};

const MARK = "The hours have changed";
for (const [size, width, height] of [["the narrowest phone", 320, 568], ["a phone", 390, 844], ["a desk", 1280, 900]] as const) {
  test.describe(`a sheet that is open while its hours are changed, on ${size}`, () => {
    test.use({ viewport: { width, height } });
    for (const look of LOOKS) {
      test(look.name, async ({ page, context }) => {
        const press = { made: false };
        const unanswered = await serve(context, look, press);
        await page.clock.install({ time: new Date(NOW) });
        await page.goto(`/hallkeeper/${SHEET}`);
        await expect(page.getByRole("checkbox", { name: /^6ft Round Table/u })).toBeEnabled({ timeout: 30_000 });
        await expect(page.getByRole("alert", { name: MARK })).toHaveCount(0);
        await page.evaluate(() => { window.dispatchEvent(new Event("online")); });
        const mark = page.getByRole("alert", { name: MARK }).filter({ visible: true });
        await expect(mark).toBeVisible();
        await insidePage(page, look.name);
        expect(await unreadableText(page, ".hkf-app", look.name)).toEqual([]);
        await page.screenshot({ path: kept(`${look.name}, 1 said, ${size}.png`), fullPage: true });
        await page.emulateMedia({ media: "print" });
        await expect(page.locator(".hk-print-only").first()).toContainText(MARK);
        await page.screenshot({ path: kept(`${look.name}, 2 paper, ${size}.png`), fullPage: true });
        await page.emulateMedia({ media: "screen" });
        press.made = true;
        await mark.getByRole("button", { name: "Read the sheet again" }).click();
        if (look.again === "comes") await expect(mark).toHaveCount(0);
        else await expect(mark).toContainText(look.again === "fails" ? "could not be read again just now" : "Your sign-in has expired");
        await insidePage(page, look.name);
        await page.screenshot({ path: kept(`${look.name}, 3 after the press, ${size}.png`), fullPage: true });
        expect(unanswered, "every question the sheet asks has an answer").toEqual([]);
      });
    }
  });
}
