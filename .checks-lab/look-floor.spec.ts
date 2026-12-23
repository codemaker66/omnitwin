import { expect, test, type Page, type Route } from "@playwright/test";
import { CalendarResponseSchema, VenueRequestSchema, type VenueRequest } from "@omnitwin/types";
import { unreadableText } from "./support/readability.js";

// Pictures of the floor's requests (T-1034), route-mocked, at phone and desktop size. Every name is made up.
const API = "http://localhost:3001", OUT = process.env.LAB_OUT ?? "test-results";
const VENUE = "20000000-0000-4000-8000-000000000002", BOOKING = "50000000-0000-4000-8000-000000000002";
const HALL = { id: "30000000-0000-4000-8000-000000000001", name: "Grand Hall", slug: "grand-hall" };
const [ELAINE, MORAG, FIONA, GRAHAM] = ["1", "2", "3", "4"].map((n) => `e0000000-0000-4000-8000-00000000000${n}`) as [string, string, string, string];
const NAMES: Record<string, string> = { [ELAINE]: "Elaine", [FIONA]: "Fiona", [GRAHAM]: "Graham" };
const NOW = new Date("2026-10-03T12:00:00.000Z");
const at = (hhmm: string, day = "2026-10-03"): string => new Date(`${day}T${hhmm}:00.000+01:00`).toISOString();
const DAY = CalendarResponseSchema.parse({
  venueId: VENUE, range: { from: at("00:00"), to: at("00:00", "2026-10-04") },
  rooms: [{ id: HALL.id, name: HALL.name, slug: HALL.slug, sortOrder: 0 }],
  entries: [{
    entryType: "booking", id: BOOKING, spaceId: HALL.id, kind: "ink", status: "active", state: "ink", title: "Chamber dinner",
    eventType: "dinner", startsAt: at("13:05"), endsAt: at("16:00"), rank: null, jointFlag: false, decisionAt: null,
    ownerUserId: null, nextAction: null, nextActionDueAt: null, eventId: null, seriesId: null, guestCount: 120,
  }],
  conflicts: { conflicts: [], checks: { inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" }, turnaround: { status: "checked", uncoveredPairCount: 0, detail: "All gaps covered." } } },
});
function request(n: number, over: Partial<VenueRequest> = {}): VenueRequest {
  const createdAt = over.createdAt ?? at("12:57");
  return VenueRequestSchema.parse({
    id: `90000000-0000-4000-8000-00000000000${String(n)}`, venueId: VENUE, bookingId: BOOKING, eventId: null, roomId: HALL.id, roomName: HALL.name,
    kind: "chairs", quantity: 10, urgency: "soon", detail: "Ten more for the top table, please.", requestedByUserId: MORAG, requestedByName: "Morag", requestedByRole: "staff",
    audienceRoles: ["admin", "manager", "staff", "hallkeeper"], ownerUserId: null, ownerName: null, state: "sent", outcome: null, outcomeNote: null, escalationDueAt: null, escalatedAt: null,
    acknowledgedAt: null, acceptedAt: null, resolvedAt: null, threadId: null, handoverToUserId: null, handoverToName: null, handedOverAt: null, underwayAt: null, reopenedAt: null,
    createdAt, roundStartedAt: over.reopenedAt ?? createdAt, updatedAt: createdAt, ...over,
  });
}
const handed = request(1, { urgency: "now", createdAt: at("09:40"), state: "handed-over", ownerUserId: ELAINE, ownerName: "Elaine", acceptedAt: at("09:45"), handoverToUserId: FIONA, handoverToName: "Fiona", handedOverAt: at("12:56") });
const json = (route: Route, data: unknown, status = 200): Promise<void> => route.fulfill({ status, json: { data } });

async function open(page: Page, reader: string, width: number, requests: readonly VenueRequest[], path = "/hallkeeper/today", press?: (route: Route) => Promise<void>): Promise<void> {
  await page.setViewportSize({ width, height: width < 500 ? 844 : 1000 });
  await page.clock.setFixedTime(NOW);
  await page.addInitScript((seeded) => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: seeded, writable: false });
  }, { id: reader, email: "hallkeeper@e2e.test", role: "hallkeeper", venueId: VENUE, name: NAMES[reader] });
  await page.route(`${API}/calendar?**`, (route) => json(route, DAY));
  await page.route(`${API}/venues/${VENUE}`, (route) => json(route, { id: VENUE, name: "Trades Hall Glasgow", slug: "trades-hall-glasgow", address: "85 Glassford Street", logoUrl: null, brandColour: null, timezone: "Europe/London", spaces: [] }));
  await page.route(`${API}/notifications**`, (route) => json(route, []));
  await page.route(`${API}/venues/${VENUE}/requests?**`, (route) => json(route, requests));
  await page.route(`${API}/venues/${VENUE}/threads?**`, (route) => json(route, []));
  await page.route(`${API}/requests/*`, press ?? ((route) => json(route, { ...requests[0], state: "acknowledged", acknowledgedAt: at("13:00"), updatedAt: at("13:00") })));
  await page.goto(path);
  // The same words stand in parts of the page that are not shown at this width.
  await expect(page.getByText("Chamber dinner").filter({ visible: true }).first()).toBeVisible();
}
async function picture(page: Page, name: string, width: number): Promise<void> {
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), "nothing runs off the side").toBeLessThanOrEqual(0);
  await page.screenshot({ path: `${OUT}/${name}-${String(width)}.png`, fullPage: true });
}
const slot = async (page: Page) => {
  await page.getByRole("button", { name: /^Chamber dinner,/u }).click();
  return page.getByRole("region", { name: "Requests for Grand Hall" });
};

for (const width of [390, 1440]) {
  test.describe(`at ${String(width)}`, () => {
    test("a1 handed on, read by the one who handed it on", async ({ page }) => {
      await open(page, ELAINE, width, [handed]);
      await expect(page.locator(".dayboard-next")).toContainText("handed to Fiona, waiting 4 min");
      const region = await slot(page);
      await expect(region).toContainText("This is being handed to Fiona. It stays yours until they take it.");
      await expect(region.getByRole("button", { name: "I’ll do it" })).toBeVisible();
      expect(await unreadableText(page, ".dayboard-detail", "the open slot")).toEqual([]);
      await picture(page, "a1", width);
    });
    test("a2 handed on, read by the relief", async ({ page }) => {
      await open(page, FIONA, width, [handed]);
      await expect(page.locator(".dayboard-next")).toContainText("handed to you, waiting 4 min");
      await expect(page.locator(".dayboard-next").getByRole("button", { name: "Take it" })).toBeVisible();
      await picture(page, "a2", width);
    });
    test("a3 handed on, read by somebody else, who is not told to take it", async ({ page }) => {
      await open(page, GRAHAM, width, [{ ...handed, urgency: "soon" }]);
      await expect(page.locator(".dayboard-next")).toContainText("Not taken yet");
      await expect(page.getByRole("button", { name: "Take it" })).toHaveCount(0);
      await picture(page, "a3", width);
    });
    test("a4 handed on, on the wall", async ({ page }) => {
      await open(page, FIONA, width, [handed], "/hallkeeper/today?register=wall");
      await expect(page.getByText("handed to you")).toHaveCount(0);
      await picture(page, "a4", width);
    });
    test("b1 seen, not taken, and one opened again", async ({ page }) => {
      await open(page, GRAHAM, width, [
        request(2, { urgency: "now", state: "acknowledged", acknowledgedAt: at("12:55"), createdAt: at("12:53") }),
        request(3, { kind: "tables", quantity: 2, detail: "Still two short.", state: "reopened", createdAt: at("09:30"), reopenedAt: at("12:54") }),
      ]);
      const region = await slot(page);
      await expect(region.getByRole("listitem").first()).toBeVisible();
      expect(await unreadableText(page, ".dayboard-detail", "the open slot")).toEqual([]);
      await picture(page, "b1", width);
    });
    test("c1 the keyboard stays on the card after Seen", async ({ page }) => {
      await open(page, GRAHAM, width, [request(4)]);
      const region = await slot(page), seen = region.getByRole("button", { name: "Seen" });
      await seen.focus();
      await page.keyboard.press("Enter");
      await expect(seen).toHaveCount(0);
      await expect(region.locator(".vv-request-what")).toBeFocused();
      await picture(page, "c1", width);
    });
    test("c2 a colleague took it first", async ({ page }) => {
      await open(page, GRAHAM, width, [request(5)], "/hallkeeper/today", (route) =>
        route.fulfill({ status: 409, json: { error: "Elaine has this now.", code: "REQUEST_STATE_CONFLICT", ownerName: "Elaine" } }));
      const region = await slot(page);
      await region.getByRole("button", { name: "Seen" }).click();
      await expect(region.getByText("Elaine has this now.").first()).toBeVisible();
      await picture(page, "c2", width);
    });
    test("c3 the booking has moved to another room", async ({ page }) => {
      await open(page, GRAHAM, width, []);
      await page.route(`${API}/venues/${VENUE}/requests`, (route) => route.fulfill({ status: 409, json: { error: "This booking is in the Saloon now, so nothing was sent. Ask again from there.", code: "BOOKING_ROOM_CHANGED" } }));
      const region = await slot(page);
      await region.locator(".vv-request-ask").click();
      await region.locator(".vv-request-choice").first().click();
      await region.getByRole("button", { name: "Send it", exact: true }).click();
      await expect(region.getByText(/This booking is in the Saloon now/u)).toBeVisible();
      await picture(page, "c3", width);
    });
  });
}
