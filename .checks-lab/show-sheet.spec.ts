import { expect, test, type BrowserContext, type Page, type Route } from "@playwright/test";
import { CalendarResponseSchema, HallkeeperSheetV2Schema } from "@omnitwin/types";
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

// Pictures of the setup sheet and the Day Board for T-1042, on a phone and at a desk, and of the sheet's paper. The
// API is a stand-in that keeps a check for the event going ahead, with its number, and the last clearing of a row.
// Every name is made up. Not part of the product.

const API = "http://localhost:3001";
const uuid = (n: number): string => `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [HALL, ROOM, BOOKING, DINNER, LUNCH, SHEET] = [uuid(2), uuid(10), uuid(20), uuid(301), uuid(302), uuid(401)];
const TABLE = "furniture|Centre|6ft Round Table|0";
const LECTERN = "furniture|Centre|Lectern|0";
const at = (hhmm: string, day = "2026-10-03"): string => new Date(`${day}T${hhmm}:00.000+01:00`).toISOString();
const ITEM = { afterDepth: 0, isAccessory: false, notes: "" };
/** The sheet as it is read at a moment, which is the one it is stamped with. */
const sheetOf = (tables: number, readAt: string): unknown => HallkeeperSheetV2Schema.parse({
  venue: { name: "Trades Hall Glasgow", address: "85 Glassford Street", logoUrl: null, timezone: "Europe/London" },
  space: { name: "Grand Hall", widthM: 21, lengthM: 10, heightM: 7 },
  config: { id: SHEET, name: "Chamber dinner", layoutStyle: "dinner-banquet", guestCount: 120 },
  timing: { eventStart: at("17:30"), setupBy: at("13:00"), bufferMinutes: 270 }, eventNumbers: { setFor: 120, expected: 118 }, diagramUrl: null, floorPlan: planOf(3, 0, true),
  instructions: { specialInstructions: "Lectern on the left of the top table. Leave the centre aisle clear for the piper.", dayOfContact: { name: "Priya Nair", role: "Organiser", phone: "0141 496 0132", email: "" }, phaseDeadlines: [], accessNotes: "Caterer unloads at the Garth Street door from 14:00." },
  approval: { version: 3, approvedAt: at("16:20", "2026-10-01"), approverName: "Morag Bell" },
  phases: [{ phase: "furniture", zones: [{ zone: "Centre", rows: [
    { key: TABLE, name: "6ft Round Table", category: "table", qty: tables, ...ITEM }, { key: "furniture|Centre|Banquet Chair|0", name: "Banquet Chair", category: "chair", qty: 120, ...ITEM },
    { key: LECTERN, name: "Lectern", category: "other", qty: 1, ...ITEM },
  ] }, { zone: "North wall", rows: [
    { key: "furniture|North wall|6ft Trestle Table|0", name: "6ft Trestle Table", category: "table", qty: 3, ...ITEM },
  ] }] }],
  totals: { entries: [], totalRows: 4, totalItems: 136 },
  webViewUrl: `http://localhost:5173/hallkeeper/${SHEET}`, generatedAt: readAt,
});
const DAY = CalendarResponseSchema.parse({
  venueId: HALL, range: { from: at("00:00"), to: at("00:00", "2026-10-04") },
  rooms: [{ id: ROOM, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 }],
  entries: [{
    entryType: "booking", id: BOOKING, spaceId: ROOM, kind: "ink", status: "active", state: "ink", title: "Chamber dinner",
    eventType: "dinner", startsAt: at("14:30"), endsAt: at("23:00"), rank: null, jointFlag: false, decisionAt: null,
    ownerUserId: null, nextAction: null, nextActionDueAt: null, eventId: null, seriesId: null, guestCount: 120,
  }],
  conflicts: { conflicts: [], checks: {
    inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" },
    turnaround: { status: "checked", uncoveredPairCount: 0, detail: "All gaps covered." },
  } },
});

interface Hall {
  cut: boolean; now: string; tables: number; place: string | null;
  /** While true, a reading of the shared checks has no answer. */
  silent: boolean; requestsDown: boolean;
  readonly checks: Map<string, { at: string; quantity?: number }>;
  cleared: { by: string; at: string } | null;
}

async function serve(context: BrowserContext, time = "14:02"): Promise<Hall> {
  const hall: Hall = { cut: false, now: at(time), tables: 12, place: null, silent: false, requestsDown: false, checks: new Map(), cleared: null };
  const json = (route: Route, data: unknown, status = 200): Promise<void> => route.fulfill({ status, json: { data } });
  const on = (path: string, answer: (route: Route) => Promise<void>): Promise<unknown> => context.route(`${API}${path}`, answer);
  await on("/**", (route) => route.fulfill({ status: 404, json: { error: "Not in this fixture", code: "NOT_FOUND" } }));
  await on("/notifications**", (route) => json(route, new URL(route.request().url()).pathname.endsWith("unread-count") ? { unread: 0 } : []));
  await on(`/venues/${HALL}`, (route) => json(route, {
    id: HALL, name: "Trades Hall Glasgow", slug: "a-house", address: "85 Glassford Street", logoUrl: null, brandColour: null, timezone: "Europe/London",
    spaces: [{ id: ROOM, venueId: HALL, name: "Grand Hall", slug: "grand-hall", widthM: "21", lengthM: "10", heightM: "7", floorPlanOutline: [{ x: 0, y: 0 }, { x: 21, y: 0 }, { x: 21, y: 10 }, { x: 0, y: 10 }] }],
  }));
  await on(`/configurations/${SHEET}`, (route) => json(route, {
    id: SHEET, spaceId: ROOM, venueId: HALL, userId: null, name: "Chamber dinner", isPublicPreview: false, revision: 3, objects: [], metadata: null, reviewStatus: "approved", guestCount: 120,
  }));
  await on(`/configurations/${SHEET}/review/available-transitions`, (route) => json(route, { configurationId: SHEET, currentStatus: "approved", availableTransitions: [], internalDemoReviewEligible: false }));
  await on(`/configurations/${SHEET}/snapshot/latest`, (route) => route.fulfill({ status: 404, json: { error: "No snapshot", code: "NOT_FOUND" } }));
  await on(`/venues/${HALL}/requests?**`, (route) => (hall.requestsDown ? route.fulfill({ status: 503, json: { error: "Not now", code: "UNAVAILABLE" } }) : json(route, [])));
  await on(`/venues/${HALL}/threads?**`, (route) => json(route, []));
  await on(`/venues/${HALL}/observations**`, (route) => json(route, []));
  await on("/calendar?**", (route) => json(route, DAY));
  await on(`/hallkeeper/${SHEET}/v2**`, (route) => json(route, sheetOf(hall.tables, hall.now)));
  await on(`/hallkeeper/${SHEET}/progress**`, async (route) => {
    const scope = { configId: SHEET, eventId: hall.place, linkedEvents: hall.place === null ? 0 : 1 };
    if (route.request().method() === "GET") {
      if (hall.silent) return;
      await json(route, {
        ...scope, checked: Object.fromEntries([...hall.checks].map(([key, check]) => [key, check.at])),
        quantities: Object.fromEntries([...hall.checks].flatMap(([key, check]) => (check.quantity === undefined ? [] : [[key, check.quantity]]))),
      });
      return;
    }
    const body = route.request().postDataJSON() as { rowKey: string; checked: boolean; quantity?: number; pressedAt?: string; forEvent?: string };
    if (body.forEvent !== undefined && body.forEvent !== hall.place) {
      await route.fulfill({ status: 409, json: { error: "Another event's.", code: "TICK_EVENT_NOT_SERVED" } });
      return;
    }
    if (body.checked && body.pressedAt !== undefined && hall.cleared !== null && hall.cleared.at > body.pressedAt) {
      await route.fulfill({ status: 409, json: { error: "Cleared since.", code: "TICK_CLEARED_SINCE", details: { clearedBy: hall.cleared.by, clearedAt: hall.cleared.at } } });
      return;
    }
    // One that waited is kept at its press.
    const given = body.pressedAt !== undefined && body.pressedAt < hall.now ? body.pressedAt : hall.now;
    if (body.checked) hall.checks.set(body.rowKey, { at: given, ...(body.quantity === undefined ? {} : { quantity: body.quantity }) });
    else hall.checks.delete(body.rowKey);
    await json(route, { ...scope, rowKey: body.rowKey, checked: body.checked });
  });
  await on("/**", (route) => (hall.cut ? route.abort("internetdisconnected") : route.fallback()));
  await context.addInitScript(() => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: {
      id: "20000000-0000-4000-8000-000000000901", name: "Elaine", email: "elaine@hall.test", role: "hallkeeper", platformRole: "none", venueId: "20000000-0000-4000-8000-000000000002",
    }, writable: false });
  });
  return hall;
}

const clock = async (page: Page, hall: Hall, hhmm: string): Promise<void> => {
  hall.now = at(hhmm);
  await page.clock.setFixedTime(new Date(hall.now));
};
const back = async (page: Page, hall: Hall): Promise<void> => {
  hall.cut = false;
  await page.context().setOffline(true);
  await page.context().setOffline(false);
};

/** Where a picture is kept: the folder that LAB_OUT names, which the lab hands back. */
const kept = (name: string): string => `${process.env["LAB_OUT"] ?? "test-results"}/${name.replaceAll(", ", "-").replaceAll(" ", "-")}`;

for (const [size, width, height] of [["a phone", 390, 844], ["a desk", 1440, 900]] as const) {
  test.describe(`the setup sheet's ticks, on ${size}`, () => {
    test.use({ viewport: { width, height } });

    const picture = async (page: Page, name: string, path: string): Promise<void> => {
      const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(wide, `${name}: the page does not scroll sideways`).toBeLessThanOrEqual(0);
      await page.screenshot({ path, fullPage: true });
    };
    const paper = async (page: Page, path: string): Promise<void> => {
      await page.emulateMedia({ media: "print" });
      await page.screenshot({ path, fullPage: true });
      await page.emulateMedia({ media: "screen" });
    };

    test("the checks are still being read, then given up, then read when asked", async ({ page, context }) => {
      const hall = await serve(context);
      hall.silent = true;
      await clock(page, hall, "14:02");
      await page.goto(`/hallkeeper/${SHEET}`);
      await expect(page.getByText("Reading the shared checks…").first()).toBeVisible({ timeout: 30_000 });
      // "Remaining", the list's own filter, is the one box there is.
      await expect(page.getByRole("checkbox")).toHaveCount(1);
      expect(await unreadableText(page, ".hkf-app", "while the checks are read")).toEqual([]);
      await picture(page, "being read", kept(`1 being read, ${size}.png`));
      await paper(page, kept(`1 being read, paper, ${size}.png`));
      const again = page.getByRole("button", { name: "Reload checks" });
      await expect(again).toBeVisible({ timeout: 20_000 });
      await picture(page, "given up", kept(`2 given up, ${size}.png`));
      hall.silent = false;
      await again.click();
      await expect(page.getByRole("checkbox", { name: /^6ft Round Table/u })).toBeEnabled();
    });

    test("a changed number, a check cleared since and one not shared yet", async ({ page, context }) => {
      const hall = await serve(context);
      hall.checks.set(TABLE, { at: at("13:10"), quantity: 10 });
      hall.checks.set(LECTERN, { at: at("13:12"), quantity: 1 });
hall.checks.set("furniture|North wall|6ft Trestle Table|0", { at: at("13:20"), quantity: 3 });
      await clock(page, hall, "14:02");
      await page.goto(`/hallkeeper/${SHEET}`);
      const table = page.getByRole("checkbox", { name: /^6ft Round Table/u });
      await expect(table).toHaveAttribute("aria-checked", "false", { timeout: 30_000 });
      await expect(page.getByText("10 were set. Now 12.").first()).toBeVisible();
      expect(await unreadableText(page, ".hkf-app", "a changed number")).toEqual([]);
      await picture(page, "a changed number", kept(`3 a changed number, ${size}.png`));
await show(page, "sheet-changed", width, null, 1000);
      await paper(page, kept(`3 a changed number, paper, ${size}.png`));

      hall.cut = true;
      await table.click();
      await expect(page.getByText("Checked here, not yet shared.").first()).toBeAttached();
      await paper(page, kept(`4 not shared yet, paper, ${size}.png`));
      hall.checks.delete(TABLE);
      hall.cleared = { by: "Graham", at: at("14:20") };
      await clock(page, hall, "14:30");
      await back(page, hall);
      const line = page.getByRole("group", { name: /^Your check on “6ft Round Table” waits? on this device$/u });
      await expect(line).toContainText("Graham cleared “6ft Round Table”");
      await expect(table).toHaveAttribute("aria-checked", "false");
      expect(await unreadableText(page, ".hkf-app", "cleared since")).toEqual([]);
      await picture(page, "cleared since", kept(`5 cleared since, ${size}.png`));
await show(page, "sheet-cleared", width, null, 1000);
      await line.getByRole("button", { name: "Check it again" }).click();
      await expect(table).toHaveAttribute("aria-checked", "true");
    });

    test("a sheet opened before the plan changed, and a colleague's check at the new number", async ({ page, context }) => {
      const hall = await serve(context);
      hall.tables = 2;
      await clock(page, hall, "14:02");
      await page.goto(`/hallkeeper/${SHEET}`);
      const table = page.getByRole("checkbox", { name: /^6ft Round Table/u });
      await expect(table).toBeEnabled({ timeout: 30_000 });
      hall.tables = 12;
      hall.checks.set(TABLE, { at: at("14:32"), quantity: 12 });
      await clock(page, hall, "14:40");
      await back(page, hall);
      await expect(page.getByText("Checked when it said 12, at 14:32, after this sheet was opened.").first()).toBeVisible();
      await expect(table).toHaveAttribute("aria-checked", "false");
      await table.click();
      await expect(page.getByRole("alert").filter({ hasText: "was not changed" })).toBeVisible();
      expect(hall.checks.get(TABLE)).toEqual({ at: at("14:32"), quantity: 12 });
      expect(await unreadableText(page, ".hkf-app", "opened before the plan changed")).toEqual([]);
      await picture(page, "opened before the plan changed", kept(`8 opened before the plan changed, ${size}.png`));
      await paper(page, kept(`8 opened before the plan changed, paper, ${size}.png`));
      await page.reload();
      await expect(table).toHaveAttribute("aria-checked", "true", { timeout: 30_000 });
    });

    test("a check for an event that the layout no longer serves", async ({ page, context }) => {
      const hall = await serve(context);
      hall.place = DINNER;
      await clock(page, hall, "14:02");
      await page.goto(`/hallkeeper/${SHEET}?eventId=${DINNER}`);
      const table = page.getByRole("checkbox", { name: /^6ft Round Table/u });
      await expect(table).toBeEnabled({ timeout: 30_000 });
      hall.cut = true;
      await table.click();
      hall.place = LUNCH;
      await clock(page, hall, "14:20");
      await back(page, hall);
      await expect(page.getByText(/for an event that this sheet’s checks no longer count on/u).first()).toBeVisible();
      expect(hall.checks.size).toBe(0);
      expect(await unreadableText(page, ".hkf-app", "another event")).toEqual([]);
      await picture(page, "another event", kept(`6 another event, ${size}.png`));
    });

    test("the Day Board's requests are asked for again", async ({ page, context }) => {
      const hall = await serve(context);
      hall.requestsDown = true;
      await clock(page, hall, "14:02");
      await page.goto("/hallkeeper/today");
      const again = page.getByRole("button", { name: "Try again to read the requests" });
      await expect(again).toBeVisible({ timeout: 40_000 });
      const box = await again.boundingBox();
      expect(box?.height ?? 0, "a finger's height").toBeGreaterThanOrEqual(44);
      await again.scrollIntoViewIfNeeded();
      await picture(page, "requests not read", kept(`7 requests not read, ${size}.png`));
      hall.requestsDown = false;
      await again.click();
      await expect(again).toHaveCount(0);
    });
  });
}
