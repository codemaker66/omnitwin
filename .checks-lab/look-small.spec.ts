import { expect, test, type Page, type Route } from "@playwright/test";
import { CalendarResponseSchema, MessageSchema, ThreadSchema, TRADES_HALL_ROOMS } from "@omnitwin/types";
import { unreadableText } from "./support/readability.js";

// Pictures of the small corrections of T-1040, route-mocked, at phone and desktop size. Every name is made up.
const API = "http://localhost:3001", OUT = process.env.LAB_OUT ?? "test-results";
const VENUE = "20000000-0000-4000-8000-000000000002", BOOKING = "50000000-0000-4000-8000-000000000002";
const HALL = { id: "30000000-0000-4000-8000-000000000001", name: "Grand Hall", slug: "grand-hall" };
const ELAINE = "e0000000-0000-4000-8000-000000000001", FIONA = "e0000000-0000-4000-8000-000000000003";
const THREAD = "a0000000-0000-4000-8000-000000000001", LOADOUT = "b0000000-0000-4000-8000-000000000001";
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
const json = (route: Route, data: unknown, status = 200): Promise<void> => route.fulfill({ status, json: { data } });
const ROOM = {
  id: HALL.id, venueId: VENUE, name: HALL.name, slug: HALL.slug, widthM: "21.14", lengthM: "10.59", heightM: "7.5",
  floorPlanOutline: [...TRADES_HALL_ROOMS[0].floorPlanOutline], loadoutCount: 1,
};
const VENUE_ROW = { id: VENUE, name: "Trades Hall Glasgow", slug: "trades-hall-glasgow", address: "85 Glassford Street", logoUrl: null, brandColour: null, timezone: "Europe/London", spaces: [ROOM] };
type Answers = Readonly<Record<string, (route: Route) => Promise<void>>>;

async function open(page: Page, who: { readonly role: string; readonly platformRole?: string }, width: number, path: string, answers: Answers = {}): Promise<void> {
  await page.setViewportSize({ width, height: width < 500 ? 844 : 1000 });
  await page.clock.install({ time: NOW });
  await page.addInitScript((seeded) => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: seeded, writable: false });
  }, { id: ELAINE, email: "elaine@e2e.test", platformRole: "none", venueId: VENUE, name: "Elaine", ...who });
  await page.route(`${API}/**`, (route) => {
    const where = new URL(route.request().url()).pathname, answer = answers[where];
    if (answer !== undefined) return answer(route);
    if (where === "/calendar") return json(route, DAY);
    if (where === `/venues/${VENUE}`) return json(route, VENUE_ROW);
    if (where === "/venues") return json(route, [VENUE_ROW]);
    if (where === "/notifications/unread-count") return json(route, { unread: 0 });
    return json(route, []);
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
async function picture(page: Page, name: string, width: number, root: string): Promise<void> {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `${name}: nothing runs off the side`).toBeLessThanOrEqual(1);
  await page.screenshot({ path: `${OUT}/${name}-${String(width)}.png` });
  expect(await faint(page, root, `${name} at ${String(width)}`)).toEqual([]);
}

for (const width of [390, 1440]) {
  test.describe(`at ${String(width)}`, () => {
    test("a: a room whose walls cross is not saved, and the drawing says which", async ({ page }) => {
      await open(page, { role: "admin", platformRole: "admin" }, width, "/dashboard?view=admin");
      await page.getByRole("button", { name: /Trades Hall Glasgow/u }).first().click();
      await page.getByRole("button", { name: "New Space" }).click();
      await page.getByLabel("Space Name").fill("Reception Room");
      await page.getByLabel("Height (m)").fill("4.2");
      await page.getByRole("button", { name: "Reset to rectangle" }).click();
      const create = page.getByRole("button", { name: "Create Space" });
      await expect(create).toBeEnabled();
      // Corner 3 is taken past the near wall.
      await page.getByLabel("Corner 3, down").fill("-9");
      await page.getByLabel("Corner 3, down").blur();
      const said = page.getByText(/^The wall from corner \d crosses the wall from corner \d\./u);
      await expect(said).toBeVisible();
      await expect(create).toBeDisabled();
      await said.scrollIntoViewIfNeeded();
      await picture(page, "a-walls-cross", width, "[data-testid='polygon-editor']");
    });

    test("b: the browser's question put away leaves the switch, and says so", async ({ page }) => {
      await page.addInitScript(() => {
        const registration = { pushManager: { getSubscription: () => Promise.resolve(null) }, getNotifications: () => Promise.resolve([]) };
        Object.defineProperty(navigator, "serviceWorker", { value: { ready: Promise.resolve(registration), register: () => Promise.resolve(registration), addEventListener: () => undefined, removeEventListener: () => undefined, getRegistration: () => Promise.resolve(undefined), getRegistrations: () => Promise.resolve([]) }, configurable: true });
        Object.defineProperty(Notification, "permission", { get: () => "default", configurable: true });
        Notification.requestPermission = () => Promise.resolve("default");
      });
      await open(page, { role: "hallkeeper" }, width, "/hallkeeper/today", { "/push/vapid-public-key": (route) => json(route, { publicKey: "AAAA" }) });
      const turnOn = page.locator(".vv-push-alerts").filter({ visible: true }).first().getByRole("button");
      await turnOn.click();
      const said = page.getByText("Nothing was chosen in the browser's question, so alerts are still off. Press again to be asked again.").filter({ visible: true }).first();
      await expect(said).toBeVisible();
      await expect(turnOn).toBeVisible();
      await said.scrollIntoViewIfNeeded();
      await picture(page, "b-nothing-chosen", width, ".vv-push-alerts");
    });

    test("c: your own message says when it has been seen, with nobody writing", async ({ page }) => {
      const thread = ThreadSchema.parse({ id: THREAD, venueId: VENUE, audience: "staff-private", subject: "booking", bookingId: BOOKING, eventId: null, requestId: null, subjectUserId: null, title: null,
        createdByUserId: ELAINE, messageCount: 1, lastMessageAt: at("12:58"), lastCursor: 1, createdAt: at("12:50") });
      let reads = 0;
      await open(page, { role: "hallkeeper" }, width, "/hallkeeper/today", {
        [`/venues/${VENUE}/threads`]: (route) => json(route, [thread]),
        [`/threads/${THREAD}/messages`]: (route) => {
          reads += 1;
          const mine = MessageSchema.parse({ id: "c0000000-0000-4000-8000-000000000001", threadId: THREAD, cursor: 1, kind: "text", authorUserId: ELAINE, authorName: "Elaine", authorRole: "hallkeeper", body: "Chairs are out for the top table.", createdAt: at("12:58"),
            receipts: [{ messageId: "c0000000-0000-4000-8000-000000000001", recipientUserId: FIONA, recipientName: "Fiona", deliveredAt: at("12:58"), readAt: reads > 1 ? at("13:00") : null, acknowledgedAt: null }] });
          return json(route, { thread, messages: [mine], cursor: 1, serverNowMs: NOW.getTime() });
        },
      });
      await page.getByRole("button", { name: /^Chamber dinner,/u }).click();
      await expect(page.getByText("Delivered to Fiona").filter({ visible: true }).first()).toBeVisible();
      await page.clock.runFor(16_000);
      const seen = page.getByText("Seen by Fiona 13:00").filter({ visible: true }).first();
      await expect(seen).toBeVisible();
      await seen.scrollIntoViewIfNeeded();
      await picture(page, "c-seen", width, ".dayboard-detail");
    });

    test("d: what an upload leaves out is said, each reason once", async ({ page }) => {
      const loadout = { id: LOADOUT, name: "Ceremony reference setup", description: null, createdAt: at("09:00"), photoCount: 0, coverFileKey: null };
      await open(page, { role: "staff" }, width, "/dashboard?view=loadouts", {
        [`/venues/${VENUE}/spaces`]: (route) => json(route, [ROOM]),
        [`/venues/${VENUE}/spaces/${HALL.id}/loadouts`]: (route) => json(route, [loadout]),
        [`/venues/${VENUE}/spaces/${HALL.id}/loadouts/${LOADOUT}`]: (route) => json(route, { id: LOADOUT, spaceId: HALL.id, venueId: VENUE, name: loadout.name, description: null, createdAt: loadout.createdAt, updatedAt: loadout.createdAt, photos: [] }),
      });
      await page.getByRole("button", { name: "Open reference loadout Ceremony reference setup" }).click();
      const file = (name: string, mimeType: string, bytes = 8) => ({ name, mimeType, buffer: Buffer.alloc(bytes) });
      await page.locator("input[type='file']").first().setInputFiles([
        file("holiday.heic", "image/heic"), file("plan.pdf", "application/pdf"), file("notes.txt", "text/plain"), file("wide.png", "image/png", 10 * 1024 * 1024 + 1),
      ]);
      await expect(page.getByText("Skipped holiday.heic, plan.pdf and 1 other: use JPEG, PNG or WebP photographs.")).toBeVisible();
      await expect(page.getByText("wide.png exceeds 10 MB limit")).toBeVisible();
      await picture(page, "d-left-out", width, "[data-testid='toast-container'], .toast-container, body > div");
    });
  });
}
