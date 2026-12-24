import { expect, test, type Page, type Route } from "@playwright/test";
import { CalendarResponseSchema, EventAwaitingAcknowledgementSchema } from "@omnitwin/types";
import { unreadableText } from "./support/readability.js";

// Pictures of the doors opened by T-1037, route-mocked, at phone and desktop size. Every name is made up.
const API = "http://localhost:3001", OUT = process.env.LAB_OUT ?? "test-results";
const VENUE = "20000000-0000-4000-8000-000000000002", ROOM = "30000000-0000-4000-8000-000000000001";
const BOOKING = "50000000-0000-4000-8000-000000000002", EVENT = "60000000-0000-4000-8000-000000000001";
const NOW = new Date("2026-10-03T12:00:00.000Z");
const at = (hhmm: string, day = "2026-10-03"): string => new Date(`${day}T${hhmm}:00.000+01:00`).toISOString();
const json = (route: Route, data: unknown, status = 200): Promise<void> => route.fulfill({ status, json: { data } });

const NOTHING = { users: [], guestLeads: [], configurations: [], contacts: [], accounts: [], deals: [], proposals: [], people: [], peopleComplete: true };
const FOUND = {
  ...NOTHING,
  configurations: [
    { id: "70000000-0000-4000-8000-000000000001", name: "Henderson top table", spaceName: "Grand Hall", userName: "Ailsa Henderson", createdAt: "2026-06-01T09:00:00.000Z", opens: false },
    { id: "70000000-0000-4000-8000-000000000002", name: "Henderson, a first sketch", spaceName: "Grand Hall", userName: null, createdAt: "2026-06-02T09:00:00.000Z", opens: true },
  ],
};
const DAY = CalendarResponseSchema.parse({
  venueId: VENUE, range: { from: at("00:00"), to: at("00:00", "2026-10-04") },
  rooms: [{ id: ROOM, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 }],
  entries: [{
    entryType: "booking", id: BOOKING, spaceId: ROOM, kind: "ink", status: "active", state: "ink", title: "Chamber dinner",
    eventType: "dinner", startsAt: at("18:00"), endsAt: at("23:00"), rank: null, jointFlag: false, decisionAt: null,
    ownerUserId: null, nextAction: null, nextActionDueAt: null, eventId: EVENT, seriesId: null, guestCount: 120,
  }],
  conflicts: { conflicts: [], checks: { inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" }, turnaround: { status: "checked", uncoveredPairCount: 0, detail: "All gaps covered." } } },
});
const MOVED = EventAwaitingAcknowledgementSchema.parse({
  eventId: EVENT, truncated: false, lastAcknowledgement: null,
  changes: [{
    id: "90000000-0000-4000-8000-000000000001", eventId: EVENT, venueId: VENUE, configurationId: null, proposalId: null, handoffPackId: null,
    actorUserId: null, actorRole: "staff", actorLabel: "Diary desk", sourceKind: "event", sourceId: BOOKING,
    title: "Times moved", summary: "Grand Hall: 1 h later.",
    beforeSummary: "Grand Hall, Sat 3 Oct, 17:00 to 22:00", afterSummary: "Grand Hall, Sat 3 Oct, 18:00 to 23:00",
    affectedSurfaces: ["timings"], audienceRoles: ["staff", "hallkeeper"], riskLevel: "attention",
    requiresHallkeeperAcknowledgement: true, createdAt: at("10:00"),
    movedTo: { spaceId: ROOM, startsAt: at("18:00"), endsAt: at("23:00") }, eventWide: false,
  }],
});

async function open(page: Page, role: "sales" | "manager" | "client", width: number, path: string): Promise<void> {
  await page.setViewportSize({ width, height: width < 500 ? 844 : 1000 });
  await page.clock.setFixedTime(NOW);
  await page.addInitScript(({ seededRole, venueId }) => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", {
      value: { id: "e0000000-0000-4000-8000-000000000001", email: "someone@e2e.test", role: seededRole, platformRole: "none", venueId: seededRole === "client" ? null : venueId, name: "Catherine Tait" }, writable: false,
    });
  }, { seededRole: role, venueId: VENUE });
  await page.route(`${API}/**`, (route) => {
    const where = new URL(route.request().url()).pathname;
    if (where === "/clients/search") return json(route, FOUND);
    if (where === "/calendar") return json(route, DAY);
    if (where === "/events/awaiting-acknowledgement") return json(route, [MOVED]);
    if (where === "/client-home") return json(route, { events: [], plans: [], planTotal: 0 });
    if (where === `/venues/${VENUE}`) return json(route, { id: VENUE, name: "Trades Hall Glasgow", slug: "trades-hall-glasgow", address: "85 Glassford Street", logoUrl: null, brandColour: null, timezone: "Europe/London",
      spaces: [{ id: ROOM, venueId: VENUE, name: "Grand Hall", slug: "grand-hall", widthM: "20", lengthM: "10", heightM: "7", floorPlanOutline: [] }] });
    if (where === "/notifications/unread-count") return json(route, { unread: 0 });
    if (where === "/clients/upcoming" || where === "/clients/recent" || where.startsWith("/notifications") || where.endsWith("/requests") || where.endsWith("/threads")) return json(route, []);
    return route.fulfill({ status: 404, json: { error: `Not emulated: ${where}` } });
  });
  await page.goto(path);
}
/** Several desks lie on a sheet drawn as a ::before, which the reading of what is behind a text
 *  passes over: for as long as it reads, the element has its sheet's colour. */
async function sheets(page: Page, laid: boolean): Promise<void> {
  await page.evaluate((lay) => {
    for (const element of document.querySelectorAll<HTMLElement>("body *")) {
      if (!lay) { if (element.dataset["sheet"] !== undefined) { element.style.backgroundColor = ""; delete element.dataset["sheet"]; } continue; }
      if (element.style.backgroundColor !== "") continue;
      for (const part of ["::before", "::after"]) {
        const drawn = getComputedStyle(element, part), box = element.getBoundingClientRect();
        if (drawn.content === "none" || drawn.position !== "absolute" || /rgba\(0, 0, 0, 0\)|transparent/u.test(drawn.backgroundColor)) continue;
        if (Number.parseFloat(drawn.width) < box.width * 0.9 || Number.parseFloat(drawn.height) < box.height * 0.9 || box.width === 0) continue;
        element.style.backgroundColor = drawn.backgroundColor;
        element.dataset["sheet"] = "";
      }
    }
  }, laid);
}
/** Text too small or too faint for the sheet it stands on. */
async function faint(page: Page, root: string, name: string): Promise<string[]> {
  await sheets(page, true);
  const found = await unreadableText(page, root, name);
  await sheets(page, false);
  return found;
}
async function picture(page: Page, name: string, width: number, fullPage = true): Promise<void> {
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), "nothing runs off the side").toBeLessThanOrEqual(0);
  await page.screenshot({ path: `${OUT}/${name}-${String(width)}.png`, fullPage });
}
const WORDS = "Sign out did not finish, so you may still be signed in here. Please try again.";

for (const width of [390, 1440]) {
  test.describe(`at ${String(width)}`, () => {
    test("a the Clients desk, read by sales: one layout opens, one says who can open it", async ({ page }) => {
      await open(page, "sales", width, "/dashboard?view=search");
      await page.getByRole("searchbox", { name: "Search clients" }).fill("henderson");
      const still = page.getByRole("group", { name: /^Henderson top table/u });
      await expect(still).toContainText("a manager or hallkeeper can open it");
      await expect(still.getByRole("link")).toHaveCount(0);
      await expect(page.getByRole("link", { name: /^Henderson, a first sketch/u })).toBeVisible();
      expect(await faint(page, ".cl-row--still", "the layout that does not open")).toEqual([]);
      await picture(page, "a", width);
    });
    test("b Find, read by sales", async ({ page }) => {
      await open(page, "sales", width, "/dashboard?view=enquiries");
      // The page listens for the key once its header stands.
      await expect(page.getByRole("banner")).toBeVisible();
      await expect(async () => {
        await page.keyboard.press("Control+k");
        await expect(page.getByRole("dialog")).toBeVisible({ timeout: 1000 });
      }).toPass();
      const find = page.getByRole("dialog");
      await find.getByRole("combobox").fill("henderson");
      await expect(find.getByRole("option", { name: /Henderson top table/u })).toContainText("a manager or hallkeeper can open it");
      await picture(page, "b", width, false);
    });
    test("c the staff pages after a sign-out that did not finish", async ({ page }) => {
      await open(page, "manager", width, "/dashboard?view=search");
      await expect(page.getByRole("searchbox", { name: "Search clients" })).toBeVisible();
      // The provider stands outside this build, so the notice is put up as the header's button puts it up.
      await page.evaluate(async (words) => {
        const { useToastStore } = await import("/src/stores/toast-store.ts") as { readonly useToastStore: { getState(): { addToast(text: string, kind: "error", options: { readonly stay: boolean; readonly person: string }): void } } };
        useToastStore.getState().addToast(words, "error", { stay: true, person: "e0000000-0000-4000-8000-000000000001" });
      }, WORDS);
      await expect(page.getByText(WORDS)).toBeVisible();
      await picture(page, "c", width, false);
    });
    test("d the Day Board, read by a manager: a change to settle", async ({ page }) => {
      await open(page, "manager", width, "/hallkeeper/today");
      await page.getByRole("button", { name: /^Chamber dinner,.*changed/u }).click();
      const changes = page.getByRole("region", { name: "What changed" });
      await expect(changes.getByRole("button", { name: "Got it" })).toBeVisible();
      await picture(page, "d", width);
    });
    test("e a client's own home after a sign-out that did not finish", async ({ page }) => {
      await open(page, "client", width, "/events");
      const way = page.getByRole("button", { name: "Sign out" });
      await expect(way).toBeVisible();
      // As in c: the words stand where the page puts them, after the button.
      await way.evaluate((button, words) => {
        const line = document.createElement("p");
        line.className = "client-home__bar-alert"; line.setAttribute("role", "alert"); line.textContent = words;
        button.after(line);
      }, WORDS);
      await picture(page, "e", width);
      expect(await faint(page, ".client-home__bar", "the bar")).toEqual([]);
    });
  });
}
