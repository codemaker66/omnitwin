import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import {
  BuildingChecksDaySchema, CalendarResponseSchema, MessageSchema, OPERATING_SETTINGS_DEFAULTS, RotaWeekSchema, ThreadSchema, VenueRequestSchema,
  type VenueRequest,
} from "@omnitwin/types";

// ---------------------------------------------------------------------------
// E2E: the rooms on the Day Board keep their place under the hand (T-1117).
//
// The board asks for the day and for the venue's open requests in the same
// moment, and what the requests add stands above the rooms: the day's
// sentence, the next action with its Take it, the list. Here the day comes at
// once and the requests' answer is held back, not at all and up to six
// seconds, while the live line comes up and a colleague looks in. A slot is
// pressed as soon as it can be: it opens, and from its first drawing to the
// end it has not moved by a pixel. On a phone, on a tablet with everything in
// one column, and with the requests in the panel beside the rooms.
//
// And nothing lies over what was opened: on a small phone, a request opened
// from the first screen shows who asked, what for, the field and the buttons
// together, with the next action out of the way until the card is closed.
// ---------------------------------------------------------------------------

const API = "http://localhost:3001";
const VENUE = "20000000-0000-4000-8000-000000000002";
const HALL = "30000000-0000-4000-8000-000000000001";
const SALOON = "30000000-0000-4000-8000-000000000002";
const DINNER = "50000000-0000-4000-8000-000000000002";
/** 13:00 in Glasgow on Saturday 3 October 2026. */
const NOW = new Date("2026-10-03T12:00:00.000Z");
const at = (hhmm: string, day = "2026-10-03"): string => new Date(`${day}T${hhmm}:00.000+01:00`).toISOString();

/** How long the requests' answer is held back once it is asked for. The board
 *  waits two seconds for it: the last comes after that. */
const HELD_MS = [0, 300, 1_500, 6_000] as const;
const LATE_MS = 6_000;

const booking = (id: string, room: string, title: string, from: string, to: string): unknown => ({
  entryType: "booking", id, spaceId: room, kind: "ink", status: "active", state: "ink", title, eventType: "dinner",
  startsAt: at(from), endsAt: at(to), rank: null, jointFlag: false, decisionAt: null, ownerUserId: null, nextAction: null,
  nextActionDueAt: null, eventId: null, seriesId: null, guestCount: 120,
});
const DAY = CalendarResponseSchema.parse({
  venueId: VENUE,
  range: { from: at("00:00"), to: at("00:00", "2026-10-04") },
  rooms: [{ id: HALL, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 }, { id: SALOON, name: "Saloon", slug: "saloon", sortOrder: 1 }],
  entries: [
    booking(DINNER, HALL, "Chamber dinner", "13:05", "16:00"),
    booking("50000000-0000-4000-8000-000000000003", SALOON, "Drinks reception", "12:30", "14:00"),
  ],
  conflicts: {
    conflicts: [],
    checks: {
      inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" },
      turnaround: { status: "checked", uncoveredPairCount: 0, detail: "All gaps covered." },
    },
  },
});
/** Nobody has this one: it leads the day's sentence and is the next action. */
const ASKED = VenueRequestSchema.parse({
  id: "53000000-0000-4000-8000-000000000001", venueId: VENUE, bookingId: DINNER, eventId: null, roomId: HALL, roomName: "Grand Hall",
  kind: "chairs", quantity: 10, urgency: "now", detail: null, requestedByUserId: "54000000-0000-4000-8000-000000000001", requestedByName: "Morag",
  requestedByRole: "client", audienceRoles: ["admin", "manager", "staff", "hallkeeper"], ownerUserId: null, ownerName: null, state: "sent",
  outcome: null, outcomeNote: null, escalationDueAt: null, escalatedAt: null, acknowledgedAt: null, acceptedAt: null, resolvedAt: null, threadId: null,
  handoverToUserId: null, handoverToName: null, handedOverAt: null, underwayAt: null, reopenedAt: null, createdAt: at("12:58"), updatedAt: at("12:58"),
});
const THREAD = ThreadSchema.parse({
  id: "55000000-0000-4000-8000-000000000001", venueId: VENUE, bookingId: DINNER, eventId: null, requestId: ASKED.id, audience: "client-facing",
  subject: "request", subjectUserId: null, title: "Chairs × 10 · Grand Hall", createdByUserId: ASKED.requestedByUserId, messageCount: 2,
  lastMessageAt: at("12:59"), lastCursor: 2, createdAt: at("12:58"),
});
const FLOOR_WEEK = RotaWeekSchema.parse({
  venueId: VENUE, timeZone: "Europe/London", weekStart: "2026-09-28", from: at("00:00", "2026-09-28"), to: at("00:00", "2026-10-05"), access: "read",
  people: [], records: [], unavailability: [], rooms: [], accounts: [], shifts: [],
});

/** Where the slot stood on the page, one line for every place it has stood in. */
interface Stood {
  readonly top: number;
  /** Milliseconds after the page was opened. */
  readonly atMs: number;
  /** The next action above the rooms in that moment. */
  readonly next: string;
}
declare global {
  interface Window { __slotStoodSaid?: Stood[] }
}

/** The board opened on one request, as the first screen's line opens it. */
interface Opened {
  readonly height: number;
  readonly request: VenueRequest;
  readonly wrote: string;
}

/** What each page said while it opened: read when the slot never comes. */
const told = new Map<Page, string[]>();

/**
 * What every page of the context shares, laid before the first of them is
 * there: one clock, and the live line. Laid by several pages at once, one of
 * them can open before the stand-in for the live line is in it, and then the
 * board stops as it opens the line.
 */
async function readyForPages(context: BrowserContext): Promise<void> {
  await context.clock.setFixedTime(NOW);
  // The live line comes up a moment after the day, and somebody else is looking.
  await context.routeWebSocket(`${API.replace(/^http/u, "ws")}/ws/diary`, (ws) => {
    ws.onMessage((raw) => {
      if (!String(raw).includes('"auth"')) return;
      setTimeout(() => {
        ws.send(JSON.stringify({ type: "hello", venueId: VENUE, presence: [
          { userId: "54000000-0000-4000-8000-000000000002", name: "Graham Bell", role: "manager" },
        ] }));
      }, 400);
    });
  });
}

async function openBoard(context: BrowserContext, width: number, heldMs: number, opened: Opened | null = null): Promise<Page> {
  const page = await context.newPage();
  const heard: string[] = [];
  told.set(page, heard);
  page.on("pageerror", (error) => { heard.push(`error: ${error.message}`); });
  page.on("console", (line) => { if (line.type() === "error") heard.push(`console: ${line.text()}`); });
  page.on("requestfailed", (asked) => { heard.push(`failed: ${asked.url()} ${asked.failure()?.errorText ?? ""}`); });
  page.on("framenavigated", (frame) => { if (frame === page.mainFrame()) heard.push(`opened: ${frame.url()}`); });
  await page.setViewportSize({ width, height: opened?.height ?? (width < 760 ? 844 : 768) });
  await page.addInitScript(({ venueId, slot }) => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", {
      value: { id: "e2e-user-hallkeeper", email: "hallkeeper@e2e.test", role: "hallkeeper", venueId, name: "E2E Hallkeeper" }, writable: false,
    });
    // Read in every frame, so that no move between two looks is missed.
    const stood: Stood[] = [];
    window.__slotStoodSaid = stood;
    const look = (): void => {
      const drawn = document.querySelector(`.dayboard-slab[data-booking="${slot}"]`);
      if (drawn !== null) {
        const top = Math.round((drawn.getBoundingClientRect().top + window.scrollY) * 10) / 10;
        if (stood.at(-1)?.top !== top) {
          stood.push({ top, atMs: Math.round(performance.now()), next: document.querySelector(".dayboard-next")?.textContent ?? "" });
        }
      }
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  }, { venueId: VENUE, slot: DINNER });

  // Refused at once whatever this file does not answer: registered first, it runs last.
  await page.route(`${API}/**`, (route) => route.abort("connectionrefused"));
  for (const [path, data] of [
    ["calendar?**", DAY],
    [`venues/${VENUE}`, {
      id: VENUE, name: "Trades Hall Glasgow", slug: "trades-hall-glasgow", address: "85 Glassford Street",
      logoUrl: null, brandColour: null, timezone: "Europe/London", spaces: [],
    }],
    ["notifications**", []],
    ["notifications/unread-count**", { unread: 0 }],
    ["events/awaiting-acknowledgement?**", []],
    [`venues/${VENUE}/supplier-arrivals?**`, []],
    [`venues/${VENUE}/observations?**`, []],
    [`venues/${VENUE}/operating-settings`, OPERATING_SETTINGS_DEFAULTS],
    [`venues/${VENUE}/rota/week?**`, FLOOR_WEEK],
  ] as const) await page.route(`${API}/${path}`, (route) => route.fulfill({ json: { data } }));
  await page.route(`${API}/venues/${VENUE}/building-checks?**`, (route) => route.fulfill({ json: { data: BuildingChecksDaySchema.parse({
    day: new URL(route.request().url()).searchParams.get("day"), opening: [], lockup: [],
  }) } }));
  await page.route(`${API}/venues/${VENUE}/requests?**`, async (route) => {
    await new Promise((resolve) => { setTimeout(resolve, heldMs); });
    // The page may be gone by then, at the end of a run that failed.
    await route.fulfill({ json: { data: [opened?.request ?? ASKED] } }).catch(() => undefined);
  });
  if (opened !== null) {
    const { request, wrote } = opened;
    await page.route(`${API}/requests/${request.id}`, (route) => route.fulfill({ json: { data: { ...request, bookingStartsAt: at("13:05") } } }));
    await page.route(`${API}/venues/${VENUE}/threads?**`, (route) => route.fulfill({ json: { data: [] } }));
    await page.route(`${API}/threads/${THREAD.id}/messages?**`, (route) => {
      const read = Number(new URL(route.request().url()).searchParams.get("after") ?? "0") >= 2;
      return route.fulfill({ json: { data: {
        thread: THREAD, cursor: 2, serverNowMs: NOW.getTime(),
        messages: read ? [] : [MessageSchema.parse({
          id: "55000000-0000-4000-8000-000000000002", threadId: THREAD.id, cursor: 2, kind: "text", authorUserId: request.requestedByUserId,
          authorName: request.requestedByName, authorRole: "client", body: wrote, createdAt: at("12:59"), receipts: [],
        })],
      } } });
    });
  }
  await page.goto(opened === null ? "/hallkeeper/today" : `/hallkeeper/today?request=${opened.request.id}`);
  return page;
}

/** The slot pressed as soon as it can be, and everywhere it has stood until the requests are on the page and it is quiet. */
async function pressAtOnce(page: Page, heldMs: number): Promise<readonly Stood[]> {
  const asked = page.locator(".dayboard-next").filter({ hasText: "Chairs × 10" });
  try {
    await page.getByRole("button", { name: /^Chamber dinner,/u }).click({ timeout: 15_000 });
  } catch (error) {
    console.log(`NO SLOT, held ${String(heldMs)} ms: ${(await page.locator("body").innerText()).replace(/\s+/gu, " ").slice(0, 900)}`);
    for (const line of (told.get(page) ?? []).slice(0, 30)) console.log(`NO SLOT, held ${String(heldMs)} ms: ${line.slice(0, 400)}`);
    await page.screenshot({ path: `${process.env["LAB_OUT"] ?? "test-results"}/no-slot-${String(heldMs)}-${String(test.info().repeatEachIndex)}.png` });
    throw error;
  }
  const panel = page.getByRole("region", { name: "Grand Hall: Chamber dinner" });
  await expect(panel).toBeVisible();
  // Answered in time, the requests were there with the rooms; six seconds late
  // they are not, and the board says that it is still reading them.
  if (heldMs === LATE_MS) await expect(page.getByText("Loading requests…").first()).toBeVisible();
  else await expect(asked).toBeVisible({ timeout: 100 });

  await expect(asked).toBeVisible({ timeout: LATE_MS + 4_000 });
  await expect(page.getByText("Also watching: Graham Bell")).toBeAttached();
  await expect(page.locator(".dayboard [data-activity-indicator]")).toHaveCount(0);
  await expect(panel).toBeVisible();
  return page.evaluate(() => window.__slotStoodSaid ?? []);
}

test.describe("The rooms on the Day Board keep their place", () => {
  for (const [where, width] of [["on a phone", 390], ["in one column", 1_024], ["beside the panel", 1_280]] as const) {
    test(`${where}: a slot pressed at once opens, and has not moved when the requests come`, async ({ context }) => {
      await readyForPages(context);
      test.setTimeout(60_000);
      // Side by side, so that the longest wait is the case's whole length.
      const seen = await Promise.all(HELD_MS.map(async (heldMs) => {
        const page = await openBoard(context, width, heldMs);
        return { heldMs, stood: await pressAtOnce(page, heldMs) };
      }));
      const measured = seen.map(({ heldMs, stood }) => `${String(width)} px, held ${String(heldMs)} ms: ${stood.map((one) => `${String(one.top)} px from ${String(one.atMs)} ms (${one.next})`).join(", then ")}`);
      for (const line of measured) console.log(`SLOT TOP ${line}`);
      for (const { stood } of seen) {
        const tops = stood.map((one) => one.top);
        expect(Math.max(...tops) - Math.min(...tops), measured.join("\n")).toBeLessThanOrEqual(1);
      }
    });
  }
});

