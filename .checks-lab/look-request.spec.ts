import { expect, test, type Page, type Route } from "@playwright/test";
import {
  CalendarResponseSchema,
  ClientEventScheduleSchema,
  MessageSchema,
  ThreadSchema,
  VenueRequestSchema,
  type Message,
  type ReplyAlarm,
  type Thread,
  type VenueRequest,
} from "@omnitwin/types";
import type { Enquiry } from "../src/api/enquiries.js";
import { unreadableText } from "./support/readability.js";

// Pictures of a client's request being answered (T-1117): the first screen's line, the request's card on the Day Board
// (empty, typed, on its way, with no answer, refused, already finished), the form for one that was phoned in, the wall,
// and the client's page with an answer and a reply. At 390, 1024 and 1440.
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
  state: "resolved", outcome: "done", outcomeNote: WORDS, ownerUserId: ELAINE, ownerName: "Elaine Ross", resolvedAt: at("12:58"), updatedAt: at("12:58"),
});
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
const PHONED_ASK = message(3, {
  threadId: PHONED_THREAD, kind: "request", authorUserId: ELAINE, authorName: "Elaine Ross", authorRole: "hallkeeper",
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
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: seeded, writable: false });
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
  guestEmail: "elaine@first.example.test", guestPhone: null, guestName: null, state: "submitted", name: "Elaine Fraser",
  email: "elaine@first.example.test", preferredDate: "2027-05-14", eventType: "wedding", estimatedGuests: 120,
  message: "We loved the Grand Hall. Is 14 May free?", source: "website", roomChosen: true,
  createdAt: new Date(Date.now() - 3 * HOUR).toISOString(), updatedAt: new Date(Date.now() - 3 * HOUR).toISOString(),
};

async function firstScreen(page: Page, width: number, waiting: number, deposits: number): Promise<void> {
  await page.setViewportSize({ width, height: width < 500 ? 844 : 900 });
  await signedIn(page, { id: "00000000-0000-4000-8000-000000009391", name: "Sorcha Reid", role: "manager", venueId: VENUE });
  await page.route(`${API}/**`, async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/requests/waiting") await json(route, { count: waiting });
    else if (pathname === "/proposals/desk") await route.fulfill({ json: { data: [], meta: { total: 0 }, statusCounts: {}, depositsToCome: deposits } });
    else if (pathname === "/enquiries/reply-alarm") {
      await json(route, { thresholdHours: 24, asOf: new Date().toISOString(), overdue: 0, longest: null, enquiries: [], nextDueAt: null } satisfies ReplyAlarm);
    } else if (pathname === "/enquiries") await route.fulfill({ json: { data: [ENQUIRY], meta: { total: 1, limit: 20, offset: 0, order: "created_desc" } } });
    else if (pathname === `/venues/${VENUE}` || pathname === "/venues") {
      const venue = { ...VENUE_READ, spaces: [{ ...HALL, venueId: VENUE, widthM: "21", lengthM: "10.5", heightM: "7", floorPlanOutline: [], sortOrder: 0 }] };
      await json(route, pathname === "/venues" ? [venue] : venue);
    } else if (pathname === "/notifications/unread-count") await json(route, { unread: 0 });
    else if (pathname.startsWith("/notifications")) await json(route, []);
    else await route.fulfill({ status: 404, json: { error: `Not mocked: ${pathname}` } });
  });
  await page.goto("/dashboard");
  await expect(page.getByRole("button", { name: /^Elaine Fraser,/u })).toBeVisible({ timeout: 20_000 });
}

for (const width of WIDTHS) {
  test.describe(`a client's request at ${String(width)}`, () => {
    for (const [name, waiting, deposits, words] of [
      ["first-one", 1, 0, "1 request waiting"], ["first-twelve-with-deposits", 12, 3, "12 requests waiting"], ["first-none", 0, 3, null],
    ] as const) {
      test(name, async ({ page }) => {
        await firstScreen(page, width, waiting, deposits);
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

    // ---- The Day Board ---------------------------------------------------------------------------------------------
    type Answer = "held" | "no-signal" | "refused";
    async function board(page: Page, path: string, answer: Answer = "held", read: VenueRequest = request()): Promise<void> {
      const open = read.state === "resolved" ? [PHONED_IN] : [read, PHONED_IN];
      let listed: readonly VenueRequest[] = open;
      await page.setViewportSize({ width, height: width < 500 ? 844 : 1000 });
      await page.clock.setFixedTime(NOW);
      await signedIn(page, { id: ELAINE, name: "Elaine Ross", role: "hallkeeper", venueId: VENUE });
      // The narrow ones after the wide one: the last that matches answers.
      await page.route(`${API}/**`, (route) => route.fulfill({ status: 404, json: { error: `Not mocked: ${new URL(route.request().url()).pathname}` } }));
      await page.route(`${API}/calendar?**`, (route) => json(route, DAY));
      await page.route(`${API}/venues/${VENUE}`, (route) => json(route, VENUE_READ));
      await page.route(`${API}/notifications**`, (route) => json(route, []));
      await page.route(`${API}/notifications/unread-count**`, (route) => json(route, { unread: 0 }));
      await page.route(`${API}/venues/${VENUE}/requests?**`, (route) => json(route, listed));
      await page.route(`${API}/venues/${VENUE}/requests/clients?**`, (route) => json(route, [{ id: MORAG, name: "Morag Sinclair" }]));
      await page.route(`${API}/venues/${VENUE}/threads?**`, (route) => json(route, THREADS));
      await page.route(`${API}/threads/*/messages?**`, (route) => {
        const phoned = route.request().url().includes(PHONED_THREAD);
        const after = Number(new URL(route.request().url()).searchParams.get("after") ?? "0");
        const messages = (phoned ? [PHONED_ASK] : ASKED).filter((one) => one.cursor > after);
        return json(route, { thread: THREADS[phoned ? 1 : 0], messages, cursor: messages.at(-1)?.cursor ?? after, serverNowMs: NOW.getTime() });
      });
      await page.route(`${API}/messages/*/receipt`, (route) => json(route, {
        messageId: `${MESSAGE_IDS}02`, recipientUserId: ELAINE, recipientName: "Elaine Ross", deliveredAt: at("13:00"), readAt: at("13:00"), acknowledgedAt: null,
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
      await expect(region.getByText("Asked by phone, written down by Elaine Ross.")).toBeVisible();
      await look(page, "client-answered", width, ".client-requests");
      const reply = region.getByRole("textbox", { name: "Write back about Chairs × 10" });
      await reply.fill("Could two of them go by the door?");
      await look(page, "client-writing", width, "form[aria-label='Write back about Chairs × 10']");
      await region.getByRole("form", { name: "Write back about Chairs × 10" }).getByRole("button", { name: "Send" }).click();
      await expect(region.getByRole("alert")).toContainText("cannot tell whether the house has this");
      await look(page, "client-no-answer", width, "form[aria-label='Write back about Chairs × 10']");
    });
  });
}
