import { expect, test, type Page, type Route } from "@playwright/test";
import { ClientEventScheduleSchema, ClientHomeSchema, HallkeeperSheetV2Schema, type ClientEventSchedule, type ClientHome } from "@omnitwin/types";
import { withColours } from "./support/in-page.js";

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

// ---- A COPY, not this file's own -----------------------------------------------------------------------------------
// `unreadableText` as T-1087 mends it (packages/web/e2e/support/readability.ts there): it knows a sheet that is drawn by a
// `::before`, and waits for what is still changing. Until that is on master the tree's own calls the words on such a sheet
// unreadable. Copied whole, and to be put back to the import once it is.
async function settled(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const ending = (): Animation[] => document.getAnimations().filter((animation) =>
      animation.playState === "running" && animation.timeline === document.timeline && animation.effect?.getComputedTiming().endTime !== Infinity);
    for (let under = ending(); under.length > 0; under = ending()) await Promise.allSettled(under.map((animation) => animation.finished));
  });
}

async function unreadableText(page: Page, scope: string, state: string): Promise<string[]> {
  await settled(page);
  return withColours(page, (readColour, { scope, state }) => {
    const parse = (value: string): number[] => {
      const { r, g, b, a } = readColour(value);
      return [r, g, b, a];
    };
    const over = (top: number[], under: number[]): number[] => {
      const alpha = top[3] ?? 1;
      return [0, 1, 2].map((index) => (top[index] ?? 0) * alpha + (under[index] ?? 0) * (1 - alpha)).concat(1);
    };
    const linear = (channel: number): number => {
      const value = channel / 255;
      return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    };
    const luminance = (colour: number[]): number =>
      0.2126 * linear(colour[0] ?? 0) + 0.7152 * linear(colour[1] ?? 0) + 0.0722 * linear(colour[2] ?? 0);
    // A desk's sheet is drawn so: a ::before under everything in the sheet and over the sheet's own ground. It counts only
    // where it covers the whole of a node that keeps it to itself; anywhere else what it lies behind is not known here.
    const sheetOf = (node: Element, style: CSSStyleDeclaration): string => {
      const sheet = getComputedStyle(node, "::before");
      const covers = sheet.position === "absolute" && [sheet.top, sheet.right, sheet.bottom, sheet.left].every((inset) => Number.parseFloat(inset) === 0);
      const under = Number(sheet.zIndex) < 0 && style.isolation === "isolate" && style.position !== "static";
      return sheet.content !== "none" && covers && under && Number(sheet.opacity) === 1 ? sheet.backgroundColor : "transparent";
    };
    const behind = (element: Element): number[] => {
      const layers: number[][] = [];
      for (let node: Element | null = element; node !== null; node = node.parentElement) {
        const style = getComputedStyle(node);
        for (const background of [parse(sheetOf(node, style)), parse(style.backgroundColor)]) {
          if ((background[3] ?? 0) > 0) layers.push(background);
          if ((background[3] ?? 0) >= 1) return layers.reverse().reduce((under, layer) => over(layer, under), [255, 255, 255, 1]);
        }
      }
      return layers.reverse().reduce((under, layer) => over(layer, under), [255, 255, 255, 1]);
    };
    const opacity = (element: Element): number => {
      let product = 1;
      for (let node: Element | null = element; node !== null; node = node.parentElement) product *= Number(getComputedStyle(node).opacity);
      return product;
    };
    const found: string[] = [];
    const seen = new Set<Element>();
    const root = document.querySelector(scope) ?? document.body;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const text = (node.textContent ?? "").trim();
      const element = node.parentElement;
      if (text.length === 0 || element === null || seen.has(element)) continue;
      seen.add(element);
      const style = getComputedStyle(element);
      const box = element.getBoundingClientRect();
      if (box.width === 0 || box.height === 0 || style.visibility === "hidden" || opacity(element) === 0) continue;
      if (element.closest("[aria-hidden='true'], option, select") !== null) continue;
      const background = behind(element);
      const ink = parse(style.color);
      const colour = over([ink[0] ?? 0, ink[1] ?? 0, ink[2] ?? 0, (ink[3] ?? 1) * opacity(element)], background);
      const lighter = Math.max(luminance(colour), luminance(background));
      const darker = Math.min(luminance(colour), luminance(background));
      const ratio = (lighter + 0.05) / (darker + 0.05);
      const px = Number.parseFloat(style.fontSize);
      const large = px >= 24 || (px >= 18.66 && Number(style.fontWeight) >= 700);
      if (px < 12 || ratio < (large ? 3 : 4.5)) {
        found.push(`${state}: ${element.tagName.toLowerCase()}.${[...element.classList].join(".")} "${text.slice(0, 40)}" ${String(px)}px ${ratio.toFixed(2)}:1`);
      }
    }
    return found;
  }, { scope, state });
}
// ---- The end of the copy --------------------------------------------------------------------------------------------

// Pictures of a client's own pages once the venue lets them in to an event by their address (T-NNN): "Your events" with one
// waiting, with several, with nothing, while the invitations cannot be checked and for a work account; the event's page
// let in, not let in, not checked, for a work account and taken off while it is open; both pages while they wait; and the
// setup sheet of a plan whose event its owner is not let in to. At 390 and 1440.
//
// To run it: put this file beside the browser stories (packages/web/e2e/), run that one file, and take it out again.
// LAB_OUT names the folder the pictures go to. The API is stood in for before transport. Every name is made up.
const OUT = process.env["LAB_OUT"] ?? "test-results";
const API = "http://localhost:3001";
const uuid = (n: number): string => `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [VENUE, HALL, SALOON, BOOKING, MORAG, SHEET] = [uuid(2), uuid(10), uuid(11), uuid(20), uuid(901), uuid(401)];
const [WEDDING, LUNCH, EARLIER] = [uuid(301), uuid(302), uuid(303)];
/** 13:00 in Glasgow on Saturday 3 October 2026. */
const NOW = new Date("2026-10-03T12:00:00.000Z");
const at = (day: string, hhmm: string, zone = "+01:00"): string => new Date(`${day}T${hhmm}:00.000${zone}`).toISOString();
const TRADES = { id: VENUE, name: "Trades Hall Glasgow", timezone: "Europe/London" };
const NOT_THIS_ACCOUNT = "This event is not linked to the account you are signed in with. If the venue invited you, sign in with the address it wrote to.";

const json = (route: Route, data: unknown, status = 200): Promise<void> => route.fulfill({ status, json: { data } });

const EVENTS: ClientHome["events"] = [
  { id: EARLIER, name: "Sinclair engagement drinks", eventType: "drinks reception", startsAt: at("2026-06-12", "18:00"), endsAt: at("2026-06-12", "22:00"), guestCount: 60, venue: TRADES, layoutCount: 0 },
  { id: WEDDING, name: "Sinclair wedding", eventType: "wedding", startsAt: at("2027-05-14", "14:00"), endsAt: at("2027-05-15", "00:30"), guestCount: 120, venue: TRADES, layoutCount: 1 },
  { id: LUNCH, name: "Sinclair family lunch", eventType: "lunch", startsAt: at("2027-05-15", "12:30"), endsAt: at("2027-05-15", "15:00"), guestCount: 40, venue: TRADES, layoutCount: 0 },
];
const PLANS: ClientHome["plans"] = [
  { id: SHEET, name: "Dinner for 120", updatedAt: at("2026-09-28", "20:10"), space: { id: HALL, name: "Grand Hall" }, venue: { id: VENUE, name: TRADES.name }, eventId: WEDDING },
];
const home = (events: ClientHome["events"], plans: ClientHome["plans"]): ClientHome => ClientHomeSchema.parse({ events, plans, planTotal: plans.length });
const NOTHING = home([], []);
/** Let in to her wedding, with no plan of her own: what somebody sees who has signed and paid, and never drew a room. */
const ONE = home(EVENTS.filter((event) => event.id === WEDDING).map((event) => ({ ...event, layoutCount: 0 })), []);
const ALL = home(EVENTS, PLANS);

const schedule = (over: Partial<ClientEventSchedule> = {}): ClientEventSchedule => ClientEventScheduleSchema.parse({
  event: { id: WEDDING, venueId: VENUE, name: "Sinclair wedding", eventType: "wedding", status: "in_planning", startsAt: at("2027-05-14", "14:00"), endsAt: at("2027-05-15", "00:30"), guestCount: 120 },
  venue: TRADES, scheduleState: "working", layouts: [], phases: [
    { id: uuid(31), name: "Ceremony", startsAt: at("2027-05-14", "14:30"), durationMinutes: 45, space: { id: HALL, name: "Grand Hall" } },
    { id: uuid(32), name: "Drinks and photographs", startsAt: at("2027-05-14", "15:15"), durationMinutes: 105, space: { id: SALOON, name: "Saloon" } },
    { id: uuid(33), name: "Dinner and speeches", startsAt: at("2027-05-14", "17:00"), durationMinutes: 150, space: { id: HALL, name: "Grand Hall" } },
    { id: uuid(34), name: "Dancing", startsAt: at("2027-05-14", "20:00"), durationMinutes: 270, space: { id: HALL, name: "Grand Hall" } },
  ],
  slots: [
    { bookingId: BOOKING, kind: "ink", title: "Sinclair wedding", space: { id: HALL, name: "Grand Hall" }, startsAt: at("2027-05-14", "14:00"), endsAt: at("2027-05-15", "00:30") },
    { bookingId: uuid(21), kind: "ink", title: "Sinclair wedding", space: { id: SALOON, name: "Saloon" }, startsAt: at("2027-05-14", "13:00"), endsAt: at("2027-05-14", "17:00") },
  ],
  ...over,
});

/** What the venue wrote to her about the event as a whole. */
const SAID = {
  eventId: WEDDING, cursor: 1, serverNowMs: NOW.getTime(),
  threads: [{
    id: uuid(501), venueId: VENUE, audience: "client-facing", subject: "event", bookingId: null, eventId: WEDDING, requestId: null, subjectUserId: null,
    title: "Your deposit", createdByUserId: uuid(902), messageCount: 1, lastMessageAt: at("2026-10-01", "10:00"), lastCursor: 1, createdAt: at("2026-10-01", "10:00"),
  }],
  messages: [{
    id: uuid(502), threadId: uuid(501), cursor: 1, kind: "text", body: "We have sent your deposit back today. It can take five working days to reach you.",
    authorUserId: uuid(902), authorName: "Fiona Baird", authorRole: "staff", createdAt: at("2026-10-01", "10:00"), receipts: [],
  }],
};
type Taking = "nothing new" | "work account" | "no answer" | "down";
interface House { taking: Taking; home: ClientHome | "held"; schedule: ClientEventSchedule | "refused" | "held"; takenOff: boolean; said: boolean }

async function open(page: Page, width: number, path: string, over: Partial<House> = {}, role = "client"): Promise<House> {
  const house: House = { taking: "nothing new", home: ALL, schedule: schedule(), takenOff: false, said: false, ...over };
  await page.setViewportSize({ width, height: width < 500 ? 844 : 900 });
  await page.clock.install({ time: NOW });
  await page.addInitScript((seeded) => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, configurable: true });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: seeded, configurable: true });
  }, { id: MORAG, name: "Anna Sinclair", role, venueId: role === "client" ? null : VENUE, email: "morag@look.example.test", platformRole: "none" });
  const refusal = (route: Route): Promise<void> => route.fulfill({ status: 403, json: { error: "This event is not linked to your account.", code: "FORBIDDEN" } });
  // The narrow ones after the wide one: the last that matches answers.
  await page.route(`${API}/**`, (route) => route.fulfill({ status: 404, json: { error: `Not mocked: ${new URL(route.request().url()).pathname}`, code: "NOT_FOUND" } }));
  await page.route(`${API}/me/event-invitations/take-up`, async (route) => {
    if (house.taking === "no answer") return;
    if (house.taking === "down") { await route.fulfill({ status: 503, json: { error: "Not now", code: "UNAVAILABLE" } }); return; }
    await json(route, { takenUp: 0, worksForAVenue: house.taking === "work account" });
  });
  await page.route(`${API}/client-home`, async (route) => { if (house.home !== "held") await json(route, house.home); });
  await page.route(`${API}/events/*/client-schedule**`, async (route) => {
    if (house.schedule === "held") return;
    if (house.schedule === "refused" || house.takenOff) { await route.fulfill({ status: 404, json: { error: "Event unavailable", code: "NOT_FOUND" } }); return; }
    await json(route, house.schedule);
  });
  await page.route(`${API}/events/*/conversation**`, (route) => (house.takenOff ? refusal(route) : json(route, house.said ? SAID : { eventId: WEDDING, threads: [], messages: [], cursor: 0, serverNowMs: NOW.getTime() })));
  await page.route(`${API}/events/*/requests`, (route) => (house.takenOff ? refusal(route) : json(route, [])));
  await page.goto(path);
  return house;
}

/** The page as a person has it before them, the whole of it, and what is too faint, too small or too wide there. */
async function look(page: Page, name: string, width: number, part: string): Promise<void> {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.screenshot({ path: `${OUT}/${name}-${String(width)}.png`, fullPage: true });
  expect.soft(await unreadableText(page, part, `${name} at ${String(width)}`), `${name} at ${String(width)}: every word can be read`).toEqual([]);
  if (width < 600) {
    const small = await page.locator(`${part} button:visible, ${part} input:visible, ${part} select:visible, ${part} a:visible`).evaluateAll((all) => all
      .map((one) => ({ what: (one.textContent ?? "").trim().slice(0, 40), height: Math.round(one.getBoundingClientRect().height) }))
      .filter((one) => one.height < 44));
    if (small.length > 0) process.stdout.write(`SMALL ${name} ${JSON.stringify(small)}\n`);
  }
  expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${name} at ${String(width)}: nothing runs off the side`).toBeLessThanOrEqual(1);
}

const HOME = ".client-home";
const EVENT_PAGE = ".client-event-page";
const PATH = `/events/${WEDDING}`;

for (const width of [390, 1440] as const) {
  test.describe(`a client's own pages at ${String(width)}`, () => {
    for (const [name, over, words] of [
      ["home-a-one-event", { home: ONE }, "1 event coming up."],
      ["home-b-several", { home: ALL }, "2 events coming up and 1 saved plan."],
      ["home-c-nothing", { home: NOTHING }, "No event is listed for your account."],
      ["home-d-not-checked-and-nothing", { home: NOTHING, taking: "down" }, "Whether the venue has invited you to an event could not be checked just now."],
      ["home-e-not-checked-with-events", { home: ALL, taking: "down" }, "Whether the venue has invited you to another event could not be checked just now."],
      ["home-f-work-account", { home: NOTHING, taking: "work account" }, "an invitation cannot be used with one"],
    ] as const) {
      test(name, async ({ page }) => {
        await open(page, width, "/events", over);
        await expect(page.getByText(words).first()).toBeVisible({ timeout: 20_000 });
        await look(page, name, width, HOME);
      });
    }

    test("home-g-waiting", async ({ page }) => {
      await open(page, width, "/events", { taking: "no answer", home: "held" });
      await expect(page.getByRole("heading", { name: "Your events" })).toBeVisible({ timeout: 20_000 });
      await expect(page.locator(HOME).getByRole("status").first()).toBeVisible();
      await look(page, "home-g-waiting", width, HOME);
      // Five seconds without an answer: the page reads what it can. Ten more, and it is still said to be at work.
      await page.clock.runFor(15_000);
      await look(page, "home-g-waiting-fifteen-seconds", width, HOME);
    });

    test("home-h-checked-again", async ({ page }) => {
      const house = await open(page, width, "/events", { home: NOTHING, taking: "down" });
      const again = page.getByRole("button", { name: "Check again" });
      await expect(again).toBeVisible({ timeout: 20_000 });
      expect((await again.boundingBox())?.height ?? 0, "a finger's height").toBeGreaterThanOrEqual(44);
      house.taking = "nothing new"; house.home = ONE;
      await again.focus();
      await page.keyboard.press("Enter");
      await expect(page.getByRole("link", { name: "Open your event" })).toBeVisible();
      process.stdout.write(`FOCUS after Check again at ${String(width)}: ${await page.evaluate(() => `${document.activeElement?.tagName ?? "none"} ${(document.activeElement?.textContent ?? "").slice(0, 40)}`)}\n`);
    });

    test("event-a-let-in", async ({ page }) => {
      await open(page, width, PATH);
      await expect(page.getByRole("heading", { name: "Sinclair wedding" })).toBeVisible({ timeout: 20_000 });
      await expect(page.getByRole("button", { name: "Ask for something" })).toBeVisible();
      await expect(page.getByText("None of your saved layouts is linked to this event.")).toBeVisible();
      await look(page, "event-a-let-in", width, EVENT_PAGE);
    });

    test("event-b-with-a-plan-of-theirs", async ({ page }) => {
      await open(page, width, PATH, { schedule: schedule({ layouts: [{ id: SHEET, name: "Dinner for 120", space: { id: HALL, name: "Grand Hall" } }] }) });
      await expect(page.getByRole("link", { name: /Dinner for 120/u })).toBeVisible({ timeout: 20_000 });
      await look(page, "event-b-with-a-plan-of-theirs", width, EVENT_PAGE);
await show(page, "client-event", width, null, 1100);
    });

    for (const [name, over, words, tryAgain] of [
      ["event-c-not-this-account", { schedule: "refused" }, NOT_THIS_ACCOUNT, true],
      ["event-d-not-checked", { schedule: "refused", taking: "down" }, "Whether the venue has invited you to this event could not be checked just now.", true],
      ["event-e-work-account", { schedule: "refused", taking: "work account" }, "an invitation cannot be used with one", false],
    ] as const) {
      test(name, async ({ page }) => {
        await open(page, width, PATH, over);
        await expect(page.getByRole("alert").filter({ hasText: words })).toBeVisible({ timeout: 20_000 });
        await expect(page.getByRole("button", { name: "Try again" })).toHaveCount(tryAgain ? 1 : 0);
        await look(page, name, width, EVENT_PAGE);
      });
    }

    test("event-f-a-colleague-of-the-house", async ({ page }) => {
      await open(page, width, PATH, { schedule: "refused" }, "staff");
      await expect(page.getByText("an invitation cannot be used with one")).toBeVisible({ timeout: 20_000 });
      await look(page, "event-f-a-colleague-of-the-house", width, EVENT_PAGE);
    });

    test("event-g-let-in-meanwhile", async ({ page }) => {
      const house = await open(page, width, PATH, { schedule: "refused" });
      const again = page.getByRole("button", { name: "Try again" });
      await expect(again).toBeVisible({ timeout: 20_000 });
      house.schedule = schedule();
      await again.focus();
      await page.keyboard.press("Enter");
      await expect(page.getByRole("heading", { name: "Sinclair wedding" })).toBeVisible();
      process.stdout.write(`FOCUS after Try again at ${String(width)}: ${await page.evaluate(() => `${document.activeElement?.tagName ?? "none"} ${(document.activeElement?.textContent ?? "").slice(0, 40)}`)}\n`);
    });

    test("event-h-taken-off-while-open", async ({ page }) => {
      const house = await open(page, width, PATH);
      await expect(page.getByRole("button", { name: "Ask for something" })).toBeVisible({ timeout: 20_000 });
      house.takenOff = true;
      await page.clock.runFor(6_000);
      await expect(page.getByText("This event is no longer linked to your account.")).toBeVisible();
      await expect(page.getByRole("heading", { name: "Sinclair wedding" })).toHaveCount(0);
      await expect(page.getByText("Grand Hall")).toHaveCount(0);
      await look(page, "event-h-taken-off-while-open", width, EVENT_PAGE);
    });

    for (const [name, said, role] of [["event-j-not-going-ahead", false, "client"], ["event-k-not-going-ahead-with-words", true, "client"], ["event-l-not-going-ahead-a-colleague", true, "staff"]] as const) {
      test(name, async ({ page }) => {
        await open(page, width, PATH, { said, schedule: schedule({
          event: { ...schedule().event, status: "cancelled" }, layouts: [{ id: SHEET, name: "Dinner for 120", space: { id: HALL, name: "Grand Hall" } }],
        }) }, role);
        await expect(page.getByText("The venue has this event down as not going ahead.")).toBeVisible({ timeout: 20_000 });
        if (said) await expect(page.getByText("We have sent your deposit back today.")).toBeVisible();
        await expect(page.getByRole("button", { name: "Ask for something" })).toHaveCount(0);
        if (!said) await show(page, "client-not-going-ahead", width, null, 900);
        await look(page, name, width, EVENT_PAGE);
      });
    }

    test("event-i-waiting", async ({ page }) => {
      await open(page, width, PATH, { taking: "no answer", schedule: "held" });
      await expect(page.getByText("Opening your event schedule…")).toBeVisible({ timeout: 20_000 });
      await look(page, "event-i-waiting", width, EVENT_PAGE);
      await page.clock.runFor(15_000);
      await look(page, "event-i-waiting-fifteen-seconds", width, EVENT_PAGE);
    });

    test("sheet-the-venue-has-the-hours", async ({ page }) => {
      const sheet = HallkeeperSheetV2Schema.parse({
        venue: { name: "Trades Hall Glasgow", address: "85 Glassford Street", logoUrl: null, timezone: "Europe/London" },
        space: { name: "Grand Hall", widthM: 21, lengthM: 10, heightM: 7 },
        config: { id: SHEET, name: "Dinner for 120", layoutStyle: "dinner-banquet", guestCount: 120 },
        timing: null, hoursWithVenue: true, instructions: null, diagramUrl: null, approval: null,
        phases: [{ phase: "furniture", zones: [{ zone: "Centre", rows: [
          { key: "furniture|Centre|6ft Round Table|0", name: "6ft Round Table", category: "table", qty: 12, afterDepth: 0, isAccessory: false, notes: "" },
        ] }] }],
        totals: { entries: [], totalRows: 1, totalItems: 12 },
        webViewUrl: `http://localhost:5173/hallkeeper/${SHEET}`, generatedAt: NOW.toISOString(),
      });
      // The page itself opens to a venue's own people alone: here to a colleague of another venue who once planned this room.
      await open(page, width, "/events", { home: ALL }, "hallkeeper");
      await page.route(`${API}/hallkeeper/${SHEET}/v2**`, (route) => json(route, sheet));
      await page.route(`${API}/hallkeeper/${SHEET}/progress**`, (route) => json(route, { configId: SHEET, eventId: null, linkedEvents: 0, checked: {} }));
      await page.goto(`/hallkeeper/${SHEET}`);
      await expect(page.getByText("Ask the venue for the hours").first()).toBeVisible({ timeout: 30_000 });
      await expect(page.getByText("Not in the Diary yet")).toHaveCount(0);
      await look(page, "sheet-the-venue-has-the-hours", width, ".hkf-app");
    });
  });
}
