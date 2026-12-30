import { expect, test, type Page, type Route } from "@playwright/test";
import {
  CalendarResponseSchema,
  BuildingChecksDaySchema,
  EventPhaseGraphSchema,
  HallkeeperSheetSummarySchema,
  NightSchema,
  NotesPageSchema,
  OPERATING_SETTINGS_DEFAULTS,
  ClientEventScheduleSchema,
  MessageSchema,
  ThreadSchema,
  VenueRequestSchema,
  type Message,
  type RequestsWaiting,
  type ReplyAlarm,
  type Thread,
  type VenueRequest,
} from "@omnitwin/types";
import type { Enquiry } from "../src/api/enquiries.js";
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
    // A picture of a part taller than the window catches the hidden link of the page's head in its middle.
    await page.addStyleTag({ content: ".dashboard-layout-skip:not(:focus) { visibility: hidden !important; }" });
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

// Pictures of a client's request being answered (T-1117): the first screen's line, the request's card on the Day Board
// (nobody turned to it, turned to, typed, on its way, with no answer, refused, already finished, written under since, asked
// by a client who cannot read the answer), the form for one that was phoned in, the wall, and the client's page with an
// answer and a reply. At 390, 1024 and 1440, and the card opened from the first screen on two small phones.
//
// To run it: put this file beside the browser stories (packages/web/e2e/), run that one file with the project the other
// looks use, and take it out again. LAB_OUT names the folder the pictures go to. The API is stood in for before
// transport; nothing here reaches a server but the page's own. Every name is made up.
const OUT = process.env["LAB_OUT"] ?? "test-results";
const API = "http://localhost:3001";
const VENUE = "20000000-0000-4000-8000-000000000002";
const HALL = { id: "30000000-0000-4000-8000-000000000001", name: "Grand Hall", slug: "grand-hall" };
const BOOKING = "50000000-0000-4000-8000-000000000002";
const EVENT = "60000000-0000-4000-8000-000000000001";
const CONFIGURATION = "70000000-0000-4000-8000-000000000001";
const REQUEST = "90000000-0000-4000-8000-000000000001";
const PHONED = "90000000-0000-4000-8000-000000000002";
const THREAD = "a0000000-0000-4000-8000-000000000001";
const PHONED_THREAD = "a0000000-0000-4000-8000-000000000002";
const ELAINE = "e0000000-0000-4000-8000-000000000001";
const MORAG = "e0000000-0000-4000-8000-000000000002";
/** 13:00 in Glasgow on Saturday 3 October 2026. */
const NOW = new Date("2026-10-03T12:00:00.000Z");
const at = (hhmm: string, day = "2026-10-03"): string => new Date(`${day}T${hhmm}:00.000+01:00`).toISOString();
const WORDS = "Ten more are along the east wall. They are the plain ones: the gilt ones are out tonight.";
const WIDTHS = [390, 1024, 1440] as const;

const json = (route: Route, data: unknown, status = 200): Promise<void> => route.fulfill({ status, json: { data } });

function request(over: Partial<VenueRequest> = {}): VenueRequest {
  return VenueRequestSchema.parse({
    id: REQUEST, venueId: VENUE, bookingId: BOOKING, eventId: EVENT, roomId: HALL.id, roomName: HALL.name,
    kind: "chairs", quantity: 10, urgency: "soon", detail: "Ten more for the top table, please.",
    requestedByUserId: MORAG, requestedByName: "Morag Sinclair", requestedByRole: "client",
    audienceRoles: ["admin", "manager", "staff", "hallkeeper"], ownerUserId: null, ownerName: null, state: "sent",
    outcome: null, outcomeNote: null, escalationDueAt: null, escalatedAt: null, acknowledgedAt: null, acceptedAt: null,
    resolvedAt: null, threadId: THREAD, threadAudience: "client-facing", handoverToUserId: null, handoverToName: null, handedOverAt: null,
    underwayAt: null, reopenedAt: null, createdAt: at("12:52"), roundStartedAt: at("12:52"), updatedAt: at("12:52"), ...over,
  });
}
const FINISHED = request({
  state: "resolved", outcome: "done", outcomeNote: WORDS, ownerUserId: ELAINE, ownerName: "Ross Hay", resolvedAt: at("12:58"), updatedAt: at("12:58"),
});
/** Finished, and she has written under it since: nobody at the venue has opened that. */
const TWO_ARE_BROKEN = "Two of them are broken, and the speeches are in ten minutes. Could somebody bring two more to the top table?";
const WROTE = { messageId: "b0000000-0000-4000-8000-000000000006", by: "Morag Sinclair", words: TWO_ARE_BROKEN, count: 1, at: at("12:59") };
const WRITTEN_UNDER = request({ ...FINISHED, clientWrote: WROTE });
const PHONED_IN = request({
  id: PHONED, threadId: PHONED_THREAD, kind: "refreshments", quantity: 6, detail: "Water on the top table before the speeches.",
  createdAt: at("12:55"), roundStartedAt: at("12:55"), updatedAt: at("12:55"),
});

function thread(over: Partial<Thread> & Pick<Thread, "id" | "requestId" | "title">): Thread {
  return ThreadSchema.parse({
    venueId: VENUE, bookingId: BOOKING, eventId: EVENT, audience: "client-facing", subject: "request", subjectUserId: null,
    createdByUserId: MORAG, messageCount: 2, lastMessageAt: at("12:54"), lastCursor: 2, createdAt: at("12:52"), ...over,
  });
}
const THREADS: readonly Thread[] = [
  thread({ id: THREAD, requestId: REQUEST, title: "Chairs × 10 · Grand Hall" }),
  thread({ id: PHONED_THREAD, requestId: PHONED, title: "Refreshments × 6 · Grand Hall", createdByUserId: ELAINE, messageCount: 1, lastCursor: 3 }),
];
const MESSAGE_IDS = "b0000000-0000-4000-8000-0000000000";
function message(cursor: number, over: Partial<Message> & Pick<Message, "body">): Message {
  return MessageSchema.parse({
    id: `${MESSAGE_IDS}${String(cursor).padStart(2, "0")}`, threadId: THREAD, cursor, kind: "text",
    authorUserId: MORAG, authorName: "Morag Sinclair", authorRole: "client", createdAt: at("12:54"), receipts: [], ...over,
  });
}
const ASKED: readonly Message[] = [
  message(1, { kind: "request", body: "Chairs × 10 · Soon\nTen more for the top table, please.", createdAt: at("12:52") }),
  message(2, { body: "Could they be the gilt ones, to match the rest?" }),
];
const SINCE = message(6, { body: TWO_ARE_BROKEN, createdAt: at("12:59") });
const PHONED_ASK = message(3, {
  threadId: PHONED_THREAD, kind: "request", authorUserId: ELAINE, authorName: "Ross Hay", authorRole: "hallkeeper",
  body: "Asked by phone.\nRefreshments × 6 · Soon\nWater on the top table before the speeches.", createdAt: at("12:55"),
});

const DAY = CalendarResponseSchema.parse({
  venueId: VENUE,
  range: { from: at("00:00"), to: at("00:00", "2026-10-04") },
  rooms: [{ id: HALL.id, name: HALL.name, slug: HALL.slug, sortOrder: 0 }],
  entries: [{
    entryType: "booking", id: BOOKING, spaceId: HALL.id, kind: "ink", status: "active", state: "ink", title: "Sinclair dinner",
    eventType: "dinner", startsAt: at("13:05"), endsAt: at("16:00"), rank: null, jointFlag: false, decisionAt: null,
    ownerUserId: null, nextAction: null, nextActionDueAt: null, eventId: EVENT, seriesId: null, guestCount: 120,
  }],
  conflicts: {
    conflicts: [],
    checks: {
      inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" },
      turnaround: { status: "checked", uncoveredPairCount: 0, detail: "All gaps covered." },
    },
  },
});
const VENUE_READ = {
  id: VENUE, name: "Trades Hall Glasgow", slug: "trades-hall-glasgow", address: "85 Glassford Street",
  logoUrl: null, brandColour: null, timezone: "Europe/London", spaces: [],
};

interface Person { readonly id: string; readonly name: string; readonly role: string; readonly venueId: string | null }
async function signedIn(page: Page, person: Person): Promise<void> {
  await page.addInitScript((seeded) => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, configurable: true });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: seeded, configurable: true });
  }, { ...person, email: `${person.role}@look.example.test`, platformRole: "none" });
}

/** The place as a person has it before them, the whole part it stands in, and what is too faint, too small or too wide there. */
async function look(page: Page, name: string, width: number, part: string, before?: string): Promise<void> {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.locator(before ?? part).first().evaluate((element) => { element.scrollIntoView({ block: "center", behavior: "instant" }); });
  await page.evaluate(() => Promise.all(document.getAnimations()
    .filter((one) => one.effect?.getComputedTiming().endTime !== Infinity).map((one) => one.finished.catch(() => undefined))).then(() => undefined));
  await page.screenshot({ path: `${OUT}/${name}-${String(width)}.png` });
  await page.locator(part).first().screenshot({ path: `${OUT}/${name}-${String(width)}-part.png` });
  expect.soft(await unreadableText(page, part, `${name} at ${String(width)}`), `${name} at ${String(width)}: every word can be read`).toEqual([]);
  if (width < 600) {
    const small = await page.locator(`${part} button:visible, ${part} input:visible, ${part} textarea:visible, ${part} a:visible`).evaluateAll((all) => all
      .map((one) => ({ what: (one.textContent ?? "").trim().slice(0, 40) || one.tagName, height: Math.round(one.getBoundingClientRect().height) }))
      .filter((one) => one.height < 44));
    if (small.length > 0) console.log(`SMALL ${name} ${JSON.stringify(small)}`);
  }
  expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${name} at ${String(width)}: nothing runs off the side`).toBeLessThanOrEqual(1);
}

// ---- The first screen after signing in -----------------------------------------------------------------------------
const HOUR = 3_600_000;
const ENQUIRY: Enquiry = {
  id: "00000000-0000-4000-8000-000000009303", venueId: VENUE, spaceId: HALL.id, configurationId: null, userId: null,
  guestEmail: "callum@first.example.test", guestPhone: null, guestName: null, state: "submitted", name: "Callum Weir",
  email: "callum@first.example.test", preferredDate: "2027-06-04", eventType: "wedding", estimatedGuests: 120,
  message: "We loved the Grand Hall. Is 4 June free?", source: "website", roomChosen: true,
  createdAt: new Date(NOW.getTime() - 3 * HOUR).toISOString(), updatedAt: new Date(NOW.getTime() - 3 * HOUR).toISOString(),
};

async function firstScreen(page: Page, width: number, waiting: RequestsWaiting, deposits: number): Promise<void> {
  await page.setViewportSize({ width, height: width < 500 ? 844 : 900 });
  await signedIn(page, { id: "00000000-0000-4000-8000-000000009391", name: "Sorcha Reid", role: "manager", venueId: VENUE });
  await page.route(`${API}/**`, async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/requests/waiting") await json(route, waiting);
    else if (pathname === "/proposals/desk") await route.fulfill({ json: { data: [], meta: { total: 0 }, statusCounts: {}, depositsToCome: deposits } });
    else if (pathname === "/enquiries/reply-alarm") {
      await json(route, { thresholdHours: 24, asOf: NOW.toISOString(), overdue: 0, longest: null, enquiries: [], nextDueAt: null } satisfies ReplyAlarm);
    } else if (pathname === "/enquiries") await route.fulfill({ json: { data: [ENQUIRY], meta: { total: ((({ submitted: 1, under_review: 2, approved: 14, rejected: 4, withdrawn: 1 }) as Record<string, number>)[new URL(route.request().url()).searchParams.get("status") ?? ""] ?? 22), limit: 20, offset: 0, order: "created_desc" } } });
    else if (pathname === `/venues/${VENUE}` || pathname === "/venues") {
      const venue = { ...VENUE_READ, spaces: [{ ...HALL, venueId: VENUE, widthM: "21", lengthM: "10.5", heightM: "7", floorPlanOutline: [], sortOrder: 0 }] };
      await json(route, pathname === "/venues" ? [venue] : venue);
    } else if (pathname === "/notifications/unread-count") await json(route, { unread: 0 });
    else if (pathname.startsWith("/notifications")) await json(route, []);
    else await route.fulfill({ status: 404, json: { error: `Not mocked: ${pathname}` } });
  });
  await page.clock.setFixedTime(NOW);
  await page.goto("/dashboard");
  await expect(page.getByRole("button", { name: /^Callum Weir,/u })).toBeVisible({ timeout: 20_000 });
}

for (const width of WIDTHS) {
  test.describe(`a client's request at ${String(width)}`, () => {
    for (const [name, waiting, deposits, words] of [
      ["first-one", 1, 0, "1 request waiting"], ["first-twelve-with-deposits", 12, 3, "12 requests waiting"], ["first-none", 0, 3, null],
    ] as const) {
      test(name, async ({ page }) => {
        await firstScreen(page, width, { count: waiting, wrote: null }, deposits);
        const line = page.getByTestId("requests-waiting");
        if (words === null) {
          await expect(page.getByTestId("deposits-not-on-record")).toBeVisible();
          await expect(line).toHaveCount(0);
        } else {
          await expect(line).toHaveText(words);
          await expect(line).toHaveAttribute("href", "/hallkeeper/today?request=first");
          // A finger's height, and nothing of it under a neighbour.
          expect((await line.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
          await line.focus();
        }
        await look(page, name, width, ".enq-head");
      });
    }

    test("first-client-wrote", async ({ page }) => {
      const { by, count, at: since } = WROTE, words = "Could they be the gilt ones, to match the rest?";
      await firstScreen(page, width, { count: 2, wrote: { requestId: REQUEST, about: "Chairs × 10 · Grand Hall", finished: false, by, words, count, at: since } }, 1);
      const line = page.getByTestId("client-wrote");
      await expect(line).toHaveAttribute("href", `/hallkeeper/today?request=${REQUEST}`);
      await expect(page.getByTestId("requests-waiting")).toHaveText("2 requests waiting");
      expect((await line.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
      await look(page, "first-client-wrote", width, ".enq-head");
await show(page, "request-first", width, null, 900);
        const room = await page.evaluate(() => {
          const of = (one: Element | null | undefined): DOMRect => { const range = document.createRange(); range.selectNodeContents(one ?? document.body); return range.getBoundingClientRect(); };
          const line = [...document.querySelectorAll(".enq-waits a")].map((one) => of(one)), top = Math.min(...line.map((one) => one.top)), bottom = Math.max(...[...document.querySelectorAll(".enq-waits a")].map((one) => Math.min(of(one).bottom, ...[one, ...one.querySelectorAll("*")].filter((box) => getComputedStyle(box).overflowY !== "visible").map((box) => box.getBoundingClientRect().bottom))));
          return { title: top - (document.querySelector(".enq-head h1")?.getBoundingClientRect().bottom ?? 0), button: top - (document.querySelector(".enq-head__log")?.getBoundingClientRect().bottom ?? 0), sentence: of(document.querySelector(".enq-summary p")).top - bottom };
        });
        console.log("ROOM " + String(width) + " " + JSON.stringify(room));
        expect.soft(Math.min(room.title, room.button, room.sentence), "the line of waiting things stands clear").toBeGreaterThan(9);
    });

    // ---- The Day Board ---------------------------------------------------------------------------------------------
    type Answer = "held" | "no-signal" | "refused";
    async function board(page: Page, path: string, answer: Answer = "held", read: VenueRequest = request(), size: { readonly width: number; readonly height: number } = { width, height: width < 500 ? 844 : 1000 }): Promise<void> {
      const open = read.state !== "resolved" ? [read, PHONED_IN] : read.clientWrote === undefined ? [PHONED_IN] : [read];
      const asked = read.clientWrote === undefined ? ASKED : [...ASKED, SINCE];
      let listed: readonly VenueRequest[] = open;
      await page.setViewportSize(size);
      await page.clock.setFixedTime(NOW);
      await signedIn(page, { id: ELAINE, name: "Ross Hay", role: "hallkeeper", venueId: VENUE });
      // The narrow ones after the wide one: the last that matches answers.
      await page.route(`${API}/**`, (route) => route.fulfill({ status: 404, json: { error: `Not mocked: ${new URL(route.request().url()).pathname}` } }));
      await page.route(`${API}/calendar?**`, (route) => json(route, DAY));
      await page.route(`${API}/venues/${VENUE}`, (route) => json(route, VENUE_READ));
      await page.route(`${API}/notifications**`, (route) => json(route, []));
      await page.route(`${API}/notifications/unread-count**`, (route) => json(route, { unread: 0 }));
      await page.route(`${API}/venues/${VENUE}/requests?**`, (route) => json(route, listed));
      await page.route(`${API}/venues/${VENUE}/requests/clients?**`, (route) => json(route, [{ id: MORAG, name: "Morag Sinclair" }]));
      await page.route(`${API}/venues/${VENUE}/threads?**`, (route) => json(route, THREADS));
await page.addInitScript(() => { Object.defineProperty(Notification, "permission", { get: () => "default", configurable: true }); });
      await page.route(`${API}/venues/${VENUE}`, (route) => json(route, { ...VENUE_READ, spaces: [{ ...HALL, venueId: VENUE, widthM: "21", lengthM: "10", heightM: "7", floorPlanOutline: [] }] }));
      await page.route(`${API}/events/awaiting-acknowledgement?**`, (route) => json(route, []));
      await page.route(`${API}/venues/${VENUE}/supplier-arrivals?**`, (route) => json(route, []));
      await page.route(`${API}/venues/${VENUE}/observations?**`, (route) => json(route, []));
      await page.route(`${API}/venues/${VENUE}/operating-settings`, (route) => json(route, OPERATING_SETTINGS_DEFAULTS));
      await page.route(`${API}/venues/${VENUE}/building-checks?**`, (route) => json(route, BuildingChecksDaySchema.parse({ day: new URL(route.request().url()).searchParams.get("day"), opening: [], lockup: [] })));
      await page.route(`${API}/venues/${VENUE}/notes?**`, (route) => json(route, NotesPageSchema.parse({ notes: [], older: null })));
      await page.route(`${API}/venues/${VENUE}/nights/*`, (route) => json(route, NightSchema.parse({
        day: new URL(route.request().url()).pathname.split("/").at(-1), standing: "open", lockup: { ticked: 0, of: 0 }, suppliersStillIn: 0, lastGuest: null, items: [], close: null, review: null, figuresShown: false, currency: "GBP",
        rooms: [{ bookingId: BOOKING, spaceId: HALL.id, spaceName: HALL.name, title: "Sinclair dinner", startsAt: at("13:05"), endsAt: at("16:00"), doneAt: null, cleanedAt: null, eventEndedAt: null }],
      })));
      await page.route(`${API}/events/${EVENT}/phase-graph?**`, (route) => json(route, EventPhaseGraphSchema.parse({
        event: { id: EVENT, venueId: VENUE, createdBy: null, name: "Sinclair dinner", eventType: "dinner", status: "ready_for_ops", startsAt: at("13:05"), endsAt: at("16:00"), guestCount: 120, clientName: null, notes: null, createdAt: at("09:00"), updatedAt: at("09:00") },
        phases: [], scenarios: [], layoutVariants: [], phaseLayoutSnapshots: [],
        configurationLinks: [{ id: "80000000-0000-4000-8000-000000000001", eventId: EVENT, configurationId: CONFIGURATION, layoutVariantId: null, linkType: "source_configuration", createdAt: at("09:00") }],
      })));
      await page.route(`${API}/configurations/summaries?**`, (route) => json(route, [{ id: CONFIGURATION, name: "Dinner for 120", spaceId: HALL.id, venueId: VENUE }]));
      await page.route(`${API}/hallkeeper/${CONFIGURATION}/summary**`, (route) => json(route, HallkeeperSheetSummarySchema.parse({ configId: CONFIGURATION, readyBy: at("12:45"), eventStart: at("13:05"), total: 43, checked: 43 })));
      await page.routeWebSocket(`${API.replace(/^http/u, "ws")}/ws/diary`, (ws) => { ws.onMessage((raw) => { if (String(raw).includes('"auth"')) ws.send(JSON.stringify({ type: "hello", venueId: VENUE, presence: [] })); }); });
      await page.route(`${API}/threads/*/messages?**`, (route) => {
        const phoned = route.request().url().includes(PHONED_THREAD);
        const after = Number(new URL(route.request().url()).searchParams.get("after") ?? "0");
        const messages = (phoned ? [PHONED_ASK] : asked).filter((one) => one.cursor > after);
        return json(route, { thread: THREADS[phoned ? 1 : 0], messages, cursor: messages.at(-1)?.cursor ?? after, serverNowMs: NOW.getTime() });
      });
      await page.route(`${API}/messages/*/receipt`, (route) => json(route, {
        messageId: `${MESSAGE_IDS}02`, recipientUserId: ELAINE, recipientName: "Ross Hay", deliveredAt: at("13:00"), readAt: at("13:00"), acknowledgedAt: null,
      }));
      await page.route(`${API}/requests/${REQUEST}`, async (route) => {
        if (route.request().method() === "GET") { await json(route, { ...read, bookingStartsAt: at("13:05") }); return; }
        // Held for as long as the page lives: this is how it looks on its way.
        if (answer === "held") return;
        if (answer === "no-signal") { await route.abort("internetdisconnected"); return; }
        listed = [request({ state: "accepted", ownerUserId: "e0000000-0000-4000-8000-000000000004", ownerName: "Graham Bell", acceptedAt: at("12:59") }), PHONED_IN];
        await route.fulfill({ status: 409, json: { error: "Graham Bell has this now.", code: "REQUEST_STATE_CONFLICT", ownerName: "Graham Bell" } });
      });
      await page.goto(path);
    }
    const CARD = `[data-request-card="${REQUEST}"]`;
    const OPENED = `/hallkeeper/today?request=${REQUEST}`;
    async function typed(page: Page): Promise<void> {
      const field = page.locator(CARD).getByLabel("Reply to the client");
      await expect(field).toBeFocused();
      // Typed without a press: the keyboard is where the answer goes.
      await page.keyboard.type(WORDS);
      await expect(field).toHaveValue(WORDS);
    }

    test("card-nobody-turned-to", async ({ page }) => {
      await board(page, "/hallkeeper/today");
      await page.getByRole("button", { name: /^Sinclair dinner,/u }).click();
      const field = page.locator(CARD).getByLabel("Reply to the client");
      await expect(field).not.toBeFocused();
      await expect(page.locator(CARD).getByText("Could they be the gilt ones, to match the rest?")).toBeVisible();
      await expect(page.locator(CARD).getByText(/read this\./u)).toBeHidden();
      await look(page, "card-nobody-turned-to", width, ".vv-requests", CARD);
    });

    test("card-written-under-since", async ({ page }) => {
      await board(page, "/hallkeeper/today", "held", WRITTEN_UNDER);
      const strip = page.locator(".dayboard-next");
      await expect(strip).toContainText("A client wrote");
      await expect(strip).toContainText("Morag Sinclair wrote after this was finished, 1\u00a0min ago: “Two of them are broken,");
      await look(page, "strip-client-wrote", width, ".dayboard-next");
      await board(page, OPENED, "held", WRITTEN_UNDER);
      await expect(page.locator(CARD).getByText(TWO_ARE_BROKEN)).toBeVisible();
      await expect(page.locator(CARD).getByRole("button", { name: "Seen" })).toBeVisible();
      await expect(page.locator(CARD).getByRole("button", { name: "Reopen" })).toBeVisible();
      await look(page, "card-written-under-since", width, CARD);
    });

    test("card-out-of-reach", async ({ page }) => {
      await board(page, OPENED, "held", request({ clientCanRead: false }));
      await expect(page.locator(CARD).getByText("Morag Sinclair can no longer open this event’s page, so ring or write to them.")).toBeVisible();
      await look(page, "card-out-of-reach", width, CARD);
    });

    if (width === 390) {
      for (const [across, down] of [[390, 664], [360, 640]] as const) {
        test(`card-on-a-small-phone-${String(across)}`, async ({ page }) => {
          await board(page, OPENED, "held", request(), { width: across, height: down });
          const card = page.locator(CARD);
          await expect(card.getByLabel("Reply to the client")).toBeFocused();
          await expect(card.getByText("Could they be the gilt ones, to match the rest?")).toBeVisible();
          await page.evaluate(() => document.fonts.ready.then(() => undefined));
          // As it stands when it has just opened: nothing here scrolls it first.
          await page.screenshot({ path: `${OUT}/card-on-a-small-phone-${String(across)}.png` });
          for (const part of [card.getByText(/^Morag Sinclair \(client\)/u).first(), card.getByText("Ten more for the top table, please."), card.getByLabel("Reply to the client"), card.getByRole("button", { name: "Done", exact: true })]) {
            await expect(part).toBeInViewport({ ratio: 1 });
          }
        });
      }
    }

    test("card-empty", async ({ page }) => {
      await board(page, OPENED);
      await expect(page.locator(CARD).getByLabel("Reply to the client")).toBeFocused();
      await expect(page.locator(CARD).getByText("Could they be the gilt ones, to match the rest?")).toBeVisible();
      await expect(page.locator(`[data-request-card="${PHONED}"]`).getByText("Asked by phone, written down by you.")).toBeVisible();
      await look(page, "card-empty", width, ".vv-requests", CARD);
    });

    test("card-typed", async ({ page }) => {
      await board(page, OPENED);
      await typed(page);
      await look(page, "card-typed", width, CARD);
await show(page, "request-card", width, CARD, 1000, "center");
    });

    test("card-on-its-way", async ({ page }) => {
      await board(page, OPENED, "held");
      await typed(page);
      await page.locator(CARD).getByRole("button", { name: "Done", exact: true }).click();
      await expect(page.locator(CARD).getByText("Sending…")).toBeVisible();
      await look(page, "card-on-its-way", width, CARD);
    });

    test("card-with-no-answer", async ({ page }) => {
      await board(page, OPENED, "no-signal");
      await typed(page);
      await page.locator(CARD).getByRole("button", { name: "Done", exact: true }).click();
      await expect(page.locator(CARD).getByText("Waiting to send: Done")).toBeVisible();
      await look(page, "card-with-no-answer", width, CARD);
    });

    test("card-refused", async ({ page }) => {
      await board(page, OPENED, "refused");
      await typed(page);
      await page.locator(CARD).getByRole("button", { name: "Done", exact: true }).click();
      // Said once, on the request's own card, with the words; and the field has them back.
      const said = page.locator(CARD).getByRole("alert");
      await expect(said).toContainText("Your “Done” on Chairs × 10 was not sent. Graham Bell has this now.");
      await expect(said).toContainText(`What you wrote: “${WORDS}”`);
      await expect(page.locator(".vv-request-notice")).toHaveCount(1);
      await expect(page.locator(CARD).getByLabel("Reply to the client")).toHaveValue(WORDS);
      await look(page, "card-refused", width, CARD, `${CARD} .vv-request-notice`);
      await look(page, "card-refused-said", width, `${CARD} .vv-request-notice`);
      // Put away, it is gone, and the words stay in the field.
      await said.getByRole("button", { name: "OK" }).click();
      await expect(page.locator(".vv-request-notice")).toHaveCount(0);
      await expect(page.locator(CARD).getByLabel("Reply to the client")).toHaveValue(WORDS);
    });

    test("opened-on-one-already-finished", async ({ page }) => {
      await board(page, OPENED, "held", FINISHED);
      const notice = page.locator(".dayboard-notice").filter({ hasText: "is already finished" });
      await expect(notice).toBeFocused();
      // Marked for the reading below, which finds its part by a plain selector.
      await notice.evaluate((element) => { element.setAttribute("data-look", ""); });
      await look(page, "opened-already-finished", width, "[data-look]");
    });

    test("phoned-in", async ({ page }) => {
      await board(page, OPENED);
      await expect(page.locator(CARD).getByLabel("Reply to the client")).toBeFocused();
      const region = page.getByRole("region", { name: "Requests for Grand Hall" });
      await region.getByRole("button", { name: "Log a request for the client" }).click();
      const form = region.getByRole("form", { name: "A request for the client" });
      await expect(form.getByText("Morag Sinclair asked by phone.")).toBeVisible();
      await form.getByRole("button", { name: "Chairs" }).click();
      await form.getByLabel("How many").fill("4");
      await form.getByLabel("What they said").fill("Four by the stage for the quartet.");
      await look(page, "phoned-in", width, "form[aria-label='A request for the client']");
    });

    test("wall", async ({ page }) => {
      await board(page, `/hallkeeper/today?register=wall&request=${REQUEST}`);
      await expect(page.getByText("Sinclair dinner").first()).toBeVisible();
      // The wall shows no field, no card and none of the words.
      await expect(page.locator("[data-request-card], [data-request-reply]")).toHaveCount(0);
      await expect(page.getByText("gilt ones")).toHaveCount(0);
      await look(page, "wall", width, ".dayboard");
      // Nor what she wrote under one that is finished: that somebody wrote is all it says.
      await board(page, "/hallkeeper/today?register=wall", "held", WRITTEN_UNDER);
      await expect(page.locator(".dayboard-next")).toContainText("a client wrote after this was finished");
      await expect(page.getByText(/broken|Morag/u)).toHaveCount(0);
      await look(page, "wall-client-wrote", width, ".dayboard");
    });

    // ---- The client's own page -------------------------------------------------------------------------------------
    test("client", async ({ page }) => {
      await page.setViewportSize({ width, height: width < 500 ? 844 : 1000 });
      await page.clock.setFixedTime(NOW);
      await signedIn(page, { id: MORAG, name: "Morag Sinclair", role: "client", venueId: null });
      const schedule = ClientEventScheduleSchema.parse({
        event: { id: EVENT, venueId: VENUE, name: "Sinclair dinner", eventType: "dinner", status: "ready_for_ops", startsAt: at("13:05"), endsAt: at("16:00"), guestCount: 120 },
        venue: { id: VENUE, name: "Trades Hall Glasgow", timezone: "Europe/London" },
        scheduleState: "working",
        phases: [],
        layouts: [{ id: CONFIGURATION, name: "Dinner for 120", space: { id: HALL.id, name: HALL.name } }],
        slots: [{ bookingId: BOOKING, kind: "ink", title: "Sinclair dinner", space: { id: HALL.id, name: HALL.name }, startsAt: at("13:05"), endsAt: at("16:00") }],
      });
      const messages = [
        ...ASKED, PHONED_ASK,
        message(4, { kind: "system", authorUserId: null, authorName: "Venviewer", authorRole: "system", body: `Done: ${WORDS}`, createdAt: at("12:58") }),
        message(5, { body: "Thank you, the plain ones are fine.", createdAt: at("12:59") }),
      ];
      await page.route(`${API}/**`, (route) => route.fulfill({ status: 404, json: { error: `Not mocked: ${new URL(route.request().url()).pathname}` } }));
      await page.route(`${API}/events/${EVENT}/client-schedule**`, (route) => json(route, schedule));
      await page.route(`${API}/events/${EVENT}/conversation**`, (route) => json(route, { eventId: EVENT, threads: THREADS, messages, cursor: 5, serverNowMs: NOW.getTime() }));
      await page.route(`${API}/events/${EVENT}/requests`, (route) => json(route, [PHONED_IN, FINISHED]));
      await page.route(`${API}/threads/*/messages`, (route) => route.abort("internetdisconnected"));
      await page.goto(`/events/${EVENT}`);
      const region = page.getByRole("region", { name: "Requests" });
      await expect(region.getByText(`Done: ${WORDS}`).first()).toBeVisible({ timeout: 20_000 });
      await expect(region.getByText("Asked by phone, written down by Ross Hay.")).toBeVisible();
      await look(page, "client-answered", width, ".client-requests");
await show(page, "request-client", width, ".client-requests", 1240);
      const reply = region.getByRole("textbox", { name: "Write back about Chairs × 10" });
      await reply.fill("Could two of them go by the door?");
      await look(page, "client-writing", width, "form[aria-label='Write back about Chairs × 10']");
      await region.getByRole("form", { name: "Write back about Chairs × 10" }).getByRole("button", { name: "Send" }).click();
      await expect(region.getByRole("alert")).toContainText("cannot tell whether the house has this");
      await look(page, "client-no-answer", width, "form[aria-label='Write back about Chairs × 10']");
    });
  });
}
