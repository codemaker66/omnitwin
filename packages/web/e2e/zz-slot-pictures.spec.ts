import { expect, test, type Page, type Route } from "@playwright/test";
import { CalendarResponseSchema, ClientEventScheduleSchema, ClientHomeSchema, MessageSchema, ThreadSchema, type Message } from "@omnitwin/types";
import { unreadableText } from "./support/readability.js";

// Pictures for T-1060, never committed: a slot's messages of other days, and the question at Sign Out, on a phone and a computer.
const API = "http://localhost:3001", VENUE = "20000000-0000-4000-8000-000000000002";
const HALL = { id: "30000000-0000-4000-8000-000000000001", name: "Grand Hall", slug: "grand-hall" };
const BOOKING = "50000000-0000-4000-8000-000000000002", FLOOR = "a0000000-0000-4000-8000-000000000002";
const ELAINE = "e0000000-0000-4000-8000-000000000001", FIONA = "e0000000-0000-4000-8000-000000000003";
const at = (hhmm: string, day = "2026-10-03"): string => new Date(`${day}T${hhmm}:00.000+01:00`).toISOString();
const json = (route: Route, data: unknown, status = 200): Promise<void> => route.fulfill({ status, json: { data } });
const DAY = CalendarResponseSchema.parse({
  venueId: VENUE, range: { from: at("00:00"), to: at("00:00", "2026-10-04") }, rooms: [{ id: HALL.id, name: HALL.name, slug: HALL.slug, sortOrder: 0 }],
  entries: [{ entryType: "booking", id: BOOKING, spaceId: HALL.id, kind: "ink", status: "active", state: "ink", title: "Chamber dinner", eventType: "dinner",
    startsAt: at("13:05"), endsAt: at("16:00"), rank: null, jointFlag: false, decisionAt: null, ownerUserId: null, nextAction: null, nextActionDueAt: null, eventId: null, seriesId: null, guestCount: 120 }],
  conflicts: { conflicts: [], checks: { inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" }, turnaround: { status: "checked", uncoveredPairCount: 0, detail: "All gaps covered." } } },
});
const floor = ThreadSchema.parse({ id: FLOOR, audience: "staff-private", subject: "booking", venueId: VENUE, bookingId: BOOKING, eventId: null, requestId: null, subjectUserId: null, title: null, createdByUserId: ELAINE, messageCount: 4, lastMessageAt: at("12:40"), lastCursor: 4, createdAt: at("09:00", "2026-09-28") });
const LONG = "Alexandrina Featherstonehaugh-Macdonald";
const said = (cursor: number, body: string, createdAt: string, mine: boolean, readAt: string | null = null, author = "Fiona Macdonald-Ross"): Message => {
  const id = `b0000000-0000-4000-8000-00000000000${String(cursor)}`;
  return MessageSchema.parse({ id, threadId: FLOOR, cursor, kind: "text", body, createdAt, authorUserId: mine ? ELAINE : FIONA,
    authorName: mine ? "Elaine Campbell" : author, authorRole: mine ? "hallkeeper" : "staff",
    receipts: mine ? [{ messageId: id, recipientUserId: FIONA, recipientName: "Fiona Macdonald-Ross", deliveredAt: createdAt, readAt, acknowledgedAt: null }] : [] });
};
const messages = [
  said(1, "Last year's plan is in the folder by the door.", at("14:02", "2025-12-04"), false, null, LONG),
  said(2, "The client rang: ten more for the top table.", at("13:02", "2026-10-01"), true, at("08:15", "2026-10-02")),
  said(3, "Chairs are up from the store.", at("12:31"), false),
  said(4, "Thank you. Doors at six.", at("12:40"), true, at("12:44")),
];
async function open(page: Page): Promise<void> {
  await page.clock.setFixedTime(new Date(at("13:00")));
  await page.addInitScript((user) => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: user, writable: false });
  }, { id: ELAINE, email: "hallkeeper@e2e.test", role: "hallkeeper", venueId: VENUE, name: "Elaine Campbell" });
  await page.route(`${API}/calendar?**`, (route) => json(route, DAY));
  await page.route(`${API}/venues/${VENUE}`, (route) => json(route, { id: VENUE, name: "Trades Hall Glasgow", slug: "trades-hall-glasgow", address: "85 Glassford Street", logoUrl: null, brandColour: null, timezone: "Europe/London", spaces: [] }));
  await page.route(`${API}/notifications**`, (route) => json(route, []));
  await page.route(`${API}/venues/${VENUE}/requests?**`, (route) => json(route, []));
  await page.route(`${API}/venues/${VENUE}/handlers`, (route) => json(route, []));
  await page.route(`${API}/venues/${VENUE}/threads?**`, (route) => json(route, [floor]));
  await page.route(`${API}/threads/${FLOOR}/messages?**`, (route) => json(route, { thread: floor, messages, cursor: 4, serverNowMs: Date.now() }));
  await page.route(`${API}/messages/*/receipt`, (route) => json(route, { messageId: messages[0]?.id, recipientUserId: ELAINE, recipientName: "Elaine Campbell", deliveredAt: at("13:00"), readAt: at("13:00"), acknowledgedAt: null }));
  await page.goto("/hallkeeper/today");
  await page.getByRole("button", { name: /^Chamber dinner,/u }).click();
}
const SIZES = [["phone-320", { width: 320, height: 640 }], ["phone-390", { width: 390, height: 844 }], ["computer", { width: 1280, height: 900 }]] as const;
const EVENT = "60000000-0000-4000-8000-000000000001";
for (const [name, viewport] of SIZES) {
  test(`${name}: the client's words not sent, asked about on Your events`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.clock.setFixedTime(new Date(at("13:00")));
    await page.addInitScript((user) => {
      Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
      Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: user, writable: false });
    }, { id: "e0000000-0000-4000-8000-000000000009", email: "client@e2e.test", role: "client", venueId: null, name: "Morag Featherstonehaugh" });
    const venue = { id: VENUE, name: "Trades Hall Glasgow", timezone: "Europe/London" };
    const home = ClientHomeSchema.parse({ events: [{ id: EVENT, name: "Chamber dinner", eventType: "dinner", startsAt: at("13:05"), endsAt: at("16:00"), guestCount: 120, venue, layoutCount: 1 }], plans: [], planTotal: 0 });
    const schedule = ClientEventScheduleSchema.parse({
      event: { id: EVENT, venueId: VENUE, name: "Chamber dinner", eventType: "dinner", status: "ready_for_ops", startsAt: at("13:05"), endsAt: at("16:00"), guestCount: 120 },
      venue, scheduleState: "working", phases: [], layouts: [{ id: "70000000-0000-4000-8000-000000000001", name: "Banquet 120", space: { id: HALL.id, name: HALL.name } }],
      slots: [{ bookingId: BOOKING, kind: "ink", title: "Chamber dinner", space: { id: HALL.id, name: HALL.name }, startsAt: at("13:05"), endsAt: at("16:00") }],
    });
    await page.route(`${API}/client-home`, (route) => json(route, home));
    await page.route(`${API}/events/${EVENT}/client-schedule**`, (route) => json(route, schedule));
    await page.route(`${API}/events/${EVENT}/conversation**`, (route) => json(route, { eventId: EVENT, threads: [], messages: [], cursor: 0, serverNowMs: Date.now() }));
    await page.route(`${API}/events/${EVENT}/requests`, (route) => json(route, []));
    await page.goto(`/events/${EVENT}`);
    const region = page.getByRole("region", { name: "Requests" });
    await region.getByRole("button", { name: "Ask for something" }).click();
    await region.getByLabel("How many").fill("10");
    await page.getByRole("link", { name: "All your events" }).click();
    await expect(page.getByRole("link", { name: "Open your event" })).toBeVisible();
    await page.getByRole("button", { name: "Sign out", exact: true }).click();
    const asked = page.getByRole("dialog", { name: "Sign out with words not saved?" });
    await expect(asked).toContainText("a request to the venue");
    console.log(`LAB ${name} the client is asked: ${JSON.stringify(await asked.innerText())}`);
    await page.screenshot({ path: `../../lab-out/${name}-client-question.png` });
    await asked.getByRole("button", { name: "Cancel" }).click();
    await page.getByRole("link", { name: "Open your event" }).click();
    await expect(region.getByLabel("How many")).toHaveValue("10");
  });
  test(`${name}: messages of other days, and the question at Sign Out`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await open(page);
    const list = page.getByRole("list", { name: "Messages" });
    await expect(list).toContainText("Doors at six.");
    console.log(`LAB ${name} times: ${JSON.stringify(await list.locator("time").allTextContents())}; seen: ${JSON.stringify(await list.locator(".vv-message-receipt").allTextContents())}`);
    const broken = await list.locator("time").evaluateAll((times) => times.filter((time) => time.getBoundingClientRect().height > 24).length);
    console.log(`LAB ${name} times on two lines: ${String(broken)}`);
    expect(broken).toBe(0);
    await list.scrollIntoViewIfNeeded();
    await list.screenshot({ path: `../../lab-out/${name}-messages.png` });
    await page.screenshot({ path: `../../lab-out/${name}-slot.png` });
    expect(await unreadableText(page, ".dayboard-detail", "the open slot")).toEqual([]);
    await page.getByLabel("Note to the floor").fill("The piano is tuned at four.");
    // The way out of the staff pages asks about it, and Cancel keeps it.
    await page.getByRole("button", { name: /^Account: / }).click();
    await page.getByRole("button", { name: "Sign Out", exact: true }).click();
    const asked = page.getByRole("dialog", { name: "Sign out with words not saved?" });
    await expect(asked).toContainText("You have not finished with a message about a slot. Signing out loses what you wrote.");
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    console.log(`LAB ${name} the page is ${String(wide)} px wider than the screen`);
    await page.screenshot({ path: `../../lab-out/${name}-question.png` });
    await asked.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByLabel("Note to the floor")).toHaveValue("The piano is tuned at four.");
  });
}
