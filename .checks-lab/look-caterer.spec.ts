import { expect, test, type Page, type Route } from "@playwright/test";
import {
  EventDayOpsBoardSchema, SupplierPassBoardSchema, SupplierSafePackViewSchema, dietaryNeedsAboveGuests, supplierDietaryDetail,
  type SupplierDietaryCounts, type SupplierPassBoard, type SupplierSafePackView,
} from "@omnitwin/types";
import { unreadableOnPaper, unreadableText } from "./support/readability.js";

// Pictures of how many guests need what: on the caterer's page (six needs, one need, none recorded, written notes beside
// the numbers and alone, a number above the guests, moved since, a pass from before the numbers), on paper, and on the
// office's sheet before the press and its list of passes. The API is a stand-in whose answers go through the shared
// schemas, and the line is written by the product's own words. Every name, number and time is made up. Not part of the product.
//
//   Copy beside packages/web/e2e/support as packages/web/e2e/look-caterer.spec.ts; LAB_OUT names the folder for the pictures.

test.use({ launchOptions: { args: ["--lang=en-GB"] }, locale: "en-GB", timezoneId: "Europe/London", serviceWorkers: "block" });

const API = "http://localhost:3001";
const uuid = (n: number): string => `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [HALL, EVENT, HANDOFF, KITCHEN, FLOWERS, RIVERBANK, BLOOM, DUE] = [uuid(2), uuid(500), uuid(502), uuid(503), uuid(504), uuid(505), uuid(506), uuid(507)];
const NOW = "2026-12-02T12:00:00.000Z";
const TOKEN = "riverbank-".padEnd(43, "k");
const NOTHING: SupplierDietaryCounts = { vegetarian: 0, vegan: 0, glutenFree: 0, nutFree: 0, halal: 0, kosher: 0 };
const says = (counts: Partial<SupplierDietaryCounts>, notes = false): string => supplierDietaryDetail({ counts: { ...NOTHING, ...counts }, notes });

const SIX = { vegetarian: 16, vegan: 12, glutenFree: 10, nutFree: 12, halal: 14, kosher: 11 };
const USUAL = { vegetarian: 6, vegan: 2, nutFree: 2 };
const TO_ASK = "The venue has dietary needs on record. They are not on this page: ask for the numbers before you order.";
const NONE = "No dietary needs are recorded in this plan. Ask the venue whether there are any.";

interface Scene { readonly name: string; readonly detail: string; readonly now?: string; readonly needs: readonly string[]; readonly reads: readonly (string | RegExp)[] }
const SCENES: readonly Scene[] = [
  { name: "a six needs", detail: says(SIX), needs: ["16 vegetarian", "12 vegan", "10 gluten free", "12 no nuts", "14 halal", "11 kosher"], reads: ["One guest can be in more than one of these."] },
  { name: "b one need", detail: says({ kosher: 1 }), needs: ["1 kosher"], reads: [] },
  { name: "c none recorded", detail: says({}), needs: [], reads: [NONE] },
  { name: "d notes beside the numbers", detail: says(USUAL, true), needs: ["6 vegetarian", "2 vegan", "2 no nuts"],
    reads: ["One guest can be in more than one of these.", "The venue has written notes besides the numbers. Ask the office about them."] },
  { name: "e notes alone", detail: says({}, true), needs: [], reads: ["No numbers are recorded in this plan.", "The venue has written notes. Ask the office about them before you order."] },
  { name: "f moved since", detail: says(USUAL), now: says({ ...USUAL, vegetarian: 7, halal: 3 }), needs: ["6 vegetarian", "2 vegan", "2 no nuts"], reads: [/It says now: 7\svegetarian\s· 2\svegan\s· 2\sno\snuts\s· 3\shalal\. Ask Kerry Mackay which to go by\./u] },
  { name: "g gone since", detail: says({ kosher: 1 }), now: NONE, needs: ["1 kosher"], reads: [`The venue's record has changed since this page was made. It says now: ${NONE} Ask Kerry Mackay which to go by.`] },
  { name: "h more than the guests", detail: says({ ...USUAL, vegetarian: 9999 }), needs: ["9999 vegetarian", "2 vegan", "2 no nuts"], reads: [] },
  { name: "i a pass from before", detail: TO_ASK, now: says(USUAL, true), needs: [], reads: [TO_ASK, /It says now: 6\svegetarian/u] },
];

function brief(scene: Scene): SupplierSafePackView {
  const line = { kind: "handoff_instruction", arrivalWindow: null, sourceRef: null } as const;
  return SupplierSafePackViewSchema.parse({
    title: "Riverbank Catering", venueName: "Trades Hall Glasgow", supplierName: "Riverbank Catering", contactName: "Alex", contactEmail: null, contactPhone: null,
    status: "issued", safeStatus: "supplier_safe_operations_handoff", issuedAt: "2026-12-01T14:02:00.000Z", expiresAt: "2026-12-12T23:00:00.000Z",
    items: [
      { ...line, title: "How many guests", detail: "About 80 guests expected. The final number is not settled yet.", sortOrder: 0, line: { kind: "guests", changed: null } },
      { ...line, title: "When they eat and drink", detail: "Guests arrive at 17:30.\nDrinks reception at 18:00.\nDinner at 19:00, for 80 guests.", sortOrder: 1, line: { kind: "meals", changed: null } },
      { ...line, title: "Dietary needs", detail: scene.detail, sortOrder: 2, line: { kind: "dietary", changed: scene.now === undefined ? null : { now: scene.now } } },
      { ...line, title: "Your arrival", detail: "Arrive at 14:30.\nDoor: the side door.\nRoom: Saloon.\nLeave by 23:30.", kind: "load_in_window", arrivalWindow: "14:30, the side door", sortOrder: 3, line: { kind: "arrival", changed: null } },
    ],
    acknowledgements: [], supplierNotice: "Your part of the event, from the venue's approved plan. Check anything unclear with the venue before you arrive.",
    passDetails: {
      addressedTo: "Alex", eventStartsAt: "2026-12-05T17:30:00.000Z", eventEndsAt: "2026-12-05T23:30:00.000Z", rooms: ["Grand Hall", "Saloon"], venueAddress: "85 Glassford Street, Glasgow G1 1UH",
      venueTimeZone: "Europe/London", updatedAt: "2026-12-01T14:02:00.000Z", planChangedAt: null, changesForYou: null, venueContact: { name: "Kerry Mackay", phone: "0141 496 0100" },
    },
  });
}

/** Anything asked for that has no answer here is a fault of the story: it is kept and looked at in the end. */
async function start(page: Page, signedIn: boolean): Promise<string[]> {
  const unanswered: string[] = [];
  await page.clock.setFixedTime(new Date(NOW));
  if (signedIn) await page.addInitScript((venue) => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: { id: "00000000-0000-4000-8000-0000000000d1", email: "staff@e2e.test", role: "admin", platformRole: "none", venueId: venue, name: "Kerry Mackay" }, writable: false });
  }, HALL);
  await page.route(`${API}/**`, (route) => { unanswered.push(`${route.request().method()} ${route.request().url()}`); return route.fulfill({ status: 404, json: { error: "Not in this fixture", code: "NOT_FOUND" } }); });
  return unanswered;
}
const json = (route: Route, data: unknown, status = 200): Promise<void> => route.fulfill({ status, json: { data } });
const kept = (name: string): string => `${process.env["LAB_OUT"] ?? "test-results"}/${name.replaceAll(", ", "-").replaceAll(" ", "-")}`;
const settled = (page: Page): Promise<void> => page.evaluate(() => document.fonts.ready.then(() => undefined));
const sideways = (page: Page): Promise<number> => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/** The needs whose number and word do not stand on one row, or that reach past the column they stand in. */
async function parted(page: Page): Promise<readonly string[]> {
  return page.locator(".supplier-pass__needs li").evaluateAll((all) => all.filter((item) => {
    const words = document.createRange();
    words.selectNodeContents(item);
    const rows = new Set([...words.getClientRects()].map((box) => Math.round(box.top))), column = item.parentElement?.getBoundingClientRect();
    return rows.size !== 1 || column === undefined || item.getBoundingClientRect().right > column.right + 0.5;
  }).map((item) => item.textContent ?? ""));
}

for (const [size, width, height] of [["a small phone", 320, 640], ["a phone", 390, 844], ["a tablet", 768, 1024], ["a desk", 1440, 900]] as const) {
  test.describe(`the caterer's page on ${size}`, () => {
    test.use({ viewport: { width, height }, hasTouch: width < 1100 });
    for (const scene of SCENES) {
      test(scene.name.slice(2), async ({ page }) => {
        const unanswered = await start(page, false);
        await page.route(`${API}/supplier-share/${TOKEN}**`, (route) => json(route, brief(scene)));
        await page.goto(`/supplier-share/${TOKEN}`);
        const line = page.getByRole("listitem").filter({ has: page.getByRole("heading", { level: 3, name: "Dietary needs" }) });
        await expect(line).toBeVisible({ timeout: 30_000 });
        await settled(page);
        // What a screen reader hears: a list with an entry to each need, or no list at all.
        await expect.soft(line.getByRole("list")).toHaveCount(scene.needs.length === 0 ? 0 : 1);
        await expect.soft(line.getByRole("list").getByRole("listitem")).toHaveText([...scene.needs]);
        for (const words of scene.reads) await expect.soft(line).toContainText(words);
        await expect.soft(line).not.toContainText(/\b0 |\bnone\b/iu);
        expect.soft(await parted(page), `${scene.name} at ${String(width)}: a number parted from its word`).toEqual([]);
        expect.soft(await sideways(page), `${scene.name} at ${String(width)}: the page scrolls sideways`).toBeLessThanOrEqual(0);
        expect.soft(await unreadableText(page, ".supplier-pass", `${scene.name} at ${String(width)}`)).toEqual([]);
        await page.screenshot({ path: kept(`${scene.name}, ${String(width)}, as it opens.png`) });
        await line.scrollIntoViewIfNeeded();
        await line.screenshot({ path: kept(`${scene.name}, ${String(width)}, the line.png`) });
        await page.screenshot({ path: kept(`${scene.name}, ${String(width)}.png`), fullPage: true });
        expect.soft(unanswered).toEqual([]);
      });
    }
  });
}

test.describe("the caterer's page on paper", () => {
  test.use({ viewport: { width: 1440, height: 900 } });
  for (const scene of SCENES.filter(({ name }) => /^[adf] /u.test(name))) {
    test(scene.name.slice(2), async ({ page }) => {
      await start(page, false);
      await page.route(`${API}/supplier-share/${TOKEN}**`, (route) => json(route, brief(scene)));
      await page.goto(`/supplier-share/${TOKEN}`);
      await expect(page.getByRole("heading", { level: 3, name: "Dietary needs" })).toBeVisible({ timeout: 30_000 });
      await settled(page);
      await page.emulateMedia({ media: "print" });
      // A4 less margins of 12 mm, as the printer lays it out: the line stands whole on the first sheet.
      await page.setViewportSize({ width: 703, height: 1032 });
      const line = page.getByRole("listitem").filter({ has: page.getByRole("heading", { level: 3, name: "Dietary needs" }) });
      const foot = await line.evaluate((item) => item.getBoundingClientRect().bottom + window.scrollY);
      expect.soft(foot, `${scene.name}: the foot of the line, of 1032`).toBeLessThanOrEqual(1032);
      expect.soft(await parted(page)).toEqual([]);
      expect.soft(await line.evaluate((item) => getComputedStyle(item).breakInside)).toBe("avoid");
      expect.soft(await unreadableOnPaper(page, ".supplier-pass", `${scene.name} on paper`)).toEqual([]);
      await page.screenshot({ path: kept(`${scene.name}, print.png`), fullPage: true });
      await page.pdf({ path: kept(`${scene.name}, print.pdf`), format: "A4", margin: { top: "12mm", bottom: "12mm", left: "12mm", right: "12mm" } });
    });
  }
});

const ops = EventDayOpsBoardSchema.parse({
  event: { id: EVENT, venueId: HALL, createdBy: null, name: "Robertson dinner", eventType: "dinner", status: "confirmed", startsAt: "2026-12-05T17:30:00.000Z", endsAt: "2026-12-05T23:30:00.000Z", guestCount: 80, clientName: null, notes: null, createdAt: NOW, updatedAt: NOW },
  phases: [], handoffPack: null, assignments: [], issues: [], statusUpdates: [], setupProgress: { totalTasks: 0, doneTasks: 0, blockedTasks: 0, activeTasks: 0, percent: 0 }, supplierArrivals: [], escalationNotes: [],
  changesSinceLastHandoff: { handoffPackId: null, currentSnapshotHash: null, previousSnapshotHash: null, summary: "No handoff yet.", added: [], removed: [], changed: [] }, sourceStatus: "missing_handoff",
});

function office(counts: Partial<SupplierDietaryCounts>, notes: boolean, moved: boolean): SupplierPassBoard {
  const pass = (id: string, said: string, now: string) => ({
    id, title: "Riverbank Catering", supplierId: RIVERBANK, supplierName: "Riverbank Catering", contactName: "Alex", contactEmail: null, contactPhone: null, status: "issued", live: true,
    createdAt: "2026-12-01T14:02:00.000Z", issuedAt: "2026-12-01T14:02:00.000Z", expiresAt: "2026-12-12T23:00:00.000Z", expiryAssumed: false, revokedAt: null, builtFromCompiledAt: "2026-12-01T09:00:00.000Z", planChangedAt: null, madeBy: null,
    items: [{ title: "Dietary needs", arrivalWindow: null }], link: { tokenPrefix: "riverban", createdAt: "2026-12-01T14:02:00.000Z", expiresAt: "2026-12-12T23:00:00.000Z", revokedAt: null, lastViewedAt: null }, openedAt: null, acknowledgements: [],
    eventLines: { changed: [{ kind: "dietary", title: "Dietary needs", said, now }], arrivalId: null },
  });
  return SupplierPassBoardSchema.parse({
    eventId: EVENT, venueName: "Trades Hall Glasgow", venueAddress: "85 Glassford Street, Glasgow G1 1UH", venueTimeZone: "Europe/London", eventStartsAt: "2026-12-05T17:30:00.000Z", eventLastMomentAt: "2026-12-05T23:30:00.000Z",
    rooms: ["Grand Hall", "Saloon"], defaultExpiresAt: "2026-12-12T23:30:00.000Z", latestExpiresAt: "2027-01-04T23:30:00.000Z", canIssue: true, handoff: { id: HANDOFF, compiledAt: "2026-12-01T09:00:00.000Z" }, issuer: { name: "Kerry Mackay", phone: "0141 496 0100" },
    scope: [
      { instructionId: KITCHEN, supplierId: null, category: "catering", title: "Catering notes", detail: "Catering should review the hallkeeper sheet.", arrivalWindow: null },
      { instructionId: FLOWERS, supplierId: BLOOM, category: "florist", title: "Table centrepieces", detail: "Twelve low arrangements, LED candles only.", arrivalWindow: "07:00-08:00" },
    ],
    suppliers: [{ id: BLOOM, name: "Bloom & Co", category: "florist", contactName: null, email: null, phone: null }, { id: RIVERBANK, name: "Riverbank Catering", category: "catering", contactName: "Alex", email: null, phone: null }],
    passes: moved ? [pass(uuid(601), says(USUAL), says(counts, notes))] : [],
    eventLines: {
      catering: [{ instructionId: KITCHEN, inPlaceOfItsWords: true, lines: [
        { kind: "guests", title: "How many guests", detail: "About 80 guests expected. The final number is not settled yet." },
        { kind: "meals", title: "When they eat and drink", detail: "Guests arrive at 17:30.\nDrinks reception at 18:00.\nDinner at 19:00, for 80 guests." },
        { kind: "dietary", title: "Dietary needs", detail: says(counts, notes) },
      ] }],
      arrivals: [{ id: DUE, supplierName: "Riverbank Catering", category: "catering", arrivalWindow: "14:30, the side door" }],
      dietary: { aboveGuests: dietaryNeedsAboveGuests({ ...NOTHING, ...counts }, 80) },
    },
  });
}

for (const [size, width, height] of [["a phone", 390, 844], ["a desk", 1440, 900]] as const) {
  test.describe(`the office on ${size}`, () => {
    test.use({ viewport: { width, height }, hasTouch: width < 1100 });
    for (const [name, counts, notes, moved] of [
      ["k six needs", SIX, false, false], ["l one need", { kosher: 1 }, false, false], ["m none recorded", {}, false, false], ["n notes beside the numbers", USUAL, true, false],
      ["o more than the guests", { ...USUAL, vegetarian: 120, vegan: 90 }, false, false], ["p moved since", { ...USUAL, vegetarian: 7, halal: 3 }, true, true],
    ] as const) {
      test(name.slice(2), async ({ page }) => {
        const unanswered = await start(page, true);
        const board = office(counts, notes, moved);
        await page.route(`${API}/events/${EVENT}/ops-board`, (route) => json(route, ops));
        await page.route(`${API}/supplier-coordination/events/${EVENT}/passes**`, (route) => {
          expect(new URL(route.request().url()).search).toBe("?eventLines=true&dietaryNumbers=true");
          return json(route, board);
        });
        const sent: unknown[] = [];
        await page.route(`${API}/supplier-coordination/packs`, (route) => { sent.push(route.request().postDataJSON()); return route.fulfill({ status: 503, json: { error: "Not in this story", code: "UNAVAILABLE" } }); });
        await page.goto(`/ops/events/${EVENT}`);
        const passes = page.getByRole("button", { name: "Issue pass" });
        await expect(passes).toBeEnabled({ timeout: 50_000 });
        await settled(page);
        if (moved) {
          const said = page.getByText(/^Dietary needs: the pass says/u);
          await expect.soft(said).toHaveText(/“6\svegetarian\s· 2\svegan\s· 2\sno\snuts\.” Now: “7\svegetarian\s· 2\svegan\s· 2\sno\snuts\s· 3\shalal\. The venue has written notes besides the numbers\./u);
          await said.scrollIntoViewIfNeeded();
          await page.screenshot({ path: kept(`${name}, the list, ${String(width)}.png`) });
        }
        await passes.click();
        const sheet = page.getByRole("dialog");
        await sheet.getByRole("combobox", { name: /^Supplier/u }).selectOption({ label: "Riverbank Catering" });
        const part = sheet.getByRole("checkbox", { name: /Catering notes/u });
        await part.check();
        await page.waitForTimeout(1_200); // the sheet has come to rest
        const label = sheet.locator("label.issue-pass-part").filter({ hasText: "Catering notes" });
        const above = board.eventLines?.dietary?.aboveGuests ?? null;
        await expect.soft(label).toContainText("as the event and the approved plan have it now");
        if (above === null) await expect.soft(label.locator(".issue-pass-part-look")).toHaveCount(0);
        else await expect.soft(label.locator(".issue-pass-part-look")).toHaveText(above);
        await expect.soft(sheet.locator("label.issue-pass-part").filter({ hasText: "Table centrepieces" })).not.toContainText(/vegetarian|Dietary/u);
        expect.soft(await sideways(page), `${name} at ${String(width)}: the page scrolls sideways`).toBeLessThanOrEqual(0);
        expect.soft(await unreadableText(page, "[role='dialog']", `${name} at ${String(width)}`)).toEqual([]);
        await label.scrollIntoViewIfNeeded();
        await label.screenshot({ path: kept(`${name}, the part, ${String(width)}.png`) });
        await page.screenshot({ path: kept(`${name}, the sheet, ${String(width)}.png`) });
        await sheet.getByRole("button", { name: "Make the pass" }).click();
        await expect.poll(() => sent.length).toBe(1);
        expect.soft(sent[0]).toMatchObject({ supplierInstructionIds: [KITCHEN], eventLines: { dietaryNumbers: true } });
        expect.soft(JSON.stringify(sent[0])).not.toMatch(/vegetarian|kosher|nuts/u);
        expect.soft(unanswered.filter((url) => !/\/(?:notifications|venues|events)\b/u.test(url))).toEqual([]);
      });
    }
  });
}
