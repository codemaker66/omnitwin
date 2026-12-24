import { expect, test, type Locator, type Page } from "@playwright/test";
import type { CalendarBookingEntry, CalendarEntry, CalendarPhaseEntry } from "@omnitwin/types";
import { API, GRAND_HALL, ROBERT_ADAM, SALOON, STAFF, VENUE_ID, emulate, unreadableText } from "./support/diary-timetable.js";

// Pictures of the Diary at three widths, with something going wrong as well as right. Every name is made up. Each scene
// also counts what cannot be read and whether the page runs off its side.
const OUT = process.env.LAB_OUT ?? ".";
const id = (n: number): string => `00000000-0000-4000-8000-0000000${String(70000 + n)}`;
const ELAINE = "00000000-0000-4000-8000-000000009192";
const AILSA = id(90);

function booking(n: number, title: string, startsAt: string, endsAt: string, more: Partial<CalendarBookingEntry> = {}): CalendarBookingEntry {
  const kind = more.kind ?? "hold";
  const hold = kind === "hold";
  return {
    entryType: "booking", id: id(n), spaceId: GRAND_HALL, kind, status: "active", state: kind, title, eventType: null, startsAt, endsAt,
    rank: hold ? 1 : null, jointFlag: false, decisionAt: hold ? "2026-10-02T11:00:00.000Z" : null, ownerUserId: hold ? STAFF.id : null,
    ownerName: hold ? STAFF.name : null, nextAction: hold ? "Send the menu." : null, nextActionDueAt: hold ? "2026-09-30T09:00:00.000Z" : null,
    eventId: null, seriesId: null, notes: null, ...more,
  };
}
function phase(n: number, eventId: string, eventName: string, name: string, startsAt: string, endsAt: string, spaceId = SALOON): CalendarPhaseEntry {
  return { entryType: "phase", id: id(n), spaceId, eventId, eventName, eventType: "wedding", name, startsAt, endsAt, sortOrder: 1 };
}

const COLLEGE = booking(2, "College prizegiving", "2026-09-17T16:00:00.000Z", "2026-09-17T21:00:00.000Z", { kind: "ink", eventType: "dinner" });
const TRADES = booking(1, "Trades lunch", "2026-09-17T10:00:00.000Z", "2026-09-17T15:00:00.000Z", { kind: "ink", eventType: "lunch" });
const NIVEN = booking(4, "Niven wedding", "2026-09-19T13:00:00.000Z", "2026-09-19T22:30:00.000Z", { eventType: "wedding", clientName: "Kirsty and Alan Niven" });
const DUFF = booking(5, "Duff anniversary", "2026-09-19T17:00:00.000Z", "2026-09-19T22:00:00.000Z", { rank: 2 });
const WEEK: readonly CalendarEntry[] = [
  TRADES, COLLEGE,
  booking(3, "Choir rehearsal", "2026-09-18T09:00:00.000Z", "2026-09-18T12:00:00.000Z", { kind: "ink" }),
  booking(6, "Ross afternoon tea", "2026-09-18T12:45:00.000Z", "2026-09-18T16:00:00.000Z", { kind: "ink" }),
  NIVEN, DUFF,
  booking(7, "Muir christening", "2026-09-16T10:00:00.000Z", "2026-09-16T14:00:00.000Z", { status: "released", state: "released", spaceId: SALOON }),
  booking(8, "Guild supper", "2026-09-18T17:00:00.000Z", "2026-09-18T22:00:00.000Z", { kind: "ink", spaceId: SALOON, eventId: AILSA }),
  phase(9, AILSA, "Guild supper", "Set-up", "2026-09-18T14:00:00.000Z", "2026-09-18T16:30:00.000Z"),
];

interface World {
  entries: readonly CalendarEntry[];
  venueSlug: string;
  /** What a command is answered with; null: nothing is ever answered. */
  answer: (command: { kind: string; commandId: string; bookingId?: string }) => object | null;
  /** The days read for one far date: held, failed, or answered. */
  far: "held" | "failed" | "read";
  hub: "live" | "silent" | "dropped";
  tell: () => void;
}

const FAR = Date.parse("2027-02-01T00:00:00.000Z");

async function open(page: Page, path: string, change: Partial<World> = {}): Promise<World> {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await emulate(page);
  const world: World = { entries: WEEK, venueSlug: "trades-hall", answer: () => null, far: "read", hub: "live", tell: () => undefined, ...change };
  await page.route(`${API}/**`, (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/calendar") {
      const from = Date.parse(url.searchParams.get("from") ?? "");
      const to = Date.parse(url.searchParams.get("to") ?? "");
      if (from > FAR && world.far === "held") return;
      if (from > FAR && world.far === "failed") { void route.fulfill({ status: 500, json: { error: "Internal error", code: "INTERNAL_ERROR" } }); return; }
      void route.fulfill({ json: { data: {
        venueId: VENUE_ID, venueSlug: world.venueSlug,
        range: { from: new Date(from).toISOString(), to: new Date(to).toISOString() },
        rooms: [
          { id: GRAND_HALL, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 },
          { id: SALOON, name: "Saloon", slug: "saloon", sortOrder: 1 },
          { id: ROBERT_ADAM, name: "Robert Adam Room", slug: "robert-adam-room", sortOrder: 2 },
        ],
        entries: world.entries.filter((row) => Date.parse(row.startsAt) < to && Date.parse(row.endsAt) > from),
        conflicts: { conflicts: [], checks: {
          inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" },
          turnaround: { status: "checked", uncoveredPairCount: 0, detail: "Every gap is covered by a turnaround rule." },
        } },
        turnaroundRules: [{ spaceId: null, eventType: null, name: "All rooms", minutes: 120, isActive: true }],
        decisionsDue: { holds: [], total: 0 }, nextActionsDue: { holds: [], total: 0 }, contested: { dates: [], total: 0 },
      } } }).catch(() => undefined);
      return;
    }
    if (url.pathname === "/enquiries") {
      const row = (n: number, name: string, preferredDate: string | null, eventType: string): object => ({
        id: id(200 + n), venueId: VENUE_ID, spaceId: GRAND_HALL, configurationId: null, userId: null, guestEmail: null, guestPhone: null,
        guestName: null, state: "submitted", name, email: `guest${String(n)}@example.test`, preferredDate, eventType, estimatedGuests: 90,
        message: null, createdAt: "2026-09-15T09:00:00.000Z", updatedAt: "2026-09-15T09:00:00.000Z",
      });
      void route.fulfill({ json: { data: [row(1, "Iona Baird", null, "Wedding"), row(2, "Glasgow Law Society", "2026-12-05", "Dinner")] } });
      return;
    }
    if (url.pathname.startsWith("/bookings") && route.request().method() !== "GET") {
      const refused = world.answer({ kind: "request", commandId: "" }) as { status?: number; code?: string; error?: string; details?: object } | null;
      if (refused === null) { void route.abort(); return; }
      void route.fulfill({ status: refused.status ?? 409, json: { error: refused.error, code: refused.code, details: refused.details } });
      return;
    }
    void route.fallback();
  });
  await page.routeWebSocket(`${API.replace(/^http/u, "ws")}/ws/diary`, (ws) => {
    ws.onMessage((raw) => {
      const message = JSON.parse(String(raw)) as { type: string; command?: { kind: string; commandId: string; bookingId?: string } };
      if (message.type === "auth") {
        if (world.hub === "silent") return;
        ws.send(JSON.stringify({ type: "hello", venueId: VENUE_ID, presence: [
          { userId: STAFF.id, name: STAFF.name, role: "staff" }, { userId: ELAINE, name: "Elaine Gray", role: "staff" },
        ] }));
        world.tell = () => { ws.send(JSON.stringify({ type: "diary.event", kind: "booking.updated", bookingId: id(2), actorUserId: ELAINE, at: "2026-09-16T08:00:00.000Z" })); };
        if (world.hub === "dropped") { world.hub = "silent"; setTimeout(() => { void ws.close(); }, 1_500); }
      } else if (message.type === "diary.command" && message.command !== undefined) {
        // A command whose answer is lost: the line goes with it.
        const said = world.answer(message.command);
        if (said === null) return;
        ws.send(JSON.stringify({ type: "diary.ack", commandId: message.command.commandId, outcome: "rejected", replay: false, status: 409, ...said }));
      }
    });
  });
  await page.goto(path);
  await expect(page.getByRole("heading", { level: 1, name: "The Diary" })).toBeVisible({ timeout: 20_000 });
  if (world.hub === "live") await expect(page.getByText("Live · 1")).toBeVisible({ timeout: 15_000 });
  return world;
}

const notes: string[] = [];
async function picture(page: Page, name: string, within = ".diary-page", at?: Locator): Promise<void> {
  if (at !== undefined) await at.evaluate((element) => { element.scrollIntoView({ block: "center", inline: "center" }); });
  await page.waitForTimeout(250);
  const width = page.viewportSize()?.width ?? 0;
  await page.screenshot({ path: `${OUT}/${String(width)}-${name}.png` });
  const unread = await unreadableText(page, within, name);
  const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (unread.length > 0 || over > 0) notes.push(`${String(width)} ${name}: ${String(over)} px over the side; ${JSON.stringify(unread)}`);
}

const drawer = (page: Page): Locator => page.getByRole("dialog", { name: "Booking details" });

for (const size of [{ width: 320, height: 720 }, { width: 390, height: 844 }, { width: 1440, height: 900 }]) {
  test.describe(`the Diary at ${String(size.width)}`, () => {
    test.describe.configure({ timeout: 90_000 });
    test.use({ viewport: size });

    test("changeovers on the week, the fortnight and the day, and the sheet that follows the board", async ({ page }) => {
      const world = await open(page, "/diary?view=week&date=2026-09-17");
      await picture(page, "a1-the-week");
      await page.getByRole("button", { name: "Timeline" }).click();
      const short = page.locator(".diary-gap.is-short.is-tight").first();
      await expect(short).toBeAttached();
      await picture(page, "a2-short-gaps-on-the-week", ".diary-page", short);
      await page.getByRole("button", { name: "2W", exact: true }).click();
      await expect(page.locator(".diary-gap.is-short").first()).toBeAttached();
      await picture(page, "a3-short-gaps-on-the-fortnight", ".diary-page", short);
      await page.goto("/diary?view=day&date=2026-09-17");
      const wide = page.getByRole("button", { name: /^Changeover in Grand Hall: 1 hour between Trades lunch and College prizegiving/u });
      await expect(wide).toBeVisible({ timeout: 20_000 });
      await picture(page, "a4-a-gap-on-the-day", ".diary-page", wide);
      await wide.click();
      const sheet = page.getByRole("dialog", { name: "Changeover" });
      await expect(sheet).toBeVisible();
      await picture(page, "a5-its-sheet", ".diary-page");
      world.entries = WEEK.map((row) => row.id === COLLEGE.id ? { ...COLLEGE, startsAt: "2026-09-17T17:30:00.000Z" } : row);
      world.tell();
      await expect(sheet.locator(".diary-changeover-since")).not.toBeEmpty({ timeout: 15_000 });
      await picture(page, "a6-the-gap-moved", ".diary-page");
      world.entries = WEEK.filter((row) => row.id !== COLLEGE.id);
      world.tell();
      await expect(sheet.locator(".diary-changeover-figure")).toHaveCount(0, { timeout: 15_000 });
      await picture(page, "a7-the-gap-is-gone", ".diary-page");
    });

    test("an option from a date that has to be read, and one somebody took", async ({ page }) => {
      const world = await open(page, "/diary?view=week&date=2026-09-17", { far: "held" });
      await page.getByRole("button", { name: "New booking", exact: true }).click();
      const create = page.getByRole("dialog", { name: "New booking" });
      await create.getByLabel("Title").fill("Lennox birthday");
      await create.getByLabel("Starts", { exact: true }).fill("2027-02-13T17:00");
      await create.getByLabel("Ends", { exact: true }).fill("2027-02-13T23:00");
      const option = create.getByRole("spinbutton", { name: "Option" });
      await expect(create.getByText("Reading that date…")).toBeVisible();
      await expect(option).toHaveValue("");
      await picture(page, "b1-reading-that-date", ".diary-drawer", option);
      world.far = "failed";
      await create.getByLabel("Ends", { exact: true }).fill("2027-02-14T23:00");
      await expect(create.getByRole("button", { name: "Read it again" })).toBeVisible({ timeout: 15_000 });
      await picture(page, "b2-could-not-be-read", ".diary-drawer", option);
      world.far = "read";
      world.entries = [...WEEK, booking(20, "Orr silver wedding", "2027-02-13T18:00:00.000Z", "2027-02-13T23:00:00.000Z")];
      await create.getByRole("button", { name: "Read it again" }).click();
      await expect(option).toHaveValue("2", { timeout: 15_000 });
      await picture(page, "b3-who-holds-it", ".diary-drawer", option);
      await create.getByLabel("Next action", { exact: true }).fill("Send the menu.");
      await create.getByLabel("Next action due", { exact: true }).fill("2026-09-18T12:00");
      await create.getByLabel("Decision date", { exact: true }).fill("2026-10-01T12:00");
      world.answer = () => ({ status: 409, code: "OPTION_TAKEN", details: { next: 3 },
        error: "Rennie golden wedding already has 2nd option for some or all of that time. The next free one is 3rd. Nothing was saved." });
      await create.getByRole("button", { name: "Add to the diary" }).click();
      await expect(create.getByText("Another hold has this option.")).toBeVisible({ timeout: 15_000 });
      await picture(page, "b4-the-option-was-taken", ".diary-drawer", option);
    });

    test("a save nobody answered, asked again", async ({ page }) => {
      await open(page, "/diary?view=week&date=2026-09-17");
      await page.getByRole("button", { name: "New booking", exact: true }).click();
      const create = page.getByRole("dialog", { name: "New booking" });
      await create.getByLabel("Title").fill("Lennox birthday");
      await create.getByLabel("Next action", { exact: true }).fill("Send the menu.");
      await create.getByLabel("Next action due", { exact: true }).fill("2026-09-18T12:00");
      await create.getByLabel("Decision date", { exact: true }).fill("2026-10-01T12:00");
      await create.getByRole("button", { name: "Add to the diary" }).click();
      const again = create.getByRole("button", { name: "Ask again" });
      await expect(again).toBeVisible({ timeout: 40_000 });
      await picture(page, "c1-nobody-can-say", ".diary-drawer", again);
      await create.getByRole("button", { name: "Close" }).click();
      await expect(page.getByText(/Lennox birthday/u).first()).toBeVisible();
      await picture(page, "c2-left-and-said-on-the-page", ".diary-page");
    });

    test("an ended booking, a refused Confirm, and who is next in line", async ({ page }) => {
      const world = await open(page, "/diary?view=week&date=2026-09-17");
      await page.getByRole("button", { name: "View", exact: true }).click();
      await page.getByLabel("Show released & cancelled").check();
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: /^Muir christening/u }).first().click();
      await expect(drawer(page).getByText("This booking has ended.", { exact: false }).first()).toBeVisible();
      await picture(page, "d1-an-ended-booking", ".diary-drawer");
      await drawer(page).getByRole("button", { name: "Close" }).click();
      await page.getByRole("button", { name: /^Niven wedding/u }).first().click();
      await drawer(page).getByRole("button", { name: "Release…", exact: true }).click();
      const release = drawer(page).getByRole("group", { name: "Release Niven wedding?" });
      await expect(release).toContainText("Duff anniversary");
      await picture(page, "d2-who-is-next", ".diary-drawer", release);
      await release.getByRole("button", { name: "Keep it", exact: true }).click();
      world.entries = [...WEEK, booking(21, "Weavers ball", "2026-09-19T18:00:00.000Z", "2026-09-19T23:00:00.000Z", { kind: "ink" })];
      world.answer = () => ({ status: 409, code: "INK_SLOT_TAKEN", error: "That room is already confirmed for some of that time." });
      world.tell();
      await expect(page.getByRole("button", { name: /^Weavers ball/u, includeHidden: true }).first()).toBeAttached({ timeout: 15_000 });
      await drawer(page).getByRole("button", { name: "Confirm it", exact: true }).click();
      const said = drawer(page).getByText(/Weavers ball is confirmed in Grand Hall at that time/u);
      await expect(said).toBeVisible({ timeout: 15_000 });
      await picture(page, "d3-confirm-refused", ".diary-drawer", said);
    });

    test("an enquiry with no date, and a time the clocks skip", async ({ page }) => {
      await open(page, "/diary?view=week&date=2026-09-17");
      await page.locator(".diary-tray-enquiry", { hasText: "Iona Baird" }).getByRole("button", { name: "Hold a date…" }).click();
      const hold = page.getByRole("dialog").filter({ has: page.getByRole("button", { name: "Hold the date" }) });
      await expect(hold.getByLabel("Starts", { exact: true })).toHaveValue("");
      await picture(page, "e1-no-date-asked-for", ".diary-drawer");
      await hold.getByLabel("Starts", { exact: true }).fill("2027-03-28T01:30");
      await hold.getByLabel("Ends", { exact: true }).fill("2027-03-28T04:00");
      await hold.getByLabel("Next action", { exact: true }).fill("Ring them.");
      await hold.getByLabel("Next action due", { exact: true }).fill("2026-09-18T12:00");
      await hold.getByLabel("Decision date", { exact: true }).fill("2026-10-01T12:00");
      await hold.getByRole("button", { name: "Hold the date" }).click();
      const skipped = hold.getByText("The clocks go forward that night and skip this time. Choose an earlier or a later one.");
      await expect(skipped).toBeVisible();
      await picture(page, "e2-a-skipped-time", ".diary-drawer", skipped);
    });

    test("the line to the server, a date gone to, and another venue's rooms", async ({ page }) => {
      const world = await open(page, "/diary?view=week&date=2026-09-17", { hub: "silent" });
      await expect(page.getByText("Connecting…")).toBeVisible();
      await picture(page, "f1-connecting", ".diary-page");
      await page.unrouteAll({ behavior: "ignoreErrors" });
      world.hub = "dropped";
      const again = await open(page, "/diary?view=week&date=2026-09-17", { hub: "dropped", venueSlug: "merchants-house" });
      await expect(page.getByText("Reconnecting…")).toBeVisible({ timeout: 20_000 });
      await picture(page, "f2-reconnecting-at-another-venue", ".diary-page");
      again.hub = "live";
      await page.keyboard.press("g");
      const field = page.getByRole("textbox", { name: "Go to date" });
      await expect(field).toBeFocused();
      again.entries = [...WEEK, booking(22, "Paton ceilidh", "2026-09-19T21:00:00.000Z", "2026-09-19T23:30:00.000Z", { kind: "ink" })];
      await field.fill("19 Sep 26");
      await field.press("Enter");
      await expect(page.locator(".diary-goto-answer")).toBeVisible({ timeout: 15_000 });
      await picture(page, "f3-a-date-gone-to", ".diary-goto");
    });
  });
}

test.describe("a confirmed booking carried", () => {
  test.describe.configure({ timeout: 90_000 });
  test.use({ viewport: { width: 1440, height: 900 } });

  test("asks with both places, and stays when let go off the rooms", async ({ page }) => {
    await open(page, "/diary?view=day&date=2026-09-17");
    const block = page.getByRole("button", { name: /^College prizegiving — /u });
    await block.scrollIntoViewIfNeeded();
    const box = await block.boundingBox();
    const saloon = await page.locator(`[data-diary-lane="${SALOON}"]`).boundingBox();
    if (box === null || saloon === null) throw new Error("expected the booking and the Saloon's lane on screen");
    const from = { x: Math.max(box.x, 400) + 60, y: box.y + box.height / 2 };
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + 20, from.y + 10, { steps: 4 });
    await page.mouse.move(from.x + 40, 8, { steps: 8 });
    await picture(page, "g1-carried-off-the-rooms", ".diary-page");
    await page.mouse.up();
    await expect(page.getByText(/outside the rooms|let go outside/iu).first()).toBeVisible();
    await picture(page, "g2-it-stays", ".diary-page");
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + 20, from.y + 10, { steps: 4 });
    await page.mouse.move(from.x + 96, saloon.y + saloon.height / 2, { steps: 8 });
    await page.mouse.up();
    await expect(page.getByText("Move College prizegiving?")).toBeVisible();
    await picture(page, "g3-where-it-would-go", ".diary-page");
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 800 });
      if (await page.getByText("Move College prizegiving?").isVisible()) await picture(page, "g3-where-it-would-go", ".diary-page");
    }
  });
});

test.afterAll(() => { if (notes.length > 0) console.log(`TO LOOK AT\n${notes.join("\n")}`); });
