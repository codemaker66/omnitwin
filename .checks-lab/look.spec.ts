import { expect, test, type Page } from "@playwright/test";
import {
  BuildingChecksDaySchema, CalendarResponseSchema, DecideGangwaysSchema, GANGWAY_REFUSALS, GangwaysPlanSchema, GangwaysWaitingSchema, OPERATING_SETTINGS_DEFAULTS, ReviewGangwaysSchema,
  RotaWeekSchema, SCOTTISH_GANGWAY_GUIDANCE, type GangwayPlace, type GangwayPlaceDecision, type GangwaysPlan, type GangwaysWaiting,
} from "@omnitwin/types";
import { unreadableText } from "./support/readability.js";

// Pictures of a hallkeeper's tight gangways: the Day Board's line (one layout, several, twenty-three, none), the slot of the event, and the page
// in every state that somebody can meet, at 320, 390, 768 and 1440 px. Neither the board nor the page has a dark look: both are the
// workspace's ivory and forest whatever the device asks for. Put beside the browser stories (packages/web/e2e/) to run; LAB_OUT names the
// folder. Every name is made up, and so is where the tables stand. Each picture is also read: nothing under 12 px or 4.5 to 1, no press
// lower than 44 px, nothing wider than the screen.
test.use({ locale: "en-GB", timezoneId: "Europe/London", launchOptions: { args: ["--lang=en-GB"] }, serviceWorkers: "block" });
const OUT = process.env["LAB_OUT"] ?? "test-results";
const API = "http://localhost:3001";
const WIDTHS = [320, 390, 768, 1440] as const;
const id = (n: number): string => `00000000-0000-4000-8000-${String(990_000 + n).padStart(12, "0")}`;
const [VENUE, HALL, SALOON, LAYOUT, VERSION, NEWER, WEDDING] = [id(1), id(2), id(3), id(4), id(5), id(6), id(7)];
const NOW = "2027-01-08T21:10:00.000Z";
const at = (hhmm: string, day = "2027-01-08"): string => new Date(`${day}T${hhmm}:00.000Z`).toISOString();

const DAY = CalendarResponseSchema.parse({
  venueId: VENUE, range: { from: at("00:00"), to: at("00:00", "2027-01-09") },
  rooms: [{ id: HALL, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 }, { id: SALOON, name: "Saloon", slug: "saloon", sortOrder: 1 }],
  entries: [[id(21), HALL, "Chamber dinner", "18:00", "23:00", WEDDING], [id(22), SALOON, "Choir rehearsal", "19:00", "21:30", null]].map(([bookingId, spaceId, title, from, to, eventId]) => ({
    entryType: "booking", id: bookingId, spaceId, kind: "ink", status: "active", state: "ink", title, eventType: "dinner", startsAt: at(from ?? ""), endsAt: at(to ?? ""), rank: null, jointFlag: false,
    decisionAt: null, ownerUserId: null, nextAction: null, nextActionDueAt: null, eventId, seriesId: null, guestCount: 120,
  })),
  conflicts: { conflicts: [], checks: { inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" }, turnaround: { status: "checked", uncoveredPairCount: 0, detail: "All gaps covered." } } },
});
const FLOOR_WEEK = RotaWeekSchema.parse({ venueId: VENUE, timeZone: "Europe/London", weekStart: "2027-01-04", from: at("00:00", "2027-01-04"), to: at("00:00", "2027-01-11"), access: "read", people: [], records: [], unavailability: [], rooms: [], accounts: [], shifts: [] });

const layout = (n: number, name: string, startsAt: string | null, gangways: number, room = "Grand Hall", eventId: string | null = null): GangwaysWaiting["layouts"][number] =>
  ({ configurationId: n === 0 ? LAYOUT : id(100 + n), name, eventId, startsAt, roomId: room === "Saloon" ? SALOON : HALL, roomName: room, gangways });
const ONE = [layout(0, "Anderson wedding", at("14:00", "2027-01-09"), 2)];
const SEVERAL = [...ONE, layout(1, "Incorporation of Bonnetmakers and Dyers, candlemas dinner and dance", at("18:30", "2027-02-05"), 1), layout(2, "Spring supper", null, 4, "Saloon")];
const TONIGHT = [layout(0, "Chamber dinner", at("18:00"), 1, "Grand Hall", WEDDING)];

let made = 0;
const decided = (decision: GangwayPlaceDecision["decision"], more: Partial<GangwayPlaceDecision> = {}): GangwayPlaceDecision =>
  ({ id: id(3000 + (made += 1)), decision, note: null, by: "Graham Hall", mine: true, at: at("21:04"), version: 2, widthM: 0.7, ...more });
function tight(key: string, gangway: string, table: string, widthM: number, [x1, z1, x2, z2]: readonly [number, number, number, number], decision: GangwayPlaceDecision | null): GangwayPlace {
  return { id: `gangway:${key}`, gangway, widthM, guidance: SCOTTISH_GANGWAY_GUIDANCE, sides: [gangway, `${table}'s chairs`], decision, location: { kind: "polygon", points: [{ x: x1, z: z1 }, { x: x2, z: z1 }, { x: x2, z: z2 }, { x: x1, z: z2 }] } };
}
const places = (windows: GangwayPlaceDecision | null, door: GangwayPlaceDecision | null): GangwayPlace[] => [
  tight("zMin:t-1+wall:zMin", "the window wall", "Table 1", 0.66, [2.1, 0, 3.9, 1.1], windows), tight("zMin:t-2+wall:zMin", "the window wall", "Table 2", 0.72, [7.1, 0, 8.9, 1.1], windows),
  tight("xMax:t-8+wall:xMax", "the door wall", "Table 8", 0.9, [19.9, 6.6, 21, 8.4], door),
];
const NOTE = "The door opens into this chair";
/** Ten chairs round each of eight numbered tables, and a top table with a name. */
const FLOOR_PLAN: NonNullable<NonNullable<GangwaysPlan["version"]>["floorPlan"]> = {
  coordinateSpace: "real_m_v1", outline: [{ x: 0, z: 0 }, { x: 21, z: 0 }, { x: 21, z: 10.5 }, { x: 0, z: 10.5 }],
  objects: [
    ...Array.from({ length: 8 }, (_, index) => ({ x: 3 + (index % 4) * 5, z: 3 + Math.floor(index / 4) * 4.5, index })).flatMap(({ x, z, index }) => [
      { objectId: id(400 + index), assetDefinitionId: id(90), name: "Round table", category: "table", x, z, rotationY: 0, scale: 1, widthM: 1.83, depthM: 1.83, collisionType: "cylinder" as const, label: `Table ${String(index + 1)}` },
      ...Array.from({ length: 10 }, (_, seat) => ({ objectId: id(500 + index * 10 + seat), assetDefinitionId: id(91), name: "Banquet chair", category: "chair", x: x + 1.25 * Math.sin((seat * Math.PI) / 5), z: z + 1.25 * Math.cos((seat * Math.PI) / 5),
        rotationY: (seat * Math.PI) / 5, scale: 1, widthM: 0.42, depthM: 0.5, collisionType: "box" as const })),
    ]),
    { objectId: id(480), assetDefinitionId: id(92), name: "Trestle", category: "table", x: 10.5, z: 9.6, rotationY: 0, scale: 1, widthM: 5.4, depthM: 0.76, collisionType: "box" as const, label: "Top table" },
  ],
};

interface House {
  waiting: readonly GangwaysWaiting["layouts"][number][];
  total: number | null;
  status: GangwaysPlan["reviewStatus"];
  places: GangwayPlace[];
  version: number;
  plan: "answers" | "waits" | "older server" | "refused" | "cut off";
  press: "takes it" | "is cut off" | "somebody was first" | "is made and cut off";
  down: boolean;
}
async function visit(page: Page, width: number, given: Partial<House>, address: string): Promise<House> {
  const house: House = { waiting: ONE, total: null, status: "submitted", places: places(null, null), version: 2, plan: "answers", press: "takes it", down: false, ...given };
  await page.setViewportSize({ width, height: width < 760 ? 844 : 900 });
  await page.clock.setFixedTime(new Date(NOW));
  await page.addInitScript((venueId) => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: { id: "e2e-user-hallkeeper", email: "hallkeeper@e2e.test", role: "hallkeeper", platformRole: "none", venueId, name: "Graham Hall" }, writable: false });
  }, VENUE);
  await page.routeWebSocket(`${API.replace(/^http/u, "ws")}/ws/diary`, () => undefined);
  const gangways = (): unknown => ReviewGangwaysSchema.parse({ snapshotId: house.version === 2 ? VERSION : NEWER, version: house.version, measured: true, mayDecide: house.status === "submitted" || house.status === "under_review", withVenue: false, places: house.places });
  const plan = (): unknown => GangwaysPlanSchema.parse({
    reviewStatus: house.status, timeZone: "Europe/London", layoutName: "Dinner, final", event: { id: WEDDING, name: "Anderson wedding", startsAt: at("14:00", "2027-01-09") }, roomName: "Grand Hall",
    version: house.status === "withdrawn" ? null : { snapshotId: house.version === 2 ? VERSION : NEWER, version: house.version, sentBy: "Fiona Grant", sentAt: at("15:02"), floorPlan: FLOOR_PLAN },
  });
  await page.route(`${API}/**`, async (route) => {
    const request = route.request(), { pathname, searchParams } = new URL(request.url());
    const data = (value: unknown, status = 200): Promise<void> => route.fulfill({ status, json: { data: value } });
    const refuse = (status: number, code: string, error: string, more: object = {}): Promise<void> => route.fulfill({ status, json: { error, code, ...more } });
    if (house.down) return route.abort("connectionreset");
    if (pathname === `/configurations/${LAYOUT}/review/gangways` && request.method() === "POST") {
      const key = request.headers()["idempotency-key"] ?? "", press = DecideGangwaysSchema.parse(request.postDataJSON());
      const write = (by: string, mine: boolean): void => {
        house.places = house.places.map((place) => (press.places.some((one) => one.id === place.id) ? { ...place, decision: decided(mine ? press.decision : "denied", { note: mine ? press.note ?? null : "Too tight for the service", by, mine, widthM: place.widthM, ...(mine ? { press: key } : {}) }) } : place));
      };
      if (house.press === "is cut off") { house.down = true; return route.abort("connectionreset"); }
      if (house.press === "somebody was first") { write("Catherine Tait", false); return refuse(409, GANGWAY_REFUSALS.decidedSince, "Catherine Tait decided on the window wall after this page read it. Nothing was saved now. Read it, then decide.", { details: gangways() }); }
      write("Graham Hall", true);
      if (house.press === "is made and cut off") { house.down = true; return route.abort("connectionreset"); }
      return data(gangways(), 201);
    }
    switch (pathname) {
      case `/configurations/${LAYOUT}/review/gangways`:
        // A layout that its planner has back is theirs: a hallkeeper is given no version of it.
        if (house.status === "withdrawn") return refuse(404, "SNAPSHOT_NOT_FOUND", "No snapshot available");
        return house.plan === "refused" ? refuse(403, "FORBIDDEN", "Insufficient permissions") : data(gangways());
      case `/configurations/${LAYOUT}/review/gangways/plan`:
        if (house.plan === "waits") return undefined;
        if (house.plan === "cut off") return route.abort("connectionreset");
        if (house.plan === "refused") return refuse(403, "FORBIDDEN", "Insufficient permissions");
        return house.plan === "older server" ? refuse(404, "NOT_FOUND", `Route GET ${pathname} not found.`) : data(plan());
      case "/configurations/reviews/gangways-waiting": return data(GangwaysWaitingSchema.parse({ layouts: house.waiting, total: house.total ?? house.waiting.length }));
      case "/calendar": return data(DAY);
      case `/venues/${VENUE}`: return data({ id: VENUE, name: "Trades Hall Glasgow", slug: "trades-hall-glasgow", address: "85 Glassford Street", logoUrl: null, brandColour: null, timezone: "Europe/London", spaces: [] });
      case `/venues/${VENUE}/operating-settings`: return data(OPERATING_SETTINGS_DEFAULTS);
      case `/venues/${VENUE}/rota/week`: return data(FLOOR_WEEK);
      case `/venues/${VENUE}/building-checks`: return data(BuildingChecksDaySchema.parse({ day: searchParams.get("day"), opening: [], lockup: [] }));
      case "/notifications/unread-count": return data({ unread: 0 });
      case `/venues/${VENUE}/notes`: return data({ notes: [], older: null });
      case "/notifications": case "/events/awaiting-acknowledgement": case `/venues/${VENUE}/supplier-arrivals`: case `/venues/${VENUE}/observations`: case `/venues/${VENUE}/requests`: return data([]);
      default: return route.abort("connectionrefused");
    }
  });
  await page.goto(address);
  return house;
}

/** The picture, and what is wrong with it. */
async function look(page: Page, name: string, width: number, scope: string): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `${OUT}/${name}-${String(width)}.png`, fullPage: true });
  const low = await page.locator(scope).locator("a:visible, button:visible, textarea:visible").evaluateAll((all) => all
    .map((one) => [one.getAttribute("aria-label") ?? one.textContent ?? "", Math.round(one.getBoundingClientRect().height * 10) / 10] as const).filter(([, tall]) => tall < 44).map(([words, tall]) => `${words}: ${String(tall)} px`));
  // Letters of a drawing have the size that the drawing gives them.
  const small = await page.locator(scope).locator("svg.rev-plan__thumb text").evaluateAll((all) => all.map((one) => {
    const matrix = (one as SVGTextElement).getScreenCTM();
    return [one.textContent ?? "", Math.round(Number.parseFloat(getComputedStyle(one).fontSize) * (matrix?.a ?? 0) * 10) / 10] as const;
  }).filter(([, px]) => px < 12).map(([words, px]) => `${words}: ${String(px)} px`));
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect.soft(low, `${name} at ${String(width)}: presses lower than a finger`).toEqual([]);
  expect.soft(small, `${name} at ${String(width)}: letters on the plan`).toEqual([]);
  expect.soft(wide, `${name} at ${String(width)}: wider than the screen by`).toBeLessThanOrEqual(0);
  expect.soft(await unreadableText(page, scope, `${name} at ${String(width)}`)).toEqual([]);
}

const PAGE = `/hallkeeper/gangways/${LAYOUT}`;
const rooms = (page: Page): Promise<void> => expect(page.locator(".dayboard-rooms")).toBeVisible({ timeout: 30_000 });
const there = (page: Page): Promise<void> => expect(page.locator(".rev-plan__plate text").first()).toBeVisible({ timeout: 30_000 });
const accept = (page: Page): Promise<void> => page.getByRole("button", { name: "Accept it: the window wall" }).click();

for (const width of WIDTHS) {
  test(`the Day Board at ${String(width)}`, async ({ page, context }) => {
    test.setTimeout(180_000);
    for (const [name, given] of [["board-none", { waiting: [] }], ["board-one", {}], ["board-several", { waiting: SEVERAL }], ["board-more-than-the-list", { waiting: SEVERAL, total: 23 }]] as const) {
      const board = await context.newPage();
      await visit(board, width, given, "/hallkeeper/today");
      await rooms(board);
      await look(board, name, width, ".dayboard-sheet > .dayboard-gangways, .dayboard-summary");
      const more = board.getByRole("button", { name: /^and \d+ more$/u });
      if (await more.count() > 0) { await more.click(); await look(board, `${name}-open`, width, ".dayboard-gangways"); }
      await board.close();
    }
    await visit(page, width, { waiting: TONIGHT }, "/hallkeeper/today");
    await rooms(page);
    await page.getByRole("button", { name: /^Chamber dinner,/u }).click();
    await expect(page.locator(".dayboard-slot-gangways")).toBeVisible();
    await look(page, "board-slot", width, ".dayboard-detail");
  });

  test(`the page at ${String(width)}`, async ({ context }) => {
    test.setTimeout(240_000);
    const scene = async (name: string, given: Partial<House>, act: (page: Page, house: House) => Promise<void>): Promise<void> => {
      const page = await context.newPage();
      const house = await visit(page, width, given, PAGE);
      await act(page, house);
      await look(page, name, width, ".hk-gangways");
      await page.close();
    };
    const say = (page: Page, words: string | RegExp): Promise<void> => expect(page.locator(".hk-gangways")).toContainText(words, { timeout: 30_000 });
    await scene("page-waiting", {}, there);
    await scene("page-half-decided", { places: places(decided("approved"), null) }, there);
    await scene("page-all-accepted", { places: places(decided("approved"), decided("approved")) }, (page) => say(page, "The office can approve the layout."));
    await scene("page-one-refused", { places: places(decided("approved"), decided("denied", { note: NOTE })) }, (page) => say(page, "sends the layout back with your note."));
    await scene("page-two-decided-by-the-office", { places: places(decided("adjustment-requested", { by: "Catherine Tait", mine: false, note: "Move the end table a chair's width off the wall" }), decided("denied", { note: NOTE })) }, (page) => say(page, "with the notes."));
    await scene("page-writing-a-note", {}, async (page) => { await there(page); await page.getByRole("button", { name: "Refuse it: the door wall" }).click(); await page.getByRole("textbox").fill(NOTE); });
    await scene("page-the-places", {}, async (page) => { await there(page); await page.getByRole("button", { name: "Show the 2 places" }).click(); });
    await scene("page-superseded", {}, async (page, house) => { await there(page); house.version = 3; house.places = places(null, null).slice(2); await context.setOffline(true); await context.setOffline(false); await say(page, "Version 3 was sent while you had version 2 open."); });
    await scene("page-newer-list-older-plan", {}, async (page, house) => {
      await there(page);
      house.version = 3; house.places = places(null, null).slice(2); house.plan = "cut off";
      await context.setOffline(true); await context.setOffline(false);
      await say(page, "The plan here is version 2, and these are the gangways of version 3. Deciding waits until both are of one version.");
      await expect(page.getByRole("button", { name: "Accept it: the door wall" })).toHaveAttribute("aria-disabled", "true");
    });
    await scene("page-offline", { press: "is made and cut off" }, async (page) => { await there(page); await accept(page); await say(page, "nobody can tell yet"); await say(page, "This page is as it was last read."); });
    await scene("page-somebody-was-first", { press: "somebody was first" }, async (page) => { await there(page); await accept(page); await say(page, "Catherine Tait decided on the window wall"); });
    await scene("page-approved", { status: "approved", places: places(decided("approved"), decided("approved")) }, (page) => say(page, "The layout is approved"));
    await scene("page-taken-back", { status: "withdrawn" }, (page) => say(page, "The planner took the layout back"));
    await scene("page-older-server", { plan: "older server" }, (page) => say(page, "cannot be decided on this page yet"));
    await scene("page-not-theirs", { plan: "refused" }, (page) => say(page, "may not decide"));
    await scene("page-not-read", { plan: "cut off" }, (page) => say(page, "The layout could not be read."));
    await scene("page-reading", { plan: "waits" }, (page) => say(page, "Reading the layout…"));
  });
}
