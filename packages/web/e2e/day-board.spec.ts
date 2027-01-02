import { expect, test, type Page, type Route, type WebSocketRoute } from "@playwright/test";
import { BuildingChecksDaySchema, CalendarResponseSchema, EventAwaitingAcknowledgementSchema, EventPhaseGraphSchema, HallkeeperAcknowledgementSchema, HallkeeperSheetSummarySchema, MessageSchema, RotaWeekSchema, SupplierArrivalSchema, ThreadSchema, VenueRequestSchema } from "@omnitwin/types";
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
// the keyboard back, and the printed day holds every room. The day's sheets are
// saved under their own name on one press. What cannot be read is said at the
// foot of the screen, and nothing on the board moves for it. The calendar is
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

/** Two opening checks, neither done, on whatever day is asked for; a tick is answered as done. */
async function checksToTick(page: Page): Promise<void> {
  const checks = (day: string | null): unknown => ({
    day, lockup: [], opening: ["Front door unlocked", "Alarm off"].map((label, index) => ({
      id: `55000000-0000-4000-8000-00000000000${String(index + 1)}`, kind: "opening", label, retired: false, mark: null,
    })),
  });
  await page.route(`${API}/venues/${VENUE}/building-checks?**`, (route) => {
    void route.fulfill({ json: { data: BuildingChecksDaySchema.parse(checks(new URL(route.request().url()).searchParams.get("day"))) } });
  });
  await page.route(`${API}/venues/${VENUE}/building-checks/*/marks`, (route) => {
    const [first] = BuildingChecksDaySchema.parse(checks("2026-10-03")).opening;
    void route.fulfill({ json: { data: { ...first, mark: { doneAt: NOW.toISOString(), doneByUserId: null, doneByName: "E2E Hallkeeper" } } } });
  });
}

/** Something Morag asked for in a room, which nobody has yet. */
function wanted(id: number, bookingId: string | null, room: (typeof ROOMS)[number], kind: string, quantity: number, createdAt: string): unknown {
  return VenueRequestSchema.parse({
    id: `53000000-0000-4000-8000-00000000000${String(id)}`, venueId: VENUE, bookingId, eventId: null, roomId: room[0], roomName: room[1],
    kind, quantity, urgency: "soon", detail: null, requestedByUserId: "54000000-0000-4000-8000-000000000001", requestedByName: "Morag",
    requestedByRole: "hallkeeper", audienceRoles: ["admin", "manager", "staff", "hallkeeper"], ownerUserId: null, ownerName: null,
    state: "sent", outcome: null, outcomeNote: null, escalationDueAt: null, escalatedAt: null, acknowledgedAt: null, acceptedAt: null,
    resolvedAt: null, threadId: null, handoverToUserId: null, handoverToName: null, handedOverAt: null, underwayAt: null, reopenedAt: null,
    createdAt, updatedAt: createdAt,
  });
}

/** 13:00 with two requests nobody has, the longer-waiting for the Chamber
 *  dinner and one for the South Gallery and no booking; and that gallery being
 *  set up this evening for another day's event. */
async function askWithNoBooking(page: Page, alsoForDrinks = false): Promise<void> {
  const [, SALOON, , GALLERY] = ROOMS;
  const day = CalendarResponseSchema.parse({
    ...DAY,
    entries: [
      ...DAY.entries,
      { entryType: "phase", id: "51000000-0000-4000-8000-000000000002", spaceId: GALLERY[0], eventId: "60000000-0000-4000-8000-000000000002",
        eventName: "Trades conference", name: "Setup", startsAt: at("18:00"), endsAt: at("21:00"), sortOrder: 0, eventBooking: "ink" },
    ],
  });
  await page.route(`${API}/calendar?**`, (route) => { void route.fulfill({ json: { data: day } }); });
  await page.route(`${API}/venues/${VENUE}/requests?**`, (route) => {
    void route.fulfill({ json: { data: [
      wanted(1, "50000000-0000-4000-8000-000000000002", ROOMS[0], "tables", 2, at("12:40")), wanted(2, null, GALLERY, "chairs", 10, at("12:57")),
      ...(alsoForDrinks ? [wanted(3, "50000000-0000-4000-8000-000000000003", SALOON, "chairs", 4, at("12:58"))] : []),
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

/** What a browser's own translation does to a page: each text goes, and a
 *  <font> with other words stands in its place. Safari's and Firefox's take
 *  out all the texts of a line and put in as many as they need, here one:
 *  Safari a new one, Firefox one of the page's own with its words in it. */
async function translateThePage(page: Page, as: "chrome" | "safari" | "firefox"): Promise<void> {
  await page.evaluate((way) => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const texts: Text[] = [];
    while (walker.nextNode() !== null) if (walker.currentNode instanceof Text) texts.push(walker.currentNode);
    if (way !== "chrome") {
      for (const line of new Set(texts.map((text) => text.parentElement))) {
        const own = texts.filter((text) => text.parentElement === line), words = own.map((text) => text.data).join("");
        for (const text of own) text.remove();
        const [first = document.createTextNode("")] = way === "firefox" ? own : [];
        first.data = `(${words})`;
        line?.append(first);
      }
      return;
    }
    for (const text of texts) {
      const tag: string = "font";
      const words = document.createElement(tag);
      words.textContent = `(${text.data})`;
      text.replaceWith(words);
    }
  }, as);
}

test.describe("Day Board", () => {
  test("breathes only where the attention system says, speaks its legend in the slots' words, and steps the day from the keyboard", async ({ page }) => {
    await page.setViewportSize({ width: 1000, height: 900 });
    const asked = await openBoard(page);
    await expect(page.getByText("Chamber dinner")).toBeVisible();

    // Two dots breathe (doors soon, guests due) and live's ring round its
    // ink dot; nothing else moves, and every breath shares one epoch phase.
    const breaths = await endlessAnimationsAtRest(page);
    expect(breaths.rogue).toBe(0);
    expect(breaths.total).toBe(3);
    expect(breaths.delays).toHaveLength(1);

    // Every state pairs an icon, a verb and a tone, and the legend is worded
    // as the slots are (D3).
    for (const [state, verb] of [
      ["live", "LIVE · 30 min elapsed"],
      ["imminent", "Doors · 5 min"],
      ["guests-due", "Guests · 25 min"],
      ["scheduled", "Scheduled 17:30"],
      ["done", "Ended 11:30"],
    ] as const) {
      const slab = page.locator(`.dayboard-slab[data-state="${state}"]`);
      await expect(slab).toHaveCount(1);
      await expect(slab.locator(".dayboard-verb-words")).toHaveText(verb);
    }
    // The legend waits folded at the foot until asked for.
    await page.getByRole("button", { name: "What the colours mean" }).click();
    const legend = page.getByLabel("What the colours mean");
    for (const label of ["Scheduled", "Organisers due", "Guests due", "Doors soon", "Live", "Clear-down", "Ended", "Changeover at risk"]) {
      await expect(legend.getByText(label, { exact: true })).toBeVisible();
    }

    // The day and the venue's time over the day's sentence, the turn-round
    // before what a room will do first, the counts in one line, what comes
    // then, and the next action the room nearest its moment.
    await expect(page.locator(".dayboard-overline")).toHaveText("Saturday 3 October · 13:00");
    await expect(page.locator(".dayboard-summary")).toHaveText("One function is live and two are getting ready.");
    await expect(page.locator(".dayboard-gap-words")).toHaveText(["Turn-round 1 h 35"]);
    await expect(page.locator(".dayboard-counts")).toHaveText("1 live·2 setting up·1 still to come");
    await expect(page.locator(".dayboard-then")).toHaveText(["then 17:30 · Board meeting"]);
    await expect(page.locator(".dayboard-next")).toHaveText("Grand Hall · Doors · 5 min");

    // A finished booking keeps its words under All of today; a room with
    // nothing on is one name. (Its title, exactly: the building's line may
    // name it too.)
    await page.getByRole("region", { name: "Grand Hall" }).getByRole("button", { name: "All of today" }).click();
    await expect(page.getByText("Hammermen lunch", { exact: true })).toBeVisible();
    expect(await page.locator(".dayboard-tone-faded").evaluate((element) => getComputedStyle(element).opacity)).toBe("1");
    await expect(page.locator(".dayboard-free")).toHaveText("Also free today: South Gallery.");
    await expect(page.getByRole("region", { name: "South Gallery" })).toHaveCount(0);
    expect(await unreadableText(page, ".dayboard", "day board")).toEqual([]);
    await page.screenshot({ path: test.info().outputPath("office-timetable.png"), fullPage: true });

    // → reads tomorrow; t comes back to today.
    const reads = asked.length;
    await page.keyboard.press("ArrowRight");
    await expect(page.getByLabel("Day", { exact: true })).toHaveValue("2026-10-04");
    await expect.poll(() => asked.length).toBeGreaterThan(reads);
    await page.keyboard.press("t");
    await expect(page.getByLabel("Day", { exact: true })).toHaveValue("2026-10-03");

    // What each room is asked for next stands in words on its booking, in its own colour, and reads at any size.
    await askEveryRoom(page);
    await page.reload();
    await expect(page.locator(".dayboard-duty")).toHaveText(["Ends in 12 min", "Toasts in 8 min", "Supplier in 10 min"]);
    await expect(page.locator(".dayboard-signal")).toHaveCount(3);
    expect(await unreadableText(page, ".dayboard", "what each room is asked for")).toEqual([]);
    await page.screenshot({ path: test.info().outputPath("office-instructions.png"), fullPage: true });
  });

  test("opens a request that has no booking and gives the keyboard back, and prints the whole day whatever the screen was narrowed to", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openBoard(page);
    await askWithNoBooking(page);
    await page.reload();

    // The gallery is wanted tonight for another day's event: in use, not free.
    const gallery = page.getByRole("region", { name: "South Gallery" });
    await expect(gallery.getByText("Trades conference · Setup · 18:00 – 21:00")).toBeVisible();
    await expect(page.locator(".dayboard-free")).toHaveCount(0);

    // The keyboard goes into the request, on its card, and back to its line.
    const list = page.getByRole("complementary", { name: "Unclaimed requests" });
    const line = list.getByRole("button", { name: /^Chairs × 10/u });
    await line.focus();
    await page.keyboard.press("Enter");
    const request = list.getByRole("region", { name: "Request: Chairs × 10 · South Gallery" });
    await expect(request).toBeFocused();
    await expect(request.getByText("South Gallery · no booking")).toBeVisible();
    expect(await unreadableText(page, ".dayboard", "a request open on the panel")).toEqual([]);
    await page.screenshot({ path: test.info().outputPath("office-request-open.png") });
    await page.keyboard.press("Escape");
    await expect(request).toHaveCount(0);
    await expect(line).toBeFocused();

    // A booking opened from its card stands where the list stood; the list,
    // and the keyboard with it, comes back as it closes.
    await page.getByRole("region", { name: "Saloon" }).getByRole("button", { name: /^Drinks reception,/u }).click();
    const close = page.getByRole("button", { name: "Close, back to the requests" });
    await close.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("region", { name: "Saloon" }).getByRole("button", { name: /^Drinks reception,/u })).toBeFocused();

    // Narrowed to one room, the screen shows that one; paper has them all,
    // each function with its hours, and says what is on it.
    await page.getByRole("group", { name: "The day in numbers" }).getByRole("button", { name: "1 live" }).click();
    const rooms = page.locator(".dayboard-room:visible");
    await expect(rooms).toHaveCount(1);
    await expect(page.locator(".dayboard-showing")).toHaveText("Live now in Saloon");
    await page.emulateMedia({ media: "print" });
    await expect(rooms).toHaveCount(4);
    await expect(page.getByText("Four rooms in use", { exact: true })).toBeVisible();
    await expect(page.locator(".dayboard-showing")).toBeHidden();
    await expect(page.locator(".dayboard-slab-paper:visible").filter({ hasText: "09:00 – 11:30" })).toHaveCount(1);
    await expect(list).toBeHidden();
    await page.screenshot({ path: test.info().outputPath("office-paper.png"), fullPage: true });
    await page.emulateMedia({ media: "screen" });
    await expect(rooms).toHaveCount(1);
  });

  test("goes on from day to day in a page the browser has translated", async ({ page }) => {
    await page.setViewportSize({ width: 1000, height: 900 });
    const lost: string[] = [];
    page.on("pageerror", (error) => { lost.push(error.message); });
    await openBoard(page);
    await checksToTick(page);
    const day = page.locator(".dayboard-subtitle"), opening = page.locator("[data-checks=opening]");
    // A number inside a line is a text of its own: what it changes to is what
    // the page says. Where nothing stands for that text alone, the whole line
    // is as it was drawn.
    for (const [as, count] of [["chrome", "( )1( of )(2)"], ["safari", "1 of 2"], ["firefox", "1 of 2"]] as const) {
      if (as !== "chrome") await page.reload();
      await expect(page.locator(".dayboard-summary")).toHaveText("One function is live and two are getting ready.");
      for (const [from, key, to] of [["Saturday 3 October", "ArrowRight", "Sunday 4 October"], ["Sunday 4 October", "ArrowLeft", "Saturday 3 October"]] as const) {
        await expect(day).toHaveText(from);
        await translateThePage(page, as);
        await expect(day).toHaveText(`(${from})`);
        await page.keyboard.press(key);
        await expect(day).toHaveText(to);
      }
      await expect(page.getByRole("region", { name: "Grand Hall" })).toBeVisible();
      await page.locator(".dayboard-building summary").click();
      await expect(opening.locator(".dayboard-checks-count")).toHaveText("0 of 2");
      await translateThePage(page, as);
      await opening.getByRole("checkbox").first().click();
      await expect(opening.locator(".dayboard-checks-count")).toHaveText(count);
      await expect(opening.getByRole("checkbox").first()).toBeChecked();
    }
    expect(lost).toEqual([]);
  });

  test("saves the day's sheets under their own name on one press, and says so when they do not arrive or may not be had", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openBoard(page);
    // The day and its requests have been read: what stands above the button neither grows nor shrinks any more.
    await expect(page.locator(".dayboard-slab").first()).toBeVisible();
    await expect(page.getByText("Nobody is waiting.")).toBeVisible();
    let answer: (route: Route) => unknown = (route) => route.abort("connectionreset");
    let asked = 0;
    await page.route(`${API}/hallkeeper/venues/${VENUE}/days/2026-10-03/sheet?**`, (route) => { asked += 1; void answer(route); });
    const button = page.getByRole("button", { name: "Today’s sheets" });
    const cancel = page.getByRole("button", { name: "Cancel" });
    await button.scrollIntoViewIfNeeded();
    expect((await button.boundingBox())?.height).toBeGreaterThanOrEqual(44);

    // The connection drops: the page says so beside the button, and it can be pressed again.
    await button.click();
    await expect(page.getByRole("alert").filter({ hasText: "did not arrive. Check the connection" })).toBeVisible();

    // Enter pressed twice and answered late: one request, one file, and the keyboard goes to Cancel and back.
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const from = new URL(page.url()).origin;
    answer = async (route) => {
      await held;
      await route.fulfill({ body: "%PDF-1.7 the day", headers: {
        "content-type": "application/pdf", "content-disposition": 'attachment; filename="the-day-Trades-Hall-Glasgow-2026-10-03.pdf"',
        "access-control-allow-origin": from, "access-control-allow-credentials": "true", "access-control-expose-headers": "content-disposition",
      } });
    };
    await button.focus();
    const before = await button.boundingBox();
    await page.keyboard.press("Enter");
    await expect(cancel).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByText("Preparing the day’s sheets…")).toBeVisible();
    // It stays where it was pressed while the wait stands under it.
    expect(await button.boundingBox()).toEqual(before);
    const saved = page.waitForEvent("download");
    release();
    expect((await saved).suggestedFilename()).toBe("the-day-Trades-Hall-Glasgow-2026-10-03.pdf");
    await expect(page.getByRole("status").filter({ hasText: "The day’s sheets are downloading." })).toBeVisible();
    await expect(button).toBeFocused();
    expect(asked).toBe(2);

    // Another venue's staff are told in plain words, and nothing is saved.
    answer = (route) => route.fulfill({ status: 403, json: { error: "Insufficient permissions", code: "FORBIDDEN" }, headers: { "access-control-allow-origin": from, "access-control-allow-credentials": "true" } });
    await button.click();
    await expect(page.getByRole("alert").filter({ hasText: "This account cannot print this venue’s sheets." })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });

  test("keeps every word and loses every breath under reduced motion", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 1000, height: 900 });
    await openBoard(page);
    await expect(page.locator('[data-signal="amber-deep"] .dayboard-signal')).toBeVisible();
    await expect(page.locator(".dayboard-slab[data-state='live'] .dayboard-verb-words")).toHaveText("LIVE · 30 min elapsed");
    const running = await page.evaluate(() => Array.from(document.querySelectorAll(".dayboard *"))
      .flatMap((element) => [getComputedStyle(element), getComputedStyle(element, "::after"), getComputedStyle(element, "::before")])
      .filter((style) => style.animationName !== "none").length);
    expect(running).toBe(0);

    // The doors of the Chamber dinner open at 13:05, on a page that has stood since 13:04:20: nothing pulses for what
    // stood when it opened, and its edge alone turns as they do. Under reduced motion it turns without moving.
    const moving = await page.context().newPage();
    await moving.emulateMedia({ reducedMotion: "reduce" });
    await moving.setViewportSize({ width: 1000, height: 900 });
    await openBoard(moving, "/hallkeeper/today", new Date(Date.parse(at("13:04")) + 20_000));
    const dinner = moving.locator(".dayboard-slab").filter({ hasText: "Chamber dinner" });
    await expect(dinner).toHaveAttribute("data-signal", "amber-deep");
    await expect(moving.locator(".dayboard-signal[data-pulse]")).toHaveCount(0);
    await moving.clock.pauseAt(new Date(at("13:05")));
    await expect(dinner).toHaveAttribute("data-signal", "live");
    expect(await pulse(moving)).toEqual(["none 1"]);
    // With motion allowed, the same edge gives its two dips and no more.
    await moving.emulateMedia({ reducedMotion: "no-preference" });
    expect(await pulse(moving)).toEqual(["lt-signal 2"]);
    await expect(moving.locator(".dayboard-signal[data-pulse]")).toHaveCount(0, { timeout: 8_000 });

    // The keyboard stays in its room when the function it was on goes under All of today.
    const saloon = moving.locator(".dayboard-room").filter({ has: moving.getByRole("heading", { name: "Saloon" }) });
    await saloon.getByRole("button", { name: /^Drinks reception,/u }).focus();
    await moving.clock.pauseAt(new Date(at("15:01")));
    await expect(saloon.locator(".dayboard-room-main").getByRole("button", { name: /^Board meeting,/u })).toBeVisible();
    await expect(saloon.getByRole("button", { name: /^All of today/u })).toBeFocused();
  });

  test("reads the rooms down a phone one to a row with their photographs, the next action held at the top, and opens a slot under its own room", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openBoard(page);
    await expect(page.getByText("Chamber dinner")).toBeVisible();

    // Every room in use, one to a row, none wider than the phone, and the
    // page never wider than the screen.
    await expect(page.locator(".dayboard")).toHaveAttribute("data-layout", "phone");
    await expect(page.locator(".dayboard-room")).toHaveCount(3);
    const fit = await page.evaluate(() => ({
      page: document.documentElement.scrollWidth,
      screen: window.innerWidth,
      rooms: [...document.querySelectorAll(".dayboard-room")].map((room) => {
        const box = room.getBoundingClientRect();
        return { left: Math.round(box.left), right: Math.round(box.right) };
      }),
      photos: [...document.querySelectorAll(".dayboard-room-photo")].map((photo) => {
        const box = photo.getBoundingClientRect();
        return [Math.round(box.width), Math.round(box.height)];
      }),
    }));
    expect(fit.page).toBeLessThanOrEqual(fit.screen);
    for (const room of fit.rooms) expect(room.right).toBeLessThanOrEqual(fit.screen);
    expect(new Set(fit.rooms.map((room) => room.left)).size).toBe(1);
    // Each with a small square photograph of the room.
    expect(fit.photos).toEqual([[64, 64], [64, 64], [64, 64]]);
    // The next action held at the top while the rooms scroll under it.
    expect(await page.locator(".dayboard-next").evaluate((next) => getComputedStyle(next).position)).toBe("sticky");
    await expect(page.locator(".dayboard-next")).toHaveText("Grand Hall · Doors · 5 min");
    expect(await unreadableText(page, ".dayboard", "the phone")).toEqual([]);

    await linkTheSheet(page);
    await page.reload();
    await page.getByRole("button", { name: /^Chamber dinner,/u }).click();
    const slot = page.getByRole("region", { name: "Grand Hall: Chamber dinner" });
    // It unfolds under its own room, not at the foot of the page.
    await expect(page.locator(".dayboard-room-item").filter({ has: page.locator('[aria-label="Grand Hall"]') }).getByRole("region", { name: "Grand Hall: Chamber dinner" })).toBeVisible();
    await expect(slot.getByRole("link", { name: /Open setup sheet/u })).toHaveAttribute("href", `/hallkeeper/${LAYOUT}?eventId=${EVENT}`);
    await expect(slot.getByText("Ready by 18:00 · 12 of 43 checked")).toBeVisible();
    const filled = await slot.locator(".dayboard-slot-progress-bar > span").evaluate((bar) => bar.getBoundingClientRect().width / (bar.parentElement?.getBoundingClientRect().width ?? 1));
    expect(filled).toBeCloseTo(12 / 43, 1);
    expect(await unreadableText(page, ".dayboard", "a linked sheet on a phone")).toEqual([]);

    // Opened from its request, a booking stands far below the list, and read to
    // the end of the page the list has left the window. Closed, the request's
    // line has the keyboard again and is in sight, under nothing.
    await askWithNoBooking(page, true);
    await page.reload();
    const line = page.getByRole("complementary", { name: "Unclaimed requests" }).getByRole("button", { name: /^Chairs × 4/u });
    await line.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("region", { name: "Saloon: Drinks reception" })).toBeFocused();
    await page.mouse.move(195, 600);
    await page.mouse.wheel(0, 5_000);
    await expect(line).not.toBeInViewport();
    await page.keyboard.press("Escape");
    await expect(line).toBeFocused();
    await expect.poll(() => line.evaluate((shown) => {
      const box = shown.getBoundingClientRect();
      return [box.top + 2, box.bottom - 2].map((y) => shown.contains(document.elementFromPoint(box.left + box.width / 2, y)));
    }), { message: "the line is in the window, with neither the staff header nor the next action over it" }).toEqual([true, true]);

    // However far the page is scrolled, the next action is in sight whole: nothing lies over it, the staff header neither.
    const next = page.locator(".dayboard-next");
    await expect(next.getByRole("button", { name: /^Take it/u })).toBeVisible();
    const covered = await next.evaluate(async (card) => {
      const places: string[] = [];
      const end = document.documentElement.scrollHeight - window.innerHeight;
      for (let to = 0; to < end + 40; to += 40) {
        window.scrollTo({ top: Math.min(to, end), behavior: "instant" });
        await new Promise((drawn) => { requestAnimationFrame(drawn); });
        const box = card.getBoundingClientRect();
        for (const y of [box.top + 2, box.top + box.height / 2, box.bottom - 2]) {
          const there = document.elementFromPoint(box.left + box.width / 2, y);
          if (!card.contains(there)) places.push(`scrolled ${String(Math.round(window.scrollY))}: ${there === null ? "off the screen" : `under ${there.className}`}`);
        }
      }
      if (window.scrollY <= window.innerHeight) places.push(`the page ends at ${String(Math.round(window.scrollY))}: too short to tell`);
      return places;
    });
    expect(covered, "where the next action is out of sight or under something").toEqual([]);

    // On a wider screen nothing is held at the top but the staff header, as ever.
    await page.setViewportSize({ width: 1000, height: 900 });
    await expect.poll(() => page.locator(".dashboard-layout-header").evaluate((header) => getComputedStyle(header).position)).toBe("sticky");
  });

  test("says at the foot of the screen what could not be read, and moves nothing for it: not the room a finger is on its way to, nor the page", async ({ page }) => {
    // A line that can be lost, and a day that can fail: a colleague's change asks for the day again. The requests and the
    // notes have a line of their own, which stays shut here unless it is asked for.
    await page.addInitScript(() => { Object.defineProperty(window, "__OMNITWIN_E2E_LIVE__", { value: true, writable: false }); });
    const lines = new Set<WebSocketRoute>();
    let lineUp = true;
    let dayReads = true;
    // Which of the board's two lines have said hello since they were let back, each in its own time, and whether the day has been
    // asked for after its own did: it is asked for each minute as well, line or no line.
    const back = new Set(["the day's", "the requests'"]);
    let dayAsked = false;
    let dayComes = Promise.resolve();
    let doorReads = true;
    let restReads = true;
    let chairsWanted = false;
    await page.routeWebSocket(/\/ws\/diary$/u, (line) => {
      if (!lineUp) { void line.close(); return; }
      lines.add(line);
      line.onClose(() => { lines.delete(line); });
      line.onMessage((message) => {
        const { type, presence } = JSON.parse(String(message)) as { readonly type?: string; readonly presence?: boolean };
        if (type === "auth") {
          back.add(presence === false ? "the requests'" : "the day's");
          line.send(JSON.stringify({ type: "hello", venueId: VENUE, presence: [] }));
        }
        if (type === "ping") line.send(JSON.stringify({ type: "pong" }));
        // What was said meanwhile has been told, by the page's own clock; a page on its way out has none to give.
        if (type === "auth" && presence === false) {
          page.evaluate(() => Date.now()).then((serverNowMs) => { line.send(JSON.stringify({ type: "conversation.caughtUp", cursor: 1, serverNowMs })); }, () => undefined);
        }
      });
    });
    const colleagueChangesIt = (): void => {
      for (const line of lines) line.send(JSON.stringify({ type: "diary.event", kind: "booking.update", bookingId: "50000000-0000-4000-8000-000000000003", actorUserId: null, at: NOW.toISOString() }));
    };
    await openBoard(page, "/hallkeeper/today", NOW);
    const unavailable = { status: 503, json: { error: "Unavailable", code: "UNAVAILABLE" } };
    // Everything else the board asks for is there, so the one notice is about the day: with the florist late, whom the sentence names.
    await page.route(`${API}/venues/${VENUE}/rota/week?**`, (route) => {
      void route.fulfill(restReads ? { json: { data: RotaWeekSchema.parse({
        venueId: VENUE, timeZone: "Europe/London", weekStart: new URL(route.request().url()).searchParams.get("start"), from: NOW.toISOString(), to: NOW.toISOString(),
        access: "read", people: [], records: [], shifts: [], unavailability: [], rooms: [], accounts: [],
      }) } } : unavailable);
    });
    await page.route(`${API}/venues/${VENUE}/observations?**`, (route) => { void route.fulfill(restReads ? { json: { data: [] } } : unavailable); });
    await page.route(`${API}/venues/${VENUE}/requests?**`, (route) => {
      void route.fulfill(restReads ? { json: { data: chairsWanted ? [wanted(3, "50000000-0000-4000-8000-000000000003", ROOMS[1], "chairs", 4, at("12:58"))] : [] } } : unavailable);
    });
    const notes = ThreadSchema.parse({
      id: "56000000-0000-4000-8000-000000000001", venueId: VENUE, audience: "staff-private", subject: "booking", bookingId: "50000000-0000-4000-8000-000000000003",
      eventId: null, requestId: null, subjectUserId: null, title: null, createdByUserId: null, messageCount: 1, lastMessageAt: at("12:50"), lastCursor: 1, createdAt: at("12:50"),
    });
    await page.route(`${API}/venues/${VENUE}/threads?**`, (route) => { void route.fulfill(restReads ? { json: { data: [notes] } } : unavailable); });
    await page.route(`${API}/threads/${notes.id}/messages?**`, (route) => {
      void route.fulfill(restReads ? { json: { data: { thread: notes, cursor: 1, serverNowMs: NOW.getTime(), messages: [MessageSchema.parse({
        id: "57000000-0000-4000-8000-000000000001", threadId: notes.id, cursor: 1, kind: "text", authorUserId: null, authorName: "Graham", authorRole: "staff",
        body: "The lift is back.", createdAt: at("12:50"), receipts: [],
      })] } } } : unavailable);
    });
    await page.route(`${API}/venues/${VENUE}/supplier-arrivals?**`, (route) => {
      void route.fulfill(doorReads ? { json: { data: [SupplierArrivalSchema.parse({
        id: "52000000-0000-4000-8000-000000000009", venueId: VENUE, bookingId: "50000000-0000-4000-8000-000000000003",
        supplierName: "Thistle Flowers", category: "florist", arrivesAt: at("12:40"), leavesBy: null, entrance: null, contact: null, note: null,
        arrivedAt: null, arrivedByName: null, leftAt: null, leftByName: null, revision: 1, updatedAt: at("09:00"),
      })] } } : unavailable);
    });
    await checksToTick(page);
    await page.route(`${API}/venues/${VENUE}/building-checks?**`, async (route) => {
      if (doorReads) await route.fallback();
      else await route.fulfill(unavailable);
    });
    await page.route(`${API}/calendar?**`, async (route) => {
      dayAsked = back.has("the day's");
      await dayComes;
      if (dayReads) await route.fallback();
      else await route.fulfill(unavailable);
    });
    const foot = page.locator(".dayboard-foot");
    /** Where everything somebody reads or presses stands on the page, by what it is: seen from the top of the page, since a line
     *  that keeps itself in the window stands lower on a page scrolled further, and left as far down as it was. At once: the
     *  app's pages glide where a script scrolls them, unless motion is reduced, and a look on the way would find them moving. */
    const places = (): Promise<Record<string, readonly number[]>> => page.evaluate(() => {
      const found: Record<string, readonly number[]> = {};
      const down = window.scrollY;
      window.scrollTo({ top: 0, behavior: "instant" });
      document.querySelectorAll(".dayboard-overline, .dayboard-days button, .dayboard-day-field, .dayboard-summary, .dayboard-next, .dayboard-count, .dayboard-building, .dayboard-rooms-head, .dayboard-room, .dayboard-slab, .dayboard-today-toggle, .dayboard-legend-toggle")
        .forEach((part, index) => {
          const box = part.getBoundingClientRect();
          if (box.width > 0) found[`${String(index)} ${part.className}`] = [Math.round(box.left), Math.round(box.top)];
        });
      window.scrollTo({ top: down, behavior: "instant" });
      return found;
    });
    /** How high the day's sentence stands at each width a page can give it: a word less or more takes a line at some of them. */
    const sentenceHeights = (): Promise<readonly number[]> => page.evaluate(async () => {
      await document.fonts.ready;
      const place = document.querySelector<HTMLElement>(".dayboard-headline");
      if (place === null) throw new Error("The day has no sentence");
      const heights: number[] = [];
      for (let width = 160; width <= 640; width += 1) {
        place.style.width = `${String(width)}px`;
        heights.push(place.offsetHeight);
      }
      place.style.width = "";
      return heights;
    });
    const tags = page.locator(".dayboard-duty");
    const tagWidths = (): Promise<readonly number[]> => tags.evaluateAll((found) => found.map((tag) => Math.round(tag.getBoundingClientRect().width * 10) / 10));
    const opened = page.getByRole("region", { name: "Saloon: Drinks reception" });
    /** Where in the opened function each thing to press or to write in stands, and how large it is. */
    const inside = (): Promise<readonly string[]> => opened.evaluate((slip) => {
      const from = slip.getBoundingClientRect();
      return [...slip.querySelectorAll("a, button, input, textarea")].flatMap((part) => {
        const box = part.getBoundingClientRect();
        const words = part.textContent ?? "";
        const name = part.getAttribute("aria-label") ?? (words === "" ? part.tagName : words);
        return box.width === 0 ? [] : [`${name} ${[box.left - from.left, box.top - from.top, box.width, box.height].map(Math.round).join(" ")}`];
      });
    });

    // The laptop at the desk, and the smallest phone, where words go over one line more first.
    for (const size of [{ width: 1366, height: 768 }, { width: 320, height: 640 }]) {
      await test.step(`${String(size.width)} wide`, async () => {
        await page.setViewportSize(size);
        await page.clock.setSystemTime(NOW);
        await page.reload();
        await expect(page.getByText("Live · updated 13:0", { exact: false })).toBeVisible();
        await expect(page.locator(".dayboard-summary")).toContainText("Thistle Flowers is late");
        await expect(page.locator(".dayboard-building")).toContainText("opening 0 of 2");
        const atRest = await places();
        expect(Object.keys(atRest).length).toBeGreaterThan(10);
        await expect(tags).toContainText(["Supplier late"]);
        const heights = await sentenceHeights();
        const widths = await tagWidths();
        await expect(foot.getByRole("status")).toHaveText("");

        // A finger is on its way to the Drinks reception when the day cannot be read again: the tap lands on it.
        const slab = page.getByRole("button", { name: /^Drinks reception,/u });
        await slab.scrollIntoViewIfNeeded();
        const aim = await slab.boundingBox();
        if (aim === null) throw new Error("The Drinks reception is not on the board");
        dayReads = false;
        colleagueChangesIt();
        await expect(foot.getByRole("status")).toHaveText(/^Couldn’t refresh at 13:0\d\./u);
        await expect(foot.getByRole("status")).toBeInViewport({ ratio: 1 });
        expect(await places()).toEqual(atRest);
        if (size.width > 1_000) {
          // The panel beside the rooms stands still in the window: nobody can scroll its words out from under the notice.
          const words = await page.locator(".dayboard-panel figcaption > :last-child").boundingBox();
          const notice = await foot.locator(".dayboard-strip").boundingBox();
          if (words === null || notice === null) throw new Error("No room is pictured beside the board");
          expect(words.y + words.height, "the picture's words end above the notice").toBeLessThanOrEqual(notice.y);
        }
        await page.mouse.click(aim.x + aim.width / 2, aim.y + Math.min(20, aim.height / 2));
        await expect(opened).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(opened).toBeHidden();
        expect(await places()).toEqual(atRest);

        // Pressed at the foot with the page far down, it reads the day and leaves the page where it is.
        await page.evaluate(() => { window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }); });
        const again = foot.getByRole("button", { name: "Try again" });
        await again.focus();
        const read = await page.evaluate(() => window.scrollY);
        dayReads = true;
        await page.keyboard.press("Enter");
        await expect(foot.getByRole("status")).toHaveText("");
        await expect(page.locator(".dayboard-summary")).toBeFocused();
        expect(await page.evaluate(() => window.scrollY)).toBe(read);
        expect(await places()).toEqual(atRest);

        // Neither who is due at the door nor the building's checks can be read again: said there too, and not in the building's own
        // line, which on a phone went over two lines for it and put every room 51 pixels further down.
        doorReads = false;
        await page.clock.runFor(61_000);
        await expect(foot.getByRole("status")).toHaveText(/^Couldn’t read again: the suppliers and the building’s checks\. Shown as read at 13:0\d(?: or later)?\. The board keeps trying\.$/u);
        await expect(page.locator(".dayboard-summary")).toContainText("Thistle Flowers was due at 12:40");
        expect(await places()).toEqual(atRest);
        // The sentence has fewer words now and the tag on the room fewer letters: neither gives up the room it had, at any width.
        await expect(tags).toContainText(["Supplier due"]);
        expect(await sentenceHeights()).toEqual(heights);
        expect(await tagWidths()).toEqual(widths);
        doorReads = true;
        await foot.getByRole("button", { name: "Try again" }).click();
        await expect(foot.getByRole("status")).toHaveText("");
        expect(await places()).toEqual(atRest);

        // Two colleagues open the day too: by name where there is room for it.
        for (const line of lines) {
          line.send(JSON.stringify({ type: "presence", users: ["Elaine Gray", "Morag Baird"].map((name, index) => ({ userId: `e2e-user-colleague-${String(index)}`, name, role: "staff" })) }));
        }
        await expect(page.locator(".dayboard-presence-names")).toHaveText("Also watching: Elaine Gray, Morag Baird");
        await expect(page.locator(".dayboard-presence-first")).toBeVisible({ visible: size.width < 600 });
        await expect(page.locator(".dayboard-presence-first")).toHaveText("with Elaine Gray");
        await expect(page.locator(".dayboard-presence-more")).toBeVisible({ visible: size.width < 600 });
        await expect(page.locator(".dayboard-presence-more")).toHaveText("+ 1");
        expect(await places()).toEqual(atRest);

        // The line is lost for longer than a minute, which the board tells by its clock's whole minutes, and comes back. Who is
        // due and the checks cannot be read either: a browser says it is online before its first requests get through.
        lineUp = false;
        doorReads = false;
        for (const line of lines) await line.close();
        lines.clear();
        await expect(page.locator(".dayboard-status")).toContainText("reconnecting…");
        await page.clock.runFor(125_000);
        await expect(foot.getByRole("status")).toHaveText(/^Offline since 13:0\d · reconnecting\. Showing the day as last read; the words still stand\.$/u);
        await expect(foot.getByRole("status")).toBeInViewport({ ratio: 1 });
        expect(await unreadableText(page, ".dayboard-foot", "the foot of the board")).toEqual([]);
        expect(await places()).toEqual(atRest);
        let letItCome = (): void => undefined;
        dayComes = new Promise((come) => { letItCome = come; });
        dayAsked = false;
        back.clear();
        lineUp = true;
        await expect.poll(async () => { await page.clock.runFor(5_000); return dayAsked && back.size === 2; }, { intervals: [50], timeout: 15_000 }).toBe(true);
        // They are asked for again with the day, not at their own next minute: from here on the page's clock stands still.
        doorReads = true;
        await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1_000));
        letItCome();
        await expect(foot.getByRole("status")).toHaveText("");
        await page.clock.resume();
        expect(await places()).toEqual(atRest);

        // With the function open and a note begun in it, the line comes back to a server that can read out nothing. Each part
        // said so above its own buttons, and put Seen, Send and the box being written in up to 98 pixels further down.
        chairsWanted = true;
        await page.reload();
        await slab.click();
        const note = opened.getByRole("textbox", { name: "Note to the floor" });
        await note.fill("Chairs are");
        await expect(opened.getByRole("button", { name: "Seen", exact: true })).toBeVisible();
        await expect(opened.getByText("The lift is back.")).toBeVisible();
        // The day is read in one minute and tried in vain in a later one: from when it is, is said only where that is not the
        // minute of the try. Live is said once the read that the line itself asks for has ended, so none comes after it.
        await expect(page.locator(".dayboard-status")).toContainText("Live · updated 13:0");
        await page.clock.runFor(61_000);
        const before = await inside();
        dayReads = false;
        doorReads = false;
        restReads = false;
        for (const line of lines) await line.close();
        await page.clock.runFor(70_000);
        await expect(foot.getByRole("status")).toHaveText(/^Couldn’t refresh at 13:\d\d\. Showing .* at 13:\d\d or later\. The board keeps trying\.$/u);
        // Of whatever is old in it, its own line says from when it is.
        await expect(opened.getByText(/^(?:Messages )?as read at 13:\d\d$/u)).toHaveCount(4);
        expect(await inside()).toEqual(before);
        await expect(note).toHaveValue("Chairs are");
        dayReads = true;
        doorReads = true;
        restReads = true;
        await foot.getByRole("button", { name: "Try again" }).click();
        await expect(foot.getByRole("status")).toHaveText("");
        // The notes are asked for again by themselves.
        await page.clock.runFor(31_000);
        await expect(opened.getByText(/as read at/u)).toHaveCount(0);
        expect(await inside()).toEqual(before);
        await note.fill("");
        await opened.press("Escape");
        await expect(opened).toBeHidden();
        chairsWanted = false;
      });
    }
  });

  test("marks a Diary move on its slot, says what changed in the panel, and hands the keyboard on once Got it lands", async ({ page }) => {
    const CHANGE = "90000000-0000-4000-8000-000000000001";
    const DINNER = "50000000-0000-4000-8000-000000000002";
    let acknowledged = false;
    await openBoard(page);
    await linkTheSheet(page);
    // The Chamber dinner was moved an hour later in the Diary this morning, and nobody on the floor has it yet.
    await page.route(`${API}/events/awaiting-acknowledgement?**`, (route) => {
      void route.fulfill({ json: { data: [EventAwaitingAcknowledgementSchema.parse({
        eventId: EVENT, truncated: false,
        changes: acknowledged ? [] : [{
          id: CHANGE, eventId: EVENT, venueId: VENUE, configurationId: null, proposalId: null, handoffPackId: null,
          actorUserId: null, actorRole: "staff", actorLabel: "Diary desk", sourceKind: "event", sourceId: DINNER,
          title: "Times moved", summary: "Grand Hall: 1 h later.",
          beforeSummary: "Grand Hall, Sat 3 Oct, 17:00 to 22:00", afterSummary: "Grand Hall, Sat 3 Oct, 18:00 to 23:00",
          affectedSurfaces: ["timings"], audienceRoles: ["staff", "hallkeeper"], riskLevel: "attention",
          requiresHallkeeperAcknowledgement: true, createdAt: at("10:00"),
          movedTo: { spaceId: ROOMS[0][0], startsAt: at("18:00"), endsAt: at("23:00") }, eventWide: false,
        }],
        lastAcknowledgement: acknowledged ? { at: at("13:00"), by: "E2E Hallkeeper", byUserId: null } : null,
      })] } });
    });
    // Got it is held at the server until the board has been seen to keep it pressable and focused.
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => { release = resolve; });
    await page.route(`${API}/events/${EVENT}/change-acknowledgements`, async (route) => {
      if (route.request().method() !== "POST") { await route.fallback(); return; }
      await held;
      acknowledged = true;
      await route.fulfill({ status: 201, json: { data: HallkeeperAcknowledgementSchema.parse({
        id: "91000000-0000-4000-8000-000000000001", changeId: CHANGE, eventId: EVENT,
        acknowledgedBy: "92000000-0000-4000-8000-000000000001", acknowledgedByRole: "hallkeeper", note: null, createdAt: at("13:00"),
      }) } });
    });
    await page.reload();

    // The mark is on the slot, in its spoken name as on its face.
    const slab = page.getByRole("button", { name: /^Chamber dinner,.*changed, a change to read/u });
    await expect(slab).toBeVisible();
    await expect(slab).toContainText("Changed");
    await slab.click();
    const changes = page.getByRole("region", { name: "What changed" });
    await expect(changes.getByText("Times moved")).toBeVisible();
    await expect(changes.getByText("Grand Hall, Sat 3 Oct, 17:00 to 22:00")).toBeVisible();
    await expect(changes.getByText("Grand Hall, Sat 3 Oct, 18:00 to 23:00")).toBeVisible();

    // Pressed from the keyboard, Got it says it is sending, stays pressable, and keeps the keyboard.
    const gotIt = changes.getByRole("button", { name: "Got it" });
    await gotIt.focus();
    await page.keyboard.press("Enter");
    await expect(gotIt).toHaveAttribute("aria-busy", "true");
    expect(await gotIt.evaluate((button) => (button as HTMLButtonElement).disabled)).toBe(false);
    await expect(gotIt).toBeFocused();
    release();
    // Once it lands the changes leave, and the keyboard goes to who has them, not to the page.
    await expect(changes).toHaveCount(0);
    const seenBy = page.locator(".dayboard-changes-seen");
    await expect(seenBy).toContainText("last acknowledged a change to this event");
    await expect(seenBy).toBeFocused();
    // The mark leaves the slot, whose spoken name no longer says it has a change to read.
    await expect(page.locator(".dayboard-slab").filter({ hasText: "Chamber dinner" })).not.toContainText("Changed");
    expect(await unreadableText(page, ".dayboard", "what changed, acknowledged")).toEqual([]);
  });

  test("wears the dark register on the wall, without the day controls, readable from across the room", async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await openBoard(page, "/hallkeeper/today?register=wall");
    await expect(page.getByRole("main", { name: "The Day Board, wall display" })).toBeVisible();
    await expect(page.locator(".dayboard")).toHaveAttribute("data-register", "wall");
    await expect(page.getByRole("button", { name: "Previous day" })).toHaveCount(0);
    const doors = page.locator('[data-signal="amber-deep"] .dayboard-signal');
    const guests = page.locator('[data-signal="amber"] .dayboard-signal');
    await expect(doors).toBeVisible();
    await expect(guests).toBeVisible();
    const colour = (edge: HTMLElement | SVGElement): string => getComputedStyle(edge).borderLeftColor;
    expect(await doors.evaluate(colour)).not.toBe(await guests.evaluate(colour));
    await expect(page.locator(".dayboard-slab[data-state='live'] .dayboard-verb-words")).toHaveText("LIVE · 30 min elapsed");
    expect(await unreadableText(page, ".dayboard", "the wall")).toEqual([]);
    await page.screenshot({ path: test.info().outputPath("wall-timetable.png") });

    // The wall says what each room is asked for next, never the running order's own words or a supplier's; and a short
    // wall keeps that line inside its room, with what comes then still in it.
    await askEveryRoom(page);
    await page.reload();
    const duties = page.locator(".dayboard-duty");
    await expect(duties).toHaveText(["Ends in 12 min", "Phase in 8 min"]);
    await expect(page.locator(".dayboard")).not.toContainText("Toasts");
    expect(await unreadableText(page, ".dayboard", "the wall's instructions")).toEqual([]);
    await page.screenshot({ path: test.info().outputPath("wall-instructions.png") });
    await page.setViewportSize({ width: 1280, height: 720 });
    await expect(duties).toHaveCount(2);
    expect(await unreadableText(page, ".dayboard", "a short wall's instructions")).toEqual([]);
    await page.screenshot({ path: test.info().outputPath("short-wall-instructions.png") });
    expect(await cutOnTheWall(page)).toEqual([]);

    // Every room at risk with a long reason: the reason gives way, and what comes then stays whole.
    await crowdTheWall(page);
    for (const [width, height] of [[1920, 1080], [1280, 720]] as const) {
      await page.setViewportSize({ width, height });
      await page.reload();
      await expect(page.locator(".dayboard-slab-why")).toHaveCount(4);
      await expect(page.locator(".dayboard-then")).toHaveText(ROOMS.map(() => /^then 14:00 · Incorporation of Hammermen annual dinner/u));
      expect(await cutOnTheWall(page)).toEqual([]);
      expect(await unreadableText(page, ".dayboard", `a crowded wall, ${String(height)} high`)).toEqual([]);
      await page.screenshot({ path: test.info().outputPath(`crowded-wall-${String(height)}.png`) });
    }
  });
});
