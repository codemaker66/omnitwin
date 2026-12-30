import { expect, test, type BrowserContext, type Page, type Route } from "@playwright/test";
import { HallkeeperSheetV2Schema, type SheetEventNumbers } from "@omnitwin/types";
import { unreadableText } from "./support/readability.js";

test.use({ deviceScaleFactor: 2, locale: "en-GB", launchOptions: { args: ["--lang=en-GB"] } });

/** The moment as the owner is to see it: a window that holds the whole form, and put back as it was. */
async function show(page: Page, name: string, width: number, at: string | null, tall: number, block: "start" | "center" | "end" | "only" = "start", phone = 844): Promise<void> {
  if (width !== 390 && width !== 1440) return;
  const was = page.viewportSize();
  await page.setViewportSize({ width, height: width < 500 ? phone : tall });
  await page.waitForTimeout(600);
  const file = `${process.env["LAB_OUT"] ?? "test-results"}/${name}-${String(width)}.png`;
  if (at !== null && block === "only") {
    // A picture of a part taller than the window catches the hidden link of the page's head in its middle.
    await page.addStyleTag({ content: ".dashboard-layout-skip:not(:focus) { visibility: hidden !important; }" });
    await page.locator(at).first().screenshot({ path: file, animations: "disabled" });
    if (was !== null) await page.setViewportSize(was);
    return;
  }
  if (at !== null) await page.locator(at).first().evaluate((one, where) => { one.scrollIntoView({ block: where, behavior: "instant" }); }, block === "only" ? "start" : block);
  await page.waitForTimeout(500);
  await page.screenshot({ path: file });
  if (was !== null) await page.setViewportSize(was);
}

const planOf = (top: number, chairsAtTop: number, lectern: boolean): unknown => {
  let made = 0;
  const one = (name: string, category: string, x: number, z: number, widthM: number, depthM: number, rotationY = 0, collisionType = "box"): unknown => {
    made += 1;
    return { objectId: `90000000-0000-4000-8000-${String(made).padStart(12, "0")}`, assetDefinitionId: "90000000-0000-4000-9000-000000000001", name, category, x, z, rotationY, scale: 1, widthM, depthM, collisionType };
  };
  const rounds = Array.from({ length: 12 }, (_, at) => ({ x: 2.6 + (at % 6) * 3.16, z: at < 6 ? 4.35 : 7.85 }));
  return {
    coordinateSpace: "real_m_v1", outline: [{ x: 0, z: 0 }, { x: 21, z: 0 }, { x: 21, z: 10 }, { x: 0, z: 10 }],
    objects: [
      ...rounds.flatMap(({ x, z }) => [one("6ft Round Table", "table", x, z, 1.83, 1.83, 0, "cylinder"), ...Array.from({ length: 10 }, (_, seat) => {
        const turn = (seat / 10) * 2 * Math.PI + Math.PI / 10;
        return one("Banquet Chair", "chair", x + Math.cos(turn) * 1.22, z + Math.sin(turn) * 1.22, 0.45, 0.5, Math.PI / 2 - turn);
      })]),
      ...Array.from({ length: top }, (_, at) => one("6ft Trestle Table", "table", 10.5 + (at - (top - 1) / 2) * 1.83, 1.05, 1.83, 0.76)),
      ...Array.from({ length: chairsAtTop }, (_, at) => one("Banquet Chair", "chair", 10.5 + (at - (chairsAtTop - 1) / 2) * 0.72, 0.36, 0.45, 0.5)),
      ...(lectern ? [one("Lectern", "other", 6.2, 1.05, 0.6, 0.5)] : []),
    ],
  };
};

// Pictures of the setup sheet for T-1091, in each state of how many its room is set for: on a phone and at a desk, and
// as the browser prints it. The PDFs (the sheet's own and the day's cover) come from make-pdfs.mts beside this file.
// Every name is made up, and the API is a stand-in that answers every question the sheet asks. Not part of the product.
//
//   Copy beside packages/web/e2e/support as packages/web/e2e/look-set-for.spec.ts and play it like any browser case;
//   LAB_OUT names the folder for the pictures.

test.use({ launchOptions: { args: ["--lang=en-GB"] }, locale: "en-GB", timezoneId: "Europe/London" });

const API = "http://localhost:3001";
const uuid = (n: number): string => `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [HALL, ROOM, SHEET] = [uuid(2), uuid(10), uuid(401)];
const NOW = "2026-10-03T08:10:00.000Z";
const ITEM = { afterDepth: 0, isAccessory: false, notes: "" };

interface Look { readonly name: string; readonly numbers?: SheetEventNumbers | null; readonly drawn: number; readonly line: string; readonly note: string | null; readonly starts?: string }
const APART = (count: string): string => `This layout was approved with ${count}. Set what is drawn, and ask the duty manager.`;
const LOOKS: readonly Look[] = [
  { name: "1 set for", numbers: { setFor: 130, expected: 126 }, drawn: 130, line: "Set for 130 · 126 expected", note: null },
  { name: "2 only expected", numbers: { setFor: null, expected: 126 }, drawn: 126, line: "126 expected", note: null },
  { name: "3 only the layouts", numbers: { setFor: null, expected: null }, drawn: 120, line: "Layout for 120", note: null },
  { name: "4 nobodys", numbers: { setFor: null, expected: null }, drawn: 0, line: "Guests not set", note: null },
  { name: "5 approved with another", numbers: { setFor: 130, expected: 126 }, drawn: 120, line: "Set for 130 · 126 expected", note: APART("120") },
  { name: "6 four figures", numbers: { setFor: 1250, expected: 1200 }, drawn: 1100, line: "Set for 1,250 · 1,200 expected", note: APART("1,100") },
  // An API from before this change leaves the key out: the page reads as it did.
  { name: "7 an older API", drawn: 120, line: "120 guests", note: null },
  // For a day in another year than the one it is opened and printed in.
  { name: "8 next year", numbers: { setFor: 130, expected: null }, drawn: 130, line: "Set for 130", note: null, starts: "2027-01-02T18:30:00.000Z" },
];

const before = (iso: string, minutes: number): string => new Date(Date.parse(iso) - minutes * 60_000).toISOString();

function sheetOf({ numbers, drawn, starts = "2026-10-03T17:30:00.000Z" }: Look): unknown {
  return HallkeeperSheetV2Schema.parse({
    venue: { name: "Trades Hall Glasgow", address: "85 Glassford Street", logoUrl: null, timezone: "Europe/London" },
    space: { name: "Grand Hall", widthM: 21, lengthM: 10, heightM: 7 },
    config: { id: SHEET, name: "Chamber dinner", layoutStyle: "dinner-banquet", guestCount: drawn },
    timing: { eventStart: starts, setupBy: before(starts, 150), bufferMinutes: 150 },
    instructions: null, diagramUrl: null, floorPlan: planOf(drawn > 120 ? 4 : 0, drawn - 120, false),
    approval: drawn > 120 ? { version: 4, approvedAt: "2026-10-02T09:05:00.000Z", approverName: "Fiona Grant" } : { version: 3, approvedAt: "2026-10-01T15:12:00.000Z", approverName: "Fiona Grant" },
    phases: [{ phase: "furniture", zones: [{ zone: "Centre", rows: [
      { key: "furniture|Centre|6ft Round Table|0", name: "6ft Round Table", category: "table", qty: 12, ...ITEM },
      { key: "furniture|Centre|Banquet Chair|0", name: "Banquet Chair", category: "chair", qty: drawn, ...ITEM },
      { key: "furniture|Centre|6ft Trestle Table|0", name: "6ft Trestle Table", category: "table", qty: drawn > 120 ? 4 : 0, ...ITEM },
    ].filter((row) => row.qty > 0) }] }],
    totals: { entries: [], totalRows: drawn > 120 ? 3 : 2, totalItems: 12 + drawn + (drawn > 120 ? 4 : 0) },
    webViewUrl: `http://localhost:5173/hallkeeper/${SHEET}`, generatedAt: NOW,
    ...(numbers === undefined ? {} : { eventNumbers: numbers }),
  });
}

async function serve(context: BrowserContext, look: Look): Promise<string[]> {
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
  await on(`/hallkeeper/${SHEET}/v2**`, (route) => json(route, sheetOf(look)));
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

for (const [size, width, height] of [["a phone", 390, 844], ["a desk", 1440, 900]] as const) {
  test.describe(`how many the room is set for, on ${size}`, () => {
    test.use({ viewport: { width, height } });
    for (const look of LOOKS) {
      test(look.name, async ({ page, context }) => {
        const unanswered = await serve(context, look);
        await page.clock.setFixedTime(new Date(NOW));
        await page.goto(`/hallkeeper/${SHEET}`);
        await expect(page.locator(".hkf-facts").getByText(look.line, { exact: true })).toBeVisible({ timeout: 30_000 });
        await expect(page.getByRole("checkbox", { name: /^6ft Round Table/u })).toBeEnabled();
        const note = page.locator(".hkf-drawn-for");
        if (look.note === null) await expect(note).toHaveCount(0);
        else await expect(note).toHaveText(look.note);
        await insidePage(page, look.name);
        expect(await unreadableText(page, ".hkf-app", look.name)).toEqual([]);
        await page.screenshot({ path: kept(`${look.name}, ${size}.png`), fullPage: true });
await show(page, look.note === null ? "setfor-sheet" : "setfor-apart", width, null, 1000);

        await page.emulateMedia({ media: "print" });
        const paper = page.locator(".hk-print-only").first();
        await expect(paper).toContainText(look.line);
        if (look.note !== null) await expect(page.locator(".hk-print-drawn-for")).toHaveText(look.note);
        if (look.starts !== undefined) await expect(paper).toContainText("Sat 2 Jan 2027");
        await page.screenshot({ path: kept(`${look.name}, paper, ${size}.png`), fullPage: true });
        expect(unanswered, "every question the sheet asks has an answer").toEqual([]);
      });
    }
  });
}
