import { expect, test, type BrowserContext, type Page, type Route } from "@playwright/test";
import { CalendarResponseSchema, ChangeoverSchema, EventPhaseGraphSchema, HallkeeperSheetV2Schema, dressingWords, type HallkeeperSheetV2 } from "@omnitwin/types";
import { unreadableOnPaper, unreadableText } from "./support/readability.js";

// Pictures of what the tables are dressed with on the live setup sheet: the ordinary dinner, the longest words the planner
// takes, tables that nobody named, a sheet approved before its lines said it, the cloths on their own lines in the Dress
// step, a search, and the page's own print; and the Day Board's changeover between two dinners. On a phone and at a desk.
// Every name is made up and the API is a stand-in. Not part of the product. The store's list is on paper alone.
//
//   Copy beside packages/web/e2e/support as packages/web/e2e/look-dress.spec.ts; LAB_OUT names the folder for the pictures.

test.use({ launchOptions: { args: ["--lang=en-GB"] }, locale: "en-GB", timezoneId: "Europe/London", serviceWorkers: "block" });

const API = "http://localhost:3001";
const uuid = (n: number): string => `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [HALL, ROOM, EVENT, SHEET] = [uuid(2), uuid(10), uuid(301), uuid(401)];
const NOW = "2026-10-03T08:41:00.000Z";
const at = (hhmm: string): string => new Date(`2026-10-03T${hhmm}:00.000+01:00`).toISOString();
const ELAINE = { id: uuid(901), name: "Elaine Muir", email: "elaine@venue.test", role: "hallkeeper", platformRole: "none", venueId: HALL } as const;

type Row = HallkeeperSheetV2["phases"][number]["zones"][number]["rows"][number];
type Dressing = NonNullable<Row["dressing"]>;
const TABLES = Array.from({ length: 8 }, (_, n) => `Table ${String(n + 1)}`);
const DINNER: Dressing = [
  { part: "linen", words: "White linen", tables: 6, names: TABLES.slice(0, 6) }, { part: "linen", words: "Black linen", tables: 2, names: TABLES.slice(6) },
  { part: "setting", words: "Dinner place setting", tables: 8, names: TABLES }, { part: "chairs", words: "Chairs: Chiavari gold", tables: 8, names: TABLES },
  { part: "centrepiece", words: "Centrepiece: candelabra", tables: 2, names: ["Table 1", "Table 4"] },
];
/** As today's planner leaves it: no table has a name. */
const UNNAMED: Dressing = DINNER.map(({ part, words, tables }) => ({ part, words, tables }));
/** Every table with a style of forty letters and a centrepiece of eighty of its own; one word in them has no place to break. */
const LONGEST: Dressing = [
  { part: "linen", words: "White linen", tables: 8, names: TABLES },
  ...TABLES.map((name, n) => ({ part: "chairs" as const, words: `Chairs: ${`${String(n + 1)} gilded chair with a cushion of velvet`.padEnd(40, "s")}`, tables: 1, names: [name] })),
  ...TABLES.map((name, n) => ({ part: "centrepiece" as const, words: `Centrepiece: ${n === 0 ? "W".repeat(80) : `${String(n + 1)} tall white florals on a mirrored stand with six candles about its foot`.padEnd(80, "t")}`, tables: 1, names: [name] })),
];

/** The cloths, each on a line of its own: black for every table on a sheet from before. */
const CLOTHS: Readonly<Record<"before" | "white" | "mixed", readonly (readonly [string, number])[]>> = {
  before: [["Black Round Table Linen", 8], ["Black Poseur Table Linen", 4]],
  white: [["Black Poseur Table Linen", 3], ["White linen (6ft Round Table)", 8], ["White Poseur Table Linen", 1]],
  mixed: [["Black Poseur Table Linen", 3], ["Black Round Table Linen", 2], ["White linen (6ft Round Table)", 6], ["White Poseur Table Linen", 1]],
};

function sheetOf(dressing: Dressing | null, notes = "Keep the aisle to the north doors clear"): HallkeeperSheetV2 {
  const line = { afterDepth: 0, isAccessory: false, notes: "", positions: [] };
  return HallkeeperSheetV2Schema.parse({
    venue: { name: "Trades Hall Glasgow", address: "85 Glassford Street", logoUrl: null, timezone: "Europe/London" },
    space: { name: "Grand Hall", widthM: 21, lengthM: 10.5, heightM: 7 }, config: { id: SHEET, name: "Chamber dinner", layoutStyle: "dinner-rounds", guestCount: 80 },
    timing: { eventStart: at("18:30"), setupBy: at("16:00"), bufferMinutes: 150 }, instructions: null, diagramUrl: null,
    approval: { version: 3, approvedAt: "2026-10-01T15:12:00.000Z", approverName: "Fiona Grant" },
    phases: [{ phase: "furniture", zones: [{ zone: "Centre", rows: [
      { ...line, key: "tables", name: "6ft Round Table with 10 chairs", category: "table", qty: 8, notes, labels: TABLES, ...(dressing === null ? {} : { dressing }) },
      { ...line, key: "poseur", name: "Poseur Table", category: "table", qty: 4, ...(dressing === null ? {} : { dressing: [{ part: "linen", words: "White linen", tables: 1 }] }) },
      { ...line, key: "lectern", name: "Lectern", category: "decor", qty: 1 },
    ] }] }, { phase: "dress", zones: [{ zone: "Centre", rows: CLOTHS[dressing === null ? "before" : dressing === LONGEST ? "white" : "mixed"].map(([name, qty]) =>
      ({ ...line, key: `dress|Centre|${name}|0`, name, category: "decor", qty, isAccessory: true })) }] }],
    totals: { entries: [], totalRows: 7, totalItems: 25 }, webViewUrl: `http://localhost:5173/hallkeeper/${SHEET}`, generatedAt: NOW, floorPlan: null,
  });
}

async function serve(context: BrowserContext, sheet: HallkeeperSheetV2): Promise<string[]> {
  const unanswered: string[] = [];
  const json = (route: Route, data: unknown, status = 200): Promise<void> => route.fulfill({ status, json: { data } });
  const none = (route: Route): Promise<void> => route.fulfill({ status: 404, json: { error: "Not in this fixture", code: "NOT_FOUND" } });
  const on = (path: string, answer: (route: Route) => Promise<void>): Promise<unknown> => context.route(`${API}${path}`, answer);
  await on("/**", (route) => { unanswered.push(route.request().url()); return none(route); });
  await on("/notifications**", (route) => json(route, new URL(route.request().url()).pathname.endsWith("unread-count") ? { unread: 0 } : []));
  const room = { id: ROOM, venueId: HALL, name: "Grand Hall", slug: "grand-hall", widthM: "21", lengthM: "10.5", heightM: "7", floorPlanOutline: [{ x: 0, y: 0 }, { x: 21, y: 0 }, { x: 21, y: 10.5 }, { x: 0, y: 10.5 }] };
  await on(`/venues/${HALL}`, (route) => json(route, { id: HALL, name: "Trades Hall Glasgow", slug: "a-house", address: "85 Glassford Street", logoUrl: null, brandColour: null, timezone: "Europe/London", spaces: [room] }));
  await on(`/configurations/${SHEET}`, (route) => json(route, {
    id: SHEET, spaceId: ROOM, venueId: HALL, userId: null, name: "Chamber dinner", isPublicPreview: false, revision: 3, objects: [], metadata: null, reviewStatus: "approved", guestCount: 80,
  }));
  await on(`/configurations/${SHEET}/review/available-transitions`, (route) => json(route, { configurationId: SHEET, currentStatus: "approved", availableTransitions: [], internalDemoReviewEligible: false }));
  await on(`/configurations/${SHEET}/snapshot/latest`, none);
  await on(`/hallkeeper/${SHEET}/v2**`, (route) => json(route, sheet));
  await on(`/hallkeeper/${SHEET}/progress**`, (route) => json(route, { configId: SHEET, eventId: EVENT, linkedEvents: 1, checked: {}, quantities: {} }));
  await context.addInitScript((user) => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: user, writable: false });
  }, ELAINE);
  return unanswered;
}

const kept = (name: string): string => `${process.env["LAB_OUT"] ?? "test-results"}/${name.replaceAll(", ", "-").replaceAll(" ", "-")}`;
const rounds = (page: Page) => page.getByRole("checkbox", { name: /6ft Round Table with/u });

for (const [size, width, height] of [["a small phone", 320, 640], ["a phone", 390, 844], ["a desk", 1440, 900]] as const) {
  test.describe(`what the tables are dressed with, on ${size}`, () => {
    test.use({ viewport: { width, height }, hasTouch: width < 1100 });

    async function open(page: Page): Promise<void> {
      await page.clock.setFixedTime(new Date(NOW));
      await page.goto(`/hallkeeper/${SHEET}`);
      await expect(rounds(page)).toBeEnabled({ timeout: 30_000 });
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
    }
    async function look(page: Page, name: string): Promise<void> {
      const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect.soft(wide, `${name}: the page does not scroll sideways`).toBeLessThanOrEqual(0);
      expect.soft(await unreadableText(page, ".hkf-app", name)).toEqual([]);
      // No smaller than 12 px, and nothing of it past the row's edge.
      const lines = await page.locator(".hkf-dressing").evaluateAll((all) => all.map((line) => ({
        px: Number.parseFloat(getComputedStyle(line).fontSize), over: line.scrollWidth - line.clientWidth,
      })));
      for (const { px, over } of lines) { expect.soft(px, `${name}: letters`).toBeGreaterThanOrEqual(12); expect.soft(over, `${name}: past the edge`).toBeLessThanOrEqual(0); }
      await rounds(page).scrollIntoViewIfNeeded();
      await page.screenshot({ path: kept(`${name}, ${String(width)}, as it stands.png`) });
      await page.screenshot({ path: kept(`${name}, ${String(width)}.png`), fullPage: true });
    }

    for (const [name, dressing] of [["a dinner", DINNER], ["b longest", LONGEST], ["c approved before", null], ["e unnamed", UNNAMED]] as const) {
      test(name.slice(2), async ({ page, context }) => {
        const sheet = sheetOf(dressing);
        const unanswered = await serve(context, sheet);
        await open(page);
        const row = sheet.phases[0]?.zones[0]?.rows[0];
        const words = row === undefined ? "" : dressingWords([row]).join(" · ");
        await expect.soft(page.locator(".hkf-dressing")).toHaveCount(dressing === null ? 0 : 2);
        if (dressing !== null) await expect.soft(rounds(page).locator(".hkf-dressing")).toHaveText(words);
        await look(page, name);
        await page.getByRole("searchbox", { name: "Find a setup item" }).fill("candelabra");
        await expect.soft(rounds(page)).toHaveCount(dressing === DINNER || dressing === UNNAMED ? 1 : 0);
        await page.screenshot({ path: kept(`${name}, searched, ${String(width)}.png`) });
        // The Dress step: each colour of cloth on a line of its own, to tick.
        await page.getByRole("searchbox", { name: "Find a setup item" }).fill("");
        await page.getByLabel("Setup category").selectOption("dress");
        for (const cloth of sheet.phases[1]?.zones[0]?.rows ?? []) {
          await expect.soft(page.getByRole("checkbox").filter({ hasText: cloth.name })).toHaveCount(1);
        }
        expect.soft(await unreadableText(page, ".hkf-app", `${name}, the Dress step`)).toEqual([]);
        expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
        await page.screenshot({ path: kept(`${name}, dress step, ${String(width)}.png`), fullPage: true });
        expect.soft(unanswered).toEqual([]);
      });
    }

    if (width === 1440) {
      test("the page's own print", async ({ page, context }) => {
        for (const [name, dressing] of [["d printed", DINNER], ["d printed longest", LONGEST], ["d printed before", null]] as const) {
          await context.unrouteAll({ behavior: "ignoreErrors" });
          await serve(context, sheetOf(dressing));
          await page.emulateMedia({ media: "screen" });
          await page.setViewportSize({ width, height });
          await open(page);
          await page.emulateMedia({ media: "print" });
          // A4 less its margins of 12 mm, as the printer lays it out.
          await page.setViewportSize({ width: 703, height: 1032 });
          await expect(page.locator(".hk-print-only .hk-row").first()).toBeVisible();
          await expect.soft(page.locator(".hk-print-only .hk-row-dressing")).toHaveCount(dressing === null ? 0 : 2);
          expect.soft(await unreadableOnPaper(page, ".hk-print-only", name)).toEqual([]);
          await page.screenshot({ path: kept(`${name}.png`), fullPage: true });
          await page.pdf({ path: kept(`${name}.pdf`), format: "A4", printBackground: true, preferCSSPageSize: true });
        }
      });
    }
  });
}
// --- The Day Board: what a dinner leaves on the tables, and what the next one lays ---------------------------------

const [BEFORE_EVENT, BEFORE_LAYOUT] = [uuid(300), uuid(400)];
const clothed = (name: string, before: number, after: number) => ({ name, category: "decor", phase: "dress", isAccessory: true, before, after, zones: [] });
const [SETTING, CANDELABRA, FLORALS] = ["Tables with a dinner place setting", "Tables with the centrepiece candelabra", "Tables with the centrepiece low white florals"];
const style = (name: string, before: number, after: number) => ({ ...clothed(`Tables with the chair style ${name}`, before, after), category: "chair" });
const CARDS: readonly { readonly name: string; readonly stays?: string; readonly items: readonly object[]; readonly says: readonly string[] }[] = [
  { name: "f white to white", items: [clothed("White linen (6ft Round Table)", 8, 8), clothed(SETTING, 8, 8), clothed(CANDELABRA, 8, 0), clothed(FLORALS, 0, 8)],
    says: ["White linen (6ft Round Table): clear 8, lay 8", `${SETTING}: clear 8, lay 8`, `${CANDELABRA}: clear 8`, `${FLORALS}: lay 8`] },
  { name: "g black to white", items: [clothed("Black Round Table Linen", 8, 0), clothed("White linen (6ft Round Table)", 0, 8), clothed(SETTING, 0, 8), clothed(FLORALS, 0, 8)],
    says: ["Black Round Table Linen: clear 8", "White linen (6ft Round Table): lay 8", `${SETTING}: lay 8`, `${FLORALS}: lay 8`] },
  { name: "h chair styles", stays: "The furniture stays where it is.", items: [clothed("White linen (6ft Round Table)", 8, 8), style("Chiavari gold", 8, 0), style("Chiavari silver with the ivory pads", 4, 4), style("Cross-back oak", 0, 4)],
    says: ["White linen (6ft Round Table): clear 8, lay 8", "Tables with the chair style Chiavari gold: 8 before, not on the next sheet",
      "Tables with the chair style Chiavari silver with the ivory pads: 4 before, 4 next", "Tables with the chair style Cross-back oak: not on the sheet before, 4 next"] },
];

async function serveBoard(context: BrowserContext, items: readonly object[]): Promise<void> {
  const json = (route: Route, data: unknown): Promise<void> => route.fulfill({ json: { data } });
  const on = (path: string, answer: (route: Route) => Promise<void>): Promise<unknown> => context.route(`${API}${path}`, answer);
  const booked = (id: number, title: string, from: string, to: string, eventId: string) => ({
    entryType: "booking", id: uuid(id), spaceId: ROOM, kind: "ink", status: "active", state: "ink", title, eventType: "dinner", startsAt: at(from), endsAt: at(to), rank: null,
    jointFlag: false, decisionAt: null, ownerUserId: null, nextAction: null, nextActionDueAt: null, eventId, seriesId: null, guestCount: 80,
  });
  const day = CalendarResponseSchema.parse({
    venueId: HALL, range: { from: at("00:00"), to: "2026-10-03T23:00:00.000Z" }, rooms: [{ id: ROOM, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 }],
    entries: [booked(501, "Hammermen lunch", "11:00", "14:00", BEFORE_EVENT), booked(502, "Chamber dinner", "18:30", "23:00", EVENT)],
    conflicts: { conflicts: [], checks: { inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" }, turnaround: { status: "checked", uncoveredPairCount: 0, detail: "All gaps covered." } } },
  });
  await on("/**", (route) => route.fulfill({ status: 404, json: { error: "Not in this fixture", code: "NOT_FOUND" } }));
  await on("/calendar?**", (route) => json(route, day));
  await on("/notifications**", (route) => json(route, new URL(route.request().url()).pathname.endsWith("unread-count") ? { unread: 0 } : []));
  await on(`/venues/${HALL}/requests?**`, (route) => json(route, []));
  await on(`/venues/${HALL}`, (route) => json(route, { id: HALL, name: "Trades Hall Glasgow", slug: "a-house", address: "85 Glassford Street", logoUrl: null, brandColour: null, timezone: "Europe/London",
    spaces: [{ id: ROOM, venueId: HALL, name: "Grand Hall", slug: "grand-hall", widthM: "21", lengthM: "10.5", heightM: "7", floorPlanOutline: [] }] }));
  for (const [event, layout, title] of [[BEFORE_EVENT, BEFORE_LAYOUT, "Hammermen lunch"], [EVENT, SHEET, "Chamber dinner"]] as const) {
    await on(`/events/${event}/phase-graph?**`, (route) => json(route, EventPhaseGraphSchema.parse({
      event: { id: event, venueId: HALL, createdBy: null, name: title, eventType: "dinner", status: "ready_for_ops", startsAt: at("18:30"), endsAt: at("23:00"), guestCount: 80, clientName: null, notes: null, createdAt: at("09:00"), updatedAt: at("09:00") },
      phases: [], scenarios: [], layoutVariants: [], phaseLayoutSnapshots: [],
      configurationLinks: [{ id: uuid(800), eventId: event, configurationId: layout, layoutVariantId: null, linkType: "source_configuration", createdAt: at("09:00") }],
    })));
  }
  await on("/configurations/summaries?**", (route) => json(route, [BEFORE_LAYOUT, SHEET].map((id) => ({ id, name: "Dinner for 80", spaceId: ROOM, venueId: HALL }))
    .filter(({ id }) => decodeURIComponent(route.request().url()).includes(id))));
  await on("/hallkeeper/changeover?**", (route) => json(route, ChangeoverSchema.parse({
    from: { configId: BEFORE_LAYOUT, name: "Hammermen lunch", guests: 80, hasPlan: true }, to: { configId: SHEET, name: "Chamber dinner", guests: 80, hasPlan: true },
    items: [{ name: "6ft Round Table", category: "table", phase: "furniture", isAccessory: false, before: 8, after: 8, zones: [] }, ...items], zonesCompared: true,
    plan: { staysPut: 88, moved: [], fromStore: [], toStore: [], movedIds: [], fromStoreIds: [], toStoreFootprints: [] }, tooManyPieces: false,
  })));
  await context.addInitScript((user) => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: user, writable: false });
  }, ELAINE);
}

for (const [width, height] of [[390, 844], [1440, 900]] as const) {
  test.describe(`the changeover's dressing at ${String(width)} pixels`, () => {
    test.use({ viewport: { width, height }, hasTouch: width < 1100 });
    for (const { name, items, says, stays = "The furniture stays as it is." } of CARDS) {
      test(name.slice(2), async ({ page, context }) => {
        await serveBoard(context, items);
        // Between the two dinners, in the hour that the room is turned round.
        await page.clock.setFixedTime(new Date(at("15:00")));
        await page.goto("/hallkeeper/today");
        await page.getByRole("button", { name: /^Chamber dinner,/u }).first().click();
        const card = page.getByRole("region", { name: "Changeover from Hammermen lunch" });
        await expect(card.getByRole("heading", { name: "Linen and dressing" })).toBeVisible({ timeout: 30_000 });
        await expect.soft(card.getByText(stays)).toBeVisible();
        await expect.soft(card.getByRole("listitem")).toHaveText([...says]);
        expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
        expect.soft(await unreadableText(page, ".dayboard", name)).toEqual([]);
        await card.scrollIntoViewIfNeeded();
        await page.screenshot({ path: kept(`${name}, ${String(width)}, as it stands.png`) });
        await card.screenshot({ path: kept(`${name}, ${String(width)}.png`) });
      });
    }
  });
}
