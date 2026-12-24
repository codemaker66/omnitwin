import { expect, test, type Page } from "@playwright/test";
import { CalendarResponseSchema, EventAwaitingAcknowledgementSchema, EventPhaseGraphSchema, HallkeeperAcknowledgementSchema, HallkeeperSheetSummarySchema, SupplierArrivalSchema, VenueRequestSchema } from "@omnitwin/types";
import { unreadableText } from "./support/readability.js";

// ---------------------------------------------------------------------------
// E2E: the Day Board (/hallkeeper/today), goal 19 S3, the sentence first
// (direction A, 22 November 2026, T-753): the day's sentence, the next
// action, one line of counts, and a card per room in the desks' register.
//
// The board breathes only where the attention system says (D3): a dot on a
// slot whose moment approaches, live's ink ring, and the halo round the next
// action while a request nobody owns waits; every breath shares one epoch
// phase, and nothing else on the page moves. Its legend, folded at the foot,
// is worded as the slots are, every label reads at 12 px and 4.5:1 on both
// registers, a finished booking keeps its words at full strength under All
// of today, the rooms with nothing on share one line, the arrow keys step
// the day, a phone reads the rooms one to a row with their photographs and
// opens a slot under its own room, and reduced motion keeps every word and
// loses every breath. A request with no booking opens on the panel and gives
// the keyboard back, and the printed day holds every room. The calendar is
// intercepted before transport with the clock fixed at 13:00 on the day.
// ---------------------------------------------------------------------------

const API = "http://localhost:3001";
const VENUE = "20000000-0000-4000-8000-000000000002";
const ROOMS = [
  ["30000000-0000-4000-8000-000000000001", "Grand Hall", "grand-hall"],
  ["30000000-0000-4000-8000-000000000002", "Saloon", "saloon"],
  ["30000000-0000-4000-8000-000000000003", "North Gallery", "north-gallery"],
  ["30000000-0000-4000-8000-000000000004", "South Gallery", "south-gallery"],
] as const;
/** 13:00 in Glasgow on Saturday 3 October 2026. */
const NOW = new Date("2026-10-03T12:00:00.000Z");
const at = (hhmm: string, day = "2026-10-03"): string => new Date(`${day}T${hhmm}:00.000+01:00`).toISOString();

const EVENT = "60000000-0000-4000-8000-000000000001";
const LAYOUT = "70000000-0000-4000-8000-000000000001";

function booking(id: number, room: 0 | 1 | 2 | 3, title: string, from: string, to: string, eventId: string | null = null): unknown {
  return {
    entryType: "booking", id: `50000000-0000-4000-8000-00000000000${String(id)}`, spaceId: ROOMS[room][0], kind: "ink", status: "active",
    state: "ink", title, eventType: "dinner", startsAt: at(from), endsAt: at(to), rank: null, jointFlag: false, decisionAt: null,
    ownerUserId: null, nextAction: null, nextActionDueAt: null, eventId, seriesId: null, guestCount: 120,
  };
}

/** One room finished and one at its doors, one live and one with guests
 *  due, a board meeting still hours off past a changeover short of its
 *  rule, and the South Gallery free. */
const DAY = CalendarResponseSchema.parse({
  venueId: VENUE,
  range: { from: at("00:00"), to: at("00:00", "2026-10-04") },
  rooms: ROOMS.map(([id, name, slug], sortOrder) => ({ id, name, slug, sortOrder })),
  entries: [
    booking(1, 0, "Hammermen lunch", "09:00", "11:30"),
    booking(2, 0, "Chamber dinner", "13:05", "16:00"),
    booking(3, 1, "Drinks reception", "12:30", "14:00"),
    booking(4, 1, "Board meeting", "17:30", "19:00"),
    booking(5, 2, "Wedding ceremony", "13:25", "15:00"),
  ],
  conflicts: {
    conflicts: [{
      id: "c1", type: "insufficient_turnaround", severity: "warning", spaceId: ROOMS[1][0],
      entryIds: ["50000000-0000-4000-8000-000000000003", "50000000-0000-4000-8000-000000000004"],
      explanation: "3h 30m between bookings; the rule asks for 4 hours.",
    }],
    checks: {
      inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" },
      turnaround: { status: "checked", uncoveredPairCount: 0, detail: "All gaps covered." },
    },
  },
});

/** The Chamber dinner linked to its event, whose one Grand Hall layout has
 *  twelve of its 43 rows checked and must be ready by 16:00. */
const LINKED_DAY = CalendarResponseSchema.parse({
  ...DAY,
  entries: [booking(2, 0, "Chamber dinner", "18:00", "23:00", EVENT)],
  conflicts: { ...DAY.conflicts, conflicts: [] },
});

/** 13:00 with an instruction in each room: a dinner in its last twelve
 *  minutes, a reception whose toasts are eight minutes off, and a wedding
 *  whose florist is due in ten (read on the office view alone). */
async function askEveryRoom(page: Page): Promise<void> {
  const [, SALOON] = ROOMS;
  const busy = CalendarResponseSchema.parse({
    ...DAY,
    entries: [
      booking(2, 0, "Chamber dinner", "09:00", "13:12"),
      booking(3, 1, "Drinks reception", "12:30", "14:00", EVENT),
      booking(5, 2, "Wedding ceremony", "14:30", "16:00"),
      booking(4, 0, "Board meeting", "17:30", "19:00"),
      { entryType: "phase", id: "51000000-0000-4000-8000-000000000001", spaceId: SALOON[0], eventId: EVENT, eventName: "Drinks reception",
        name: "Toasts", startsAt: at("13:08"), endsAt: at("13:20"), sortOrder: 1 },
    ],
    conflicts: { ...DAY.conflicts, conflicts: [] },
  });
  await page.route(`${API}/calendar?**`, (route) => { void route.fulfill({ json: { data: busy } }); });
  await page.route(`${API}/venues/${VENUE}/supplier-arrivals?**`, (route) => {
    void route.fulfill({ json: { data: [SupplierArrivalSchema.parse({
      id: "52000000-0000-4000-8000-000000000001", venueId: VENUE, bookingId: "50000000-0000-4000-8000-000000000005",
      supplierName: "Thistle Flowers", category: "florist", arrivesAt: at("13:10"), leavesBy: null, entrance: null, contact: null, note: null,
      arrivedAt: null, arrivedByName: null, leftAt: null, leftByName: null, revision: 1, updatedAt: at("09:00"),
    })] } });
  });
}

/** 13:00 with two requests nobody has, the longer-waiting for the Chamber
 *  dinner and one for the South Gallery and no booking; and that gallery being
 *  set up this evening for another day's event. */
async function askWithNoBooking(page: Page): Promise<void> {
  const [, , , GALLERY] = ROOMS;
  const day = CalendarResponseSchema.parse({
    ...DAY,
    entries: [
      ...DAY.entries,
      { entryType: "phase", id: "51000000-0000-4000-8000-000000000002", spaceId: GALLERY[0], eventId: "60000000-0000-4000-8000-000000000002",
        eventName: "Trades conference", name: "Setup", startsAt: at("18:00"), endsAt: at("21:00"), sortOrder: 0, eventBooking: "ink" },
    ],
  });
  const asked = (id: number, bookingId: string | null, room: (typeof ROOMS)[number], kind: string, quantity: number, createdAt: string): unknown =>
    VenueRequestSchema.parse({
      id: `53000000-0000-4000-8000-00000000000${String(id)}`, venueId: VENUE, bookingId, eventId: null, roomId: room[0], roomName: room[1],
      kind, quantity, urgency: "soon", detail: null, requestedByUserId: "54000000-0000-4000-8000-000000000001", requestedByName: "Morag",
      requestedByRole: "hallkeeper", audienceRoles: ["admin", "manager", "staff", "hallkeeper"], ownerUserId: null, ownerName: null,
      state: "sent", outcome: null, outcomeNote: null, escalationDueAt: null, escalatedAt: null, acknowledgedAt: null, acceptedAt: null,
      resolvedAt: null, threadId: null, handoverToUserId: null, handoverToName: null, handedOverAt: null, underwayAt: null, reopenedAt: null,
      createdAt, updatedAt: createdAt,
    });
  await page.route(`${API}/calendar?**`, (route) => { void route.fulfill({ json: { data: day } }); });
  await page.route(`${API}/venues/${VENUE}/requests?**`, (route) => {
    void route.fulfill({ json: { data: [
      asked(1, "50000000-0000-4000-8000-000000000002", ROOMS[0], "tables", 2, at("12:40")), asked(2, null, GALLERY, "chairs", 10, at("12:57")),
    ] } });
  });
}

/** 13:00 with every room at risk: each has a function on, another that comes
 *  too soon after it, and a reason that runs over a line on a short wall. */
async function crowdTheWall(page: Page): Promise<void> {
  const crowded = CalendarResponseSchema.parse({
    ...DAY,
    entries: ROOMS.flatMap((_, room) => [
      booking(room * 2 + 1, room as 0 | 1 | 2 | 3, "Chamber of Commerce awards luncheon", "11:00", "13:12"),
      booking(room * 2 + 2, room as 0 | 1 | 2 | 3, "Incorporation of Hammermen annual dinner", "14:00", "19:00"),
    ]),
    conflicts: { ...DAY.conflicts, conflicts: ROOMS.map(([id], room) => ({
      id: `c${String(room)}`, type: "insufficient_turnaround", severity: "blocking", spaceId: id,
      entryIds: [room * 2 + 1, room * 2 + 2].map((entry) => `50000000-0000-4000-8000-00000000000${String(entry)}`),
      explanation: "48 minutes between the awards luncheon and the annual dinner; this changeover needs 4 hours, and the room is set again in between.",
    })) },
  });
  await page.route(`${API}/calendar?**`, (route) => { void route.fulfill({ json: { data: crowded } }); });
}

/** The animation on the edge of the booking that owes a pulse, and how often it runs. */
async function pulse(page: Page): Promise<readonly string[]> {
  return page.locator(".dayboard-signal[data-pulse]").evaluateAll((edges) => edges.map((edge) => {
    const style = getComputedStyle(edge);
    return `${style.animationName} ${style.animationIterationCount}`;
  }));
}

/** What a wall hides without a word: a part of a card outside its room, a
 *  card whose lines are taller than it is, or a room off the screen. */
async function cutOnTheWall(page: Page): Promise<readonly string[]> {
  return page.evaluate(() => Array.from(document.querySelectorAll(".dayboard-room")).flatMap((room) => {
    const name = room.getAttribute("aria-label") ?? "a room";
    const card = room.getBoundingClientRect();
    const over = Array.from(room.querySelectorAll(".dayboard-duty, .dayboard-verb-words, .dayboard-slab-why, .dayboard-room-why, .dayboard-then"))
      .filter((part) => part.getClientRects().length > 0)
      .filter((part) => {
        const box = part.getBoundingClientRect();
        return box.bottom > card.bottom + 0.5 || box.right > card.right + 0.5 || box.top < card.top - 0.5;
      }).map((part) => `${name}: ${part.className}`);
    const main = room.querySelector(".dayboard-room-main");
    if (main !== null && main.scrollHeight > main.clientHeight) over.push(`${name}: ${String(main.scrollHeight - main.clientHeight)} px of its lines are cut`);
    if (card.bottom > window.innerHeight + 0.5) over.push(`${name} leaves the screen`);
    return over;
  }));
}

async function linkTheSheet(page: Page): Promise<void> {
  await page.route(`${API}/calendar?**`, (route) => { void route.fulfill({ json: { data: LINKED_DAY } }); });
  await page.route(`${API}/venues/${VENUE}`, (route) => {
    void route.fulfill({ json: { data: {
      id: VENUE, name: "Trades Hall Glasgow", slug: "trades-hall-glasgow", address: "85 Glassford Street",
      logoUrl: null, brandColour: null, timezone: "Europe/London",
      spaces: ROOMS.map(([id, name, slug]) => ({ id, venueId: VENUE, name, slug, widthM: "20", lengthM: "10", heightM: "7", floorPlanOutline: [] })),
    } } });
  });
  await page.route(`${API}/events/${EVENT}/phase-graph?**`, (route) => {
    void route.fulfill({ json: { data: EventPhaseGraphSchema.parse({
      event: { id: EVENT, venueId: VENUE, createdBy: null, name: "Chamber dinner", eventType: "dinner", status: "ready_for_ops",
        startsAt: at("18:00"), endsAt: at("23:00"), guestCount: 120, clientName: null, notes: null, createdAt: at("09:00"), updatedAt: at("09:00") },
      phases: [], scenarios: [], layoutVariants: [], phaseLayoutSnapshots: [],
      configurationLinks: [{ id: "80000000-0000-4000-8000-000000000001", eventId: EVENT, configurationId: LAYOUT,
        layoutVariantId: null, linkType: "source_configuration", createdAt: at("09:00") }],
    }) } });
  });
  await page.route(`${API}/configurations/summaries?**`, (route) => {
    void route.fulfill({ json: { data: [{ id: LAYOUT, name: "Banquet 120", spaceId: ROOMS[0][0], venueId: VENUE }] } });
  });
  await page.route(`${API}/hallkeeper/${LAYOUT}/summary**`, (route) => {
    void route.fulfill({ json: { data: HallkeeperSheetSummarySchema.parse({
      // The API's summary sends the sheet's Ready by (sheetTimes): with no
      // final time from the planner, when guests come in.
      configId: LAYOUT, readyBy: at("18:00"), eventStart: at("18:00"), total: 43, checked: 12,
    }) } });
  });
}

/** Opens the board at 13:00, the clock held there; or from `running`, a clock that goes on. */
async function openBoard(page: Page, path = "/hallkeeper/today", running?: Date): Promise<string[]> {
  const asked: string[] = [];
  if (running === undefined) await page.clock.setFixedTime(NOW);
  else await page.clock.install({ time: running });
  await page.addInitScript((venueId) => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", {
      value: { id: "e2e-user-hallkeeper", email: "hallkeeper@e2e.test", role: "hallkeeper", venueId, name: "E2E Hallkeeper" },
      writable: false,
    });
  }, VENUE);
  // Every read the board makes that this file does not answer is refused at
  // once, as by the closed port on the runner, so when the board comes to rest
  // is the board's own and not the machine's: Windows takes about two seconds
  // to refuse a closed local port, and queues the rest behind six connections.
  // Registered first, so it runs last: every answer below, and any a test adds,
  // wins.
  await page.route(`${API}/**`, (route) => { void route.abort("connectionrefused"); });
  await page.route(`${API}/calendar?**`, (route) => {
    asked.push(new URL(route.request().url()).searchParams.get("from") ?? "");
    void route.fulfill({ json: { data: DAY } });
  });
  await page.route(`${API}/venues/${VENUE}`, (route) => {
    void route.fulfill({ json: { data: {
      id: VENUE, name: "Trades Hall Glasgow", slug: "trades-hall-glasgow", address: "85 Glassford Street",
      logoUrl: null, brandColour: null, timezone: "Europe/London", spaces: [],
    } } });
  });
  await page.route(`${API}/venues/${VENUE}/requests?**`, (route) => { void route.fulfill({ json: { data: [] } }); });
  await page.route(`${API}/notifications**`, (route) => { void route.fulfill({ json: { data: [] } }); });
  await page.goto(path);
  return asked;
}

interface Breaths {
  /** No work was under way on the board: none of the house Activity
   *  loaders, which turn for as long as a read runs and go with it. */
  readonly atRest: boolean;
  readonly total: number;
  readonly rogue: number;
  readonly delays: readonly string[];
}

/** Every endless animation inside the board, and whether the attention
 *  system sanctions it: a dot on a slab with a motion, live's ring round
 *  its dot, or the halo round the next action's mark. Whether the board was
 *  at rest is read in the same instant, so a count is never of one moment
 *  and its rest of another. */
async function endlessAnimations(page: Page): Promise<Breaths> {
  return page.evaluate(() => {
    const atRest = document.querySelector(".dayboard [data-activity-indicator]") === null;
    const seen: { readonly sanctioned: boolean; readonly delay: string }[] = [];
    const lastDelay = (style: CSSStyleDeclaration): string => style.animationDelay.split(", ").pop() ?? "";
    for (const element of Array.from(document.querySelectorAll(".dayboard *"))) {
      const own = getComputedStyle(element);
      if (own.animationName !== "none" && own.animationIterationCount.includes("infinite")) {
        const sanctioned = element.classList.contains("dayboard-dot") && element.closest(".dayboard-slab")?.getAttribute("data-motion") !== "none";
        seen.push({ sanctioned, delay: lastDelay(own) });
      }
      const after = getComputedStyle(element, "::after");
      if (after.animationName !== "none" && after.animationIterationCount.includes("infinite")) {
        seen.push({
          sanctioned: (element.classList.contains("dayboard-dot") && element.closest(".dayboard-slab")?.getAttribute("data-motion") === "live-breath")
            || element.classList.contains("dayboard-next-mark"),
          delay: lastDelay(after),
        });
      }
    }
    return { atRest, total: seen.length, rogue: seen.filter((entry) => !entry.sanctioned).length, delays: [...new Set(seen.map((entry) => entry.delay))] };
  });
}

/** The board's endless animations, counted at rest. A read still under way
 *  shows its loader, which turns until the read ends: the rota, which this
 *  file refuses, is read again as the day lands if its first read has
 *  already failed (T-838). Only the rest is waited for: the count is the one
 *  taken in that instant, and a board that never comes to rest fails. */
async function endlessAnimationsAtRest(page: Page): Promise<Breaths> {
  const atRest: Breaths[] = [];
  await expect.poll(async () => {
    const seen = await endlessAnimations(page);
    if (seen.atRest) atRest.push(seen);
    return seen.atRest;
  }, { message: "the board comes to rest, with no read under way" }).toBe(true);
  const [first] = atRest;
  if (first === undefined) throw new Error("the board was never seen at rest");
  return first;
}


const TURN = "60000000-0000-4000-8000-000000000003";
const phase = (id: number, room: 0 | 1 | 2 | 3, eventId: string, eventName: string, name: string, from: string, to: string, eventBooking: "ink" | "hold" | null): unknown => ({
  entryType: "phase", id: `51000000-0000-4000-8000-00000000001${String(id)}`, spaceId: ROOMS[room][0], eventId, eventName, name,
  startsAt: at(from), endsAt: at(to), sortOrder: id, eventBooking,
});

/** The day the change is about: a set-up under way, one still to begin, a room in use now with no booking, and one wanted tonight. */
async function serveTheDay(page: Page): Promise<void> {
  const day = CalendarResponseSchema.parse({
    ...DAY,
    entries: [
      booking(1, 0, "Hammermen lunch", "09:00", "11:30"),
      booking(2, 0, "Chamber dinner", "18:00", "23:00", EVENT),
      phase(1, 0, EVENT, "Chamber dinner", "Setup", "12:30", "18:00", "ink"),
      booking(3, 1, "Drinks reception", "19:00", "22:00", TURN),
      phase(2, 1, TURN, "Drinks reception", "Setup", "15:00", "19:00", "ink"),
      phase(3, 2, "60000000-0000-4000-8000-000000000004", "Weavers exhibition", "Breakdown", "10:00", "14:30", "ink"),
      phase(4, 3, "60000000-0000-4000-8000-000000000002", "Trades conference", "Setup", "18:00", "21:00", "hold"),
    ],
    conflicts: { ...DAY.conflicts, conflicts: [] },
  });
  await page.route(`${API}/calendar?**`, (route) => { void route.fulfill({ json: { data: day } }); });
}

const SIZES = [["desk", 1440, 900], ["phone", 390, 844]] as const;

test("rooms", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openBoard(page);
  await askWithNoBooking(page);
  await serveTheDay(page);
  for (const [name, width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    await page.reload();
    await expect(page.getByText("Chamber dinner").first()).toBeVisible();
    await page.waitForTimeout(600);
    await page.screenshot({ path: test.info().outputPath(`rooms-${name}.png`), animations: "disabled" });
    await page.screenshot({ path: test.info().outputPath(`rooms-${name}-whole.png`), animations: "disabled", fullPage: true });
    expect(await unreadableText(page, ".dayboard", `rooms ${name}`)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    const line = page.getByRole("complementary", { name: "Unclaimed requests" }).getByRole("button", { name: /^Chairs × 10/u });
    await line.focus();
    await page.keyboard.press("Enter");
    await expect(page.locator(".dayboard-rail-open")).toBeFocused();
    await page.waitForTimeout(600);
    await page.screenshot({ path: test.info().outputPath(`request-${name}.png`), animations: "disabled" });
    expect(await page.locator(".dayboard-rail-open").evaluate((card) => {
      const box = card.getBoundingClientRect();
      const over = document.elementFromPoint(box.left + box.width / 2, Math.max(box.top, 0) + 4);
      return { top: Math.round(box.top), bottom: Math.round(box.bottom), covered: over !== null && !card.contains(over) && over !== card };
    })).toMatchObject({ covered: false });
  }
});

test("unread", async ({ page }) => {
  await openBoard(page);
  await askWithNoBooking(page);
  await serveTheDay(page);
  let dead = true;
  await page.route(`${API}/venues/${VENUE}/requests?**`, (route) => { void (dead ? route.abort("connectionrefused") : route.fallback()); });
  for (const [name, width, height] of [...SIZES, ["wall", 1920, 1080]] as const) {
    await page.setViewportSize({ width, height });
    await page.goto(name === "wall" ? "/hallkeeper/today?register=wall" : "/hallkeeper/today");
    await expect(page.getByText(/^The requests could not be read, so/u)).toBeVisible();
    await page.waitForTimeout(600);
    await page.screenshot({ path: test.info().outputPath(`unread-${name}.png`), animations: "disabled" });
    expect(await unreadableText(page, ".dayboard", `unread ${name}`)).toEqual([]);
    if (name === "wall") expect(await cutOnTheWall(page)).toEqual([]);
  }
  dead = false;
});

test("wall", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await openBoard(page, "/hallkeeper/today?register=wall");
  await serveTheDay(page);
  for (const [width, height] of [[1920, 1080], [1280, 720]] as const) {
    await page.setViewportSize({ width, height });
    await page.reload();
    await expect(page.getByText("Chamber dinner").first()).toBeVisible();
    await page.waitForTimeout(600);
    await page.screenshot({ path: test.info().outputPath(`wall-${String(height)}.png`), animations: "disabled" });
    expect(await cutOnTheWall(page)).toEqual([]);
    expect(await unreadableText(page, ".dayboard", `wall ${String(height)}`)).toEqual([]);
    await expect(page.locator(".dayboard")).not.toContainText("Weavers");
    await expect(page.locator(".dayboard")).not.toContainText("Trades conference");
  }
});

test("paper", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openBoard(page);
  await askWithNoBooking(page);
  await expect(page.getByText("Chamber dinner").first()).toBeVisible();
  await page.reload();
  await expect(page.getByText("Chamber dinner").first()).toBeVisible();
  await page.pdf({ path: test.info().outputPath("paper-whole.pdf"), format: "A4", printBackground: false });
  await page.getByRole("group", { name: "The day in numbers" }).getByRole("button", { name: "1 live" }).click();
  await expect(page.locator(".dayboard-room:visible")).toHaveCount(1);
  await page.screenshot({ path: test.info().outputPath("narrowed-desk.png"), animations: "disabled" });
  await page.pdf({ path: test.info().outputPath("paper-narrowed.pdf"), format: "A4", printBackground: false });
});
