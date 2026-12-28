import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { VenueRequestSchema } from "@omnitwin/types";
import { at, ELAINE, GRAND_HALL, HALL, JAMIE, NightHouse, ROOMS, SALOON, takenBy, uuid, type HouseBooking } from "./support/night-house.js";
import { unreadableText } from "./support/readability.js";

// Pictures of what several changes put on one screen together: the night open beside a client's request and presses that
// have not been sent, and the question at sign-out with every kind of waiting work in it. Not a test of the repository.
const OUT = process.env["LAB_OUT"] ?? "test-results";
const [SATURDAY, SUNDAY] = ["2026-11-14", "2026-11-15"] as const;
const SOON = { timeout: 15_000 };
const DINNER: HouseBooking = { id: uuid(101), day: SATURDAY, room: GRAND_HALL, title: "Hammermen dinner", startsAt: at(SATURDAY, "18:00"), endsAt: at(SATURDAY, "23:45"), guests: 140 };
const DRINKS: HouseBooking = { id: uuid(102), day: SATURDAY, room: SALOON, title: "Drinks reception", startsAt: at(SATURDAY, "17:00"), endsAt: at(SATURDAY, "20:00"), guests: 80 };
const TASTING: HouseBooking = { id: uuid(103), day: SATURDAY, room: ROOMS[2], title: "Whisky tasting", startsAt: at(SATURDAY, "19:00"), endsAt: at(SATURDAY, "22:00"), guests: 32 };
const ASKED = VenueRequestSchema.parse({
  id: uuid(501), venueId: HALL, bookingId: DINNER.id, eventId: null, roomId: GRAND_HALL.id, roomName: "Grand Hall",
  kind: "chairs", quantity: 10, urgency: "now", detail: "Ten more by the stage, please.", requestedByUserId: uuid(910), requestedByName: "Morag Sinclair",
  requestedByRole: "client", audienceRoles: ["admin", "manager", "staff", "hallkeeper"], ownerUserId: null, ownerName: null, state: "sent",
  outcome: null, outcomeNote: null, escalationDueAt: null, escalatedAt: null, acknowledgedAt: null, acceptedAt: null, resolvedAt: null, threadId: null,
  handoverToUserId: null, handoverToName: null, handedOverAt: null, underwayAt: null, reopenedAt: null, createdAt: at(SATURDAY, "23:02"), updatedAt: at(SATURDAY, "23:02"),
});

function saturday(now: string): NightHouse {
  const house = new NightHouse(now);
  house.bookings.push(DRINKS, TASTING, DINNER);
  house.lockup.push({ id: uuid(301), label: "Side gate bolted" }, { id: uuid(302), label: "Kitchen gas off" }, { id: uuid(303), label: "Windows shut, first floor" }, { id: uuid(304), label: "Alarm set" });
  house.sees(JAMIE, at(SATURDAY, "20:10"), DRINKS, "done");
  house.sees(JAMIE, at(SATURDAY, "20:45"), DRINKS, "cleaned");
  house.sees(JAMIE, at(SATURDAY, "22:15"), TASTING, "done");
  return house;
}
async function opens(context: BrowserContext, page: Page, house: NightHouse): Promise<void> {
  await house.serve(context);
  await context.routeWebSocket("ws://localhost:3001/ws/diary", (ws) => { ws.onMessage((raw) => { if (String(raw).includes('"auth"')) ws.send(JSON.stringify({ type: "hello", venueId: HALL, presence: [] })); }); });
  await page.addInitScript(() => { Object.defineProperty(Notification, "permission", { get: () => "default", configurable: true }); });
  await page.route(/\/venues\/[^/]+\/requests\?/u, (route) => house.cut ? route.abort("connectionrefused") : route.fulfill({ json: { data: [ASKED] } }));
  await page.route(`**/requests/${ASKED.id}**`, (route) => house.cut ? route.abort("connectionrefused") : route.fulfill({ json: { data: { ...ASKED, bookingStartsAt: DINNER.startsAt } } }));
  await takenBy(context, ELAINE, test.info().project.use.baseURL);
  await page.clock.setFixedTime(new Date(house.now));
  await page.goto("/hallkeeper/today");
}
const settles = (page: Page): Promise<void> => page.waitForTimeout(700);

async function look(page: Page, name: string, width: number, root: string): Promise<void> {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.waitForTimeout(600);
  const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  await page.screenshot({ path: `${OUT}/${name}-${String(width)}-screen.png` });
  await page.screenshot({ path: `${OUT}/${name}-${String(width)}.png`, fullPage: true });
  expect.soft(over, `${name} at ${String(width)} is not wider than the screen`).toBeLessThanOrEqual(0);
  const off = await page.locator('button[aria-disabled="true"], button:disabled').allInnerTexts();
  const unreadable = await unreadableText(page, root, `${name} at ${String(width)}`);
  expect.soft(unreadable.filter((line) => !off.some((words) => words.trim() !== "" && line.includes(`"${words.trim()}"`)))).toEqual([]);
  if (width < 700) {
    const small = await page.locator(root).first().evaluate((element) => [...element.querySelectorAll<HTMLElement>("button, a[href], select, textarea, input:not([type=checkbox]):not([type=file])")]
      .filter((one) => one.checkVisibility()).map((one) => ({ box: one.getBoundingClientRect(), words: (one.getAttribute("aria-label") ?? one.textContent ?? "").trim() }))
      .filter(({ box }) => box.height < 43.5).map(({ box, words }) => `${words.slice(0, 50)} ${String(Math.round(box.width))}x${String(Math.round(box.height))}`));
    if (small.length > 0) process.stdout.write(`SMALL ${name}: ${small.join(", ")}\n`);
  }
  const said = (await page.locator("[role=alert]:visible, [role=status]:visible").allInnerTexts()).map((one) => one.trim()).filter(Boolean);
  if (said.length > 0) process.stdout.write(`WORDS ${name} ${String(width)}: ${said.join(" | ")}\n`);
}

for (const [width, height] of [[390, 844], [320, 568], [1440, 900]] as const) {
  test.describe(`together at ${String(width)}`, () => {
    test.use({ viewport: { width, height } });
    test.setTimeout(120_000);

    test("the night open, a request waiting, presses unsent", async ({ page, context }) => {
      const house = saturday(at(SATURDAY, "23:10"));
      await opens(context, page, house);
      await expect(page.locator(".dayboard-next")).toContainText("Chairs", SOON);
      await look(page, "t1-a-request-and-the-night", width, ".dayboard");
      await page.locator(`.night-line-item[data-night="${SATURDAY}"] .night-line`).click(SOON);
      const night = page.locator(".night-panel");
      await expect(night.getByRole("list", { name: /the night/iu }).first()).toBeVisible(SOON);
      house.cut = true;
      await night.getByRole("button", { name: "Something used" }).click();
      await night.getByLabel("What was used").fill("bottles of house red");
      await night.getByLabel("How many").fill("3");
      await night.getByRole("button", { name: "Add", exact: true }).click();
      await settles(page);
      await look(page, "t2-the-night-open-and-one-unsent", width, ".night-panel");
      await page.locator(".dayboard-next").getByRole("button").first().click();
      await settles(page);
      await look(page, "t3-the-request-taken-without-a-connection", width, ".dayboard");
    });

    test("sign out with every kind waiting", async ({ page, context }) => {
      const house = saturday(at(SUNDAY, "00:31"));
      await opens(context, page, house);
      await page.locator(`.night-line-item[data-night="${SATURDAY}"] .night-line`).click(SOON);
      const night = page.locator(".night-panel");
      await expect(night.getByRole("list", { name: /the night/iu }).first()).toBeVisible(SOON);
      house.cut = true;
      await night.getByRole("button", { name: "Something used" }).click();
      await night.getByLabel("What was used").fill("bottles of house red");
      await night.getByRole("button", { name: "Add", exact: true }).click();
      await settles(page);
      await page.evaluate(async ({ venueId, now, sheets, event }) => {
        const queue = await import(/* @vite-ignore */ "/src/lib/progress-sync-queue.ts" as string) as { enqueueProgress: (...all: unknown[]) => Promise<unknown> };
        const kept = await import(/* @vite-ignore */ "/src/lib/kept-work.ts" as string) as { signedAs: (venue: string) => unknown };
        const ago = (hours: number): string => new Date(now - hours * 3_600_000).toISOString();
        const me = kept.signedAs(venueId);
        const press = (sheet: number, row: string, hours: number): Promise<unknown> => queue.enqueueProgress(sheets[sheet], row, true, event, me, { tappedAt: ago(hours), quantity: 12, sheetReadAt: ago(hours + 0.1), countsOn: event });
        await press(0, "furniture|Centre|6ft Round Table|0", 1);
        await press(0, "furniture|Centre|Banquet Chair|1", 1);
        await press(1, "furniture|North wall|6ft Trestle Table|0", 15);
        await press(1, "furniture|North wall|Lectern|0", 15.2);
        await press(2, "furniture|Saloon|Poseur table with a white stretch cloth|0", 30);
      }, { venueId: HALL, now: Date.parse(house.now), sheets: [uuid(601), uuid(602), uuid(603)], event: uuid(701) });
      if (width < 760) await page.evaluate(() => { window.scrollTo(0, 0); });
      await page.getByRole("button", { name: "Account: Elaine Kerr" }).click();
      await page.locator(".dashboard-layout-signout").click();
      const asks = page.getByRole("dialog", { name: "Sign out with work not sent yet?" });
      await expect(asks).toBeVisible(SOON);
      await look(page, "t4-sign-out-with-all-kinds", width, '[role="dialog"]');
      await asks.getByRole("button", { name: "Sign out", exact: true }).scrollIntoViewIfNeeded();
      await expect.soft(asks.getByRole("button", { name: "Sign out", exact: true }), "the last button can be reached").toBeInViewport({ ratio: 1 });
      await look(page, "t5-sign-out-its-end", width, '[role="dialog"]');
      await asks.getByRole("heading").scrollIntoViewIfNeeded();
      await expect.soft(asks.getByRole("heading"), "the first words can be reached").toBeInViewport({ ratio: 1 });
      await asks.getByRole("button", { name: "Try sending now" }).click();
      await expect(asks).toContainText("Not everything could be sent just now.", { timeout: 25_000 });
      await look(page, "t6-sign-out-after-a-try", width, '[role="dialog"]');
    });
  });
}
