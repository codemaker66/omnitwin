import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  DecideGangwaysSchema, GANGWAY_REFUSALS, HallkeeperSheetV2Schema, SCOTTISH_GANGWAY_GUIDANCE, VALID_CONFIGURATION_REVIEW_TRANSITIONS, gangwaysHold, gangwaysHoldWords,
  type GangwayPlace, type GangwayPlaceDecision, type HallkeeperSheetV2, type ReviewGangways,
} from "@omnitwin/types";
import { unreadableOnPaper, unreadableText } from "./support/readability.js";

// Pictures of the tight gangways: on the reviews desk with a dinner for 120 as the planner's own button lays it (nine
// places along three walls, measured, not made up), in every state somebody can meet, at 390 and 1440 px wide; with one
// place, with none and with a layout that nobody measured; then on the setup sheet, on the screen and on paper. Put
// beside the browser stories (packages/web/e2e/) to run; LAB_OUT names the folder. Every name is made up.
test.use({ locale: "en-GB", timezoneId: "Europe/London", launchOptions: { args: ["--lang=en-GB"] }, serviceWorkers: "block" });
const OUT = process.env["LAB_OUT"] ?? "test-results";
const API = "http://localhost:3001";
const id = (n: number): string => `00000000-0000-4000-8000-${String(980_000 + n).padStart(12, "0")}`;
const [VENUE, ROOM, LAYOUT, VERSION, ME, EVENT] = [id(1), id(2), id(3), id(4), id(5), id(6)];
const NOW = "2026-10-03T12:00:00.000Z";

const KINDS = [["Round Table (White Cloth)","table",1.83,1.83,"cylinder"],["Velvet Banquet Chair","chair",0.42,0.58,"box"]] as const;
const PIECES = [[0,-8.408,-3.136,0],[1,-8.408,-4.391,3.142],[1,-7.671,-4.151,2.513],[1,-7.215,-3.524,1.885],[1,-7.215,-2.748,1.257],[1,-7.671,-2.12,0.628],[1,-8.408,-1.881,0],[1,-9.146,-2.12,-0.628],[1,-9.602,-2.748,-1.257],[1,-9.602,-3.524,-1.885],[1,-9.146,-4.151,-2.513],[0,-4.204,-3.136,0],[1,-4.204,-4.391,3.142],[1,-3.466,-4.151,2.513],[1,-3.011,-3.524,1.885],[1,-3.011,-2.748,1.257],[1,-3.466,-2.12,0.628],[1,-4.204,-1.881,0],[1,-4.942,-2.12,-0.628],[1,-5.398,-2.748,-1.257],[1,-5.398,-3.524,-1.885],[1,-4.942,-4.151,-2.513],[0,0,-3.136,0],[1,0,-4.391,3.142],[1,0.738,-4.151,2.513],[1,1.194,-3.524,1.885],[1,1.194,-2.748,1.257],[1,0.738,-2.12,0.628],[1,0,-1.881,0],[1,-0.738,-2.12,-0.628],[1,-1.194,-2.748,-1.257],[1,-1.194,-3.524,-1.885],[1,-0.738,-4.151,-2.513],[0,4.204,-3.136,0],[1,4.204,-4.391,3.142],[1,4.942,-4.151,2.513],[1,5.398,-3.524,1.885],[1,5.398,-2.748,1.257],[1,4.942,-2.12,0.628],[1,4.204,-1.881,0],[1,3.466,-2.12,-0.628],[1,3.011,-2.748,-1.257],[1,3.011,-3.524,-1.885],[1,3.466,-4.151,-2.513],[0,8.408,-3.136,0],[1,8.408,-4.391,3.142],[1,9.146,-4.151,2.513],[1,9.602,-3.524,1.885],[1,9.602,-2.748,1.257],[1,9.146,-2.12,0.628],[1,8.408,-1.881,0],[1,7.671,-2.12,-0.628],[1,7.215,-2.748,-1.257],[1,7.215,-3.524,-1.885],[1,7.671,-4.151,-2.513],[0,-6.306,0,0],[1,-6.306,-1.255,3.142],[1,-5.569,-1.015,2.513],[1,-5.113,-0.388,1.885],[1,-5.113,0.388,1.257],[1,-5.569,1.015,0.628],[1,-6.306,1.255,0],[1,-7.044,1.015,-0.628],[1,-7.5,0.388,-1.257],[1,-7.5,-0.388,-1.885],[1,-7.044,-1.015,-2.513],[0,-2.102,0,0],[1,-2.102,-1.255,3.142],[1,-1.364,-1.015,2.513],[1,-0.908,-0.388,1.885],[1,-0.908,0.388,1.257],[1,-1.364,1.015,0.628],[1,-2.102,1.255,0],[1,-2.84,1.015,-0.628],[1,-3.296,0.388,-1.257],[1,-3.296,-0.388,-1.885],[1,-2.84,-1.015,-2.513],[0,2.102,0,0],[1,2.102,-1.255,3.142],[1,2.84,-1.015,2.513],[1,3.296,-0.388,1.885],[1,3.296,0.388,1.257],[1,2.84,1.015,0.628],[1,2.102,1.255,0],[1,1.364,1.015,-0.628],[1,0.908,0.388,-1.257],[1,0.908,-0.388,-1.885],[1,1.364,-1.015,-2.513],[0,6.306,0,0],[1,6.306,-1.255,3.142],[1,7.044,-1.015,2.513],[1,7.5,-0.388,1.885],[1,7.5,0.388,1.257],[1,7.044,1.015,0.628],[1,6.306,1.255,0],[1,5.569,1.015,-0.628],[1,5.113,0.388,-1.257],[1,5.113,-0.388,-1.885],[1,5.569,-1.015,-2.513],[0,-4.204,3.136,0],[1,-4.204,1.881,3.142],[1,-3.466,2.12,2.513],[1,-3.011,2.748,1.885],[1,-3.011,3.524,1.257],[1,-3.466,4.151,0.628],[1,-4.204,4.391,0],[1,-4.942,4.151,-0.628],[1,-5.398,3.524,-1.257],[1,-5.398,2.748,-1.885],[1,-4.942,2.12,-2.513],[0,0,3.136,0],[1,0,1.881,3.142],[1,0.738,2.12,2.513],[1,1.194,2.748,1.885],[1,1.194,3.524,1.257],[1,0.738,4.151,0.628],[1,0,4.391,0],[1,-0.738,4.151,-0.628],[1,-1.194,3.524,-1.257],[1,-1.194,2.748,-1.885],[1,-0.738,2.12,-2.513],[0,4.204,3.136,0],[1,4.204,1.881,3.142],[1,4.942,2.12,2.513],[1,5.398,2.748,1.885],[1,5.398,3.524,1.257],[1,4.942,4.151,0.628],[1,4.204,4.391,0],[1,3.466,4.151,-0.628],[1,3.011,3.524,-1.257],[1,3.011,2.748,-1.885],[1,3.466,2.12,-2.513]] as const;
const PLACES = [["gangway:zMin:g-1+wall:zMin",0.614,"the window wall","the round's chairs",[[-9.486,-5.295],[-7.33,-5.295],[-7.33,-4.195],[-9.486,-4.195]]],["gangway:zMin:g-13+wall:zMin",0.614,"the window wall","the round's chairs",[[-5.282,-5.295],[-3.126,-5.295],[-3.126,-4.195],[-5.282,-4.195]]],["gangway:zMax:g-109+wall:zMax",0.614,"the door wall","the round's chairs",[[-5.282,4.195],[-3.126,4.195],[-3.126,5.295],[-5.282,5.295]]],["gangway:zMin:g-25+wall:zMin",0.614,"the window wall","the round's chairs",[[-1.078,-5.295],[1.078,-5.295],[1.078,-4.195],[-1.078,-4.195]]],["gangway:zMax:g-121+wall:zMax",0.614,"the door wall","the round's chairs",[[-1.078,4.195],[1.078,4.195],[1.078,5.295],[-1.078,5.295]]],["gangway:zMin:g-37+wall:zMin",0.614,"the window wall","the round's chairs",[[3.126,-5.295],[5.282,-5.295],[5.282,-4.195],[3.126,-4.195]]],["gangway:zMax:g-133+wall:zMax",0.614,"the door wall","the round's chairs",[[3.126,4.195],[5.282,4.195],[5.282,5.295],[3.126,5.295]]],["gangway:zMin:g-49+wall:zMin",0.614,"the window wall","the round's chairs",[[7.33,-5.295],[9.486,-5.295],[9.486,-4.195],[7.33,-4.195]]],["gangway:xMin:g-1+wall:xMin",0.625,"the fireplace wall","the round's chairs",[[-10.567,-4.509],[-10.567,-1.762],[-9.467,-1.762],[-9.467,-4.509]]]] as const;
const OUTLINE = [{ x: -10.567, z: -5.295 }, { x: 10.568, z: -5.295 }, { x: 10.568, z: 5.295 }, { x: -10.567, z: 5.295 }];

const FLOOR = {
  coordinateSpace: "real_m_v1", outline: OUTLINE,
  objects: PIECES.map(([kind, x, z, rotationY], n) => {
    const [name, category, widthM, depthM, collisionType] = KINDS[kind];
    return { objectId: id(1000 + n), assetDefinitionId: id(500 + kind), name, category, x, z, rotationY, scale: 1, widthM, depthM, collisionType };
  }),
};
const NINE: GangwayPlace[] = PLACES.map(([key, widthM, gangway, piece, points]) => ({
  id: key, widthM, gangway, guidance: SCOTTISH_GANGWAY_GUIDANCE, sides: [gangway, piece], decision: null,
  location: { kind: "polygon", points: points.map(([x, z]) => ({ x, z })) },
}));
const on = (side: string) => (place: GangwayPlace): boolean => place.id.startsWith(`gangway:${side}:`);
const WINDOWS = on("zMin"), DOORS = on("zMax");

let made = 0;
const decided = (decision: GangwayPlaceDecision["decision"], by: string | null, more: Partial<GangwayPlaceDecision> = {}): GangwayPlaceDecision => {
  made += 1;
  return { id: id(3000 + made), decision, note: null, by, mine: false, at: "2026-10-03T09:12:00.000Z", version: 3, widthM: 0.614, ...more };
};

type Press = "takes it" | "waits" | "is cut off" | "is made and cut off" | "signed out" | "somebody was first";
interface House {
  places: GangwayPlace[];
  measured: boolean;
  status: "submitted" | "under_review" | "changes_requested";
  reading: "answers" | "waits" | "is cut off";
  press: Press;
  /** What a colleague decides just before the approval arrives. */
  meanwhile: ((places: GangwayPlace[]) => GangwayPlace[]) | null;
}
const answer = (house: House): ReviewGangways => ({
  snapshotId: VERSION, version: 3, measured: house.measured, mayDecide: house.status !== "changes_requested", withVenue: false, places: house.places,
});

async function openDesk(page: Page, given: Partial<House>, width: number): Promise<House> {
  const house: House = { places: NINE, measured: true, status: "under_review", reading: "answers", press: "takes it", meanwhile: null, ...given };
  await page.setViewportSize({ width, height: width < 500 ? 844 : 900 });
  await page.clock.setFixedTime(new Date(NOW));
  await page.addInitScript(({ venueId, me }) => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", {
      value: { id: me, email: "catherine@reviews.test", role: "manager", platformRole: "none", venueId, name: "Catherine Tait" }, writable: false,
    });
  }, { venueId: VENUE, me: ME });
  await page.route(`${API}/**`, async (route) => {
    const request = route.request(), { pathname } = new URL(request.url());
    const data = (value: unknown, status = 200): Promise<void> => route.fulfill({ status, json: { data: value } });
    const refuse = (status: number, code: string, error: string, details?: unknown): Promise<void> => route.fulfill({ status, json: { error, code, details } });
    const under = `/configurations/${LAYOUT}/`;
    if (pathname === "/configurations/reviews/pending") {
      return data({ entries: [{
        id: LAYOUT, name: "Chamber dinner", venueId: VENUE, spaceId: ROOM, userId: id(7), reviewStatus: house.status, submittedAt: "2026-10-02T15:00:00.000Z", updatedAt: "2026-10-03T08:14:00.000Z",
        guestCount: 120, spaceName: "Grand Hall", plannerName: "Fiona Grant", eventStartsAt: "2026-11-20T18:30:00.000Z", stageSince: "2026-10-03T08:14:00.000Z", stageByName: "Catherine Tait",
      }] });
    }
    if (pathname === `${under}review/history`) {
      return data({ configurationId: LAYOUT, entries: [
        { id: id(21), configurationId: LAYOUT, fromStatus: "draft", toStatus: "submitted", changedByName: "Fiona Grant", note: null, createdAt: "2026-10-02T15:00:00.000Z" },
        { id: id(22), configurationId: LAYOUT, fromStatus: "submitted", toStatus: "under_review", changedByName: "Catherine Tait", note: null, createdAt: "2026-10-03T08:14:00.000Z" },
      ] });
    }
    if (pathname === `${under}review/available-transitions`) {
      return data({ configurationId: LAYOUT, currentStatus: house.status, availableTransitions: VALID_CONFIGURATION_REVIEW_TRANSITIONS[house.status], internalDemoReviewEligible: false });
    }
    if (pathname === `${under}snapshot/latest`) {
      return data({
        id: VERSION, configurationId: LAYOUT, version: 3, diagramUrl: null, pdfUrl: null, sourceHash: "c".repeat(64), createdAt: "2026-10-02T15:00:00.000Z", createdBy: null, approvedAt: null, approvedBy: null,
        payload: sheet(null),
      });
    }
    if (pathname === `${under}review/gangways`) {
      if (request.method() === "GET") {
        if (house.reading === "waits") return;
        return house.reading === "is cut off" ? route.abort("connectionreset") : data(answer(house));
      }
      const press = DecideGangwaysSchema.parse(request.postDataJSON()), key = request.headers()["idempotency-key"] ?? "";
      if (house.press === "waits") return;
      if (house.press === "is cut off") return route.abort("connectionreset");
      if (house.press === "signed out") return refuse(401, "UNAUTHORIZED", "Sign in");
      if (house.press === "somebody was first") {
        house.places = house.places.map((place) => (press.places.some((one) => one.id === place.id) ? { ...place, decision: decided("approved", "Ross Kerr", { at: "2026-10-03T11:58:00.000Z", note: "The buffet stays on the other side" }) } : place));
        return refuse(409, GANGWAY_REFUSALS.decidedSince, "Ross Kerr decided on the window wall after this page was read. Look again, then decide.", answer(house));
      }
      house.places = house.places.map((place) => (press.places.some((one) => one.id === place.id)
        ? { ...place, decision: decided(press.decision, "Catherine Tait", { note: press.note ?? null, mine: true, at: NOW, widthM: place.widthM, press: key }) } : place));
      return house.press === "is made and cut off" ? route.abort("connectionreset") : data(answer(house), 201);
    }
    if (pathname === `${under}review/approve`) {
      if (house.meanwhile !== null) house.places = house.meanwhile(house.places);
      const hold = gangwaysHold(house.places);
      if (hold !== null) return refuse(409, GANGWAY_REFUSALS.undecided, `The layout was not approved. ${gangwaysHoldWords(hold)}`, answer(house));
      return;
    }
    if (pathname === `${under}review/viewers/heartbeat`) return data({ ok: true });
    if (pathname === `${under}review/viewers`) return data({ configurationId: LAYOUT, viewers: [] });
    if (pathname === `${under}review/viewers/self`) return route.fulfill({ status: 204 });
    return common(pathname, data, refuse);
  });
  await page.goto(`/dashboard?view=reviews&review=${LAYOUT}`);
  await expect(page.getByRole("heading", { level: 2, name: "Chamber dinner" })).toBeVisible({ timeout: 30_000 });
  return house;
}

function common(pathname: string, data: (value: unknown) => Promise<void>, refuse: (status: number, code: string, error: string) => Promise<void>): Promise<void> {
  const room = { id: ROOM, venueId: VENUE, name: "Grand Hall", slug: "grand-hall", widthM: "21.135", lengthM: "10.59", heightM: "7", floorPlanOutline: OUTLINE.map(({ x, z }) => ({ x, y: z })), sortOrder: 0 };
  const venue = { id: VENUE, name: "Trades Hall Glasgow", slug: "a-house", address: "85 Glassford Street", logoUrl: null, brandColour: null, timezone: "Europe/London", spaces: [room] };
  if (pathname === "/venues") return data([venue]);
  if (pathname === `/venues/${VENUE}`) return data(venue);
  if (pathname === "/notifications/unread-count") return data({ unread: 0 });
  if (pathname.startsWith("/notifications")) return data([]);
  return refuse(404, "NOT_FOUND", `Not in this fixture: ${pathname}`);
}

/** The setup sheet of the dinner; `places` null for the version under review, which has its gangways apart. */
function sheet(places: readonly GangwayPlace[] | null): HallkeeperSheetV2 {
  const rows = [["Round Table (White Cloth)", "table", 12], ["Velvet Banquet Chair", "chair", 120]] as const;
  return HallkeeperSheetV2Schema.parse({
    venue: { name: "Trades Hall Glasgow", address: "85 Glassford Street", logoUrl: null, timezone: "Europe/London" },
    space: { name: "Grand Hall", widthM: 21.135, lengthM: 10.59, heightM: 7 },
    config: { id: LAYOUT, name: "Chamber dinner", layoutStyle: "dinner-rounds", guestCount: 120 },
    timing: { eventStart: "2026-11-20T18:30:00.000Z", setupBy: "2026-11-20T16:00:00.000Z", bufferMinutes: 150 },
    instructions: null, diagramUrl: null,
    approval: places === null ? null : { version: 3, approvedAt: "2026-10-03T12:00:00.000Z", approverName: "Catherine Tait" },
    phases: [{ phase: "furniture", zones: [{ zone: "Centre", rows: rows.map(([name, category, qty]) => ({ key: `furniture|Centre|${name}|0`, name, category, qty, afterDepth: 0, isAccessory: false, notes: "" })) }] }],
    totals: { entries: rows.map(([name, category, qty]) => ({ name, category, qty })), totalRows: 2, totalItems: 132 },
    floorPlan: FLOOR, webViewUrl: `http://localhost:5173/hallkeeper/${LAYOUT}`, generatedAt: NOW,
    ...(places === null ? {} : { gangwayReview: { items: places.map(({ decision, ...place }) => ({
      ...place, pieceIds: [], status: decision?.decision ?? "open",
      ...(decision === null ? {} : { decidedAt: decision.at, ...(decision.by === null ? {} : { reviewer: decision.by }), ...(decision.note === null ? {} : { decisionNote: decision.note }) }),
    })) } }),
  });
}

const section = (page: Page): Locator => page.getByRole("region", { name: "Tight gangways", exact: true });
const press = (page: Page, name: string): Locator => page.getByRole("button", { name, exact: true });
/** Within half a second of a change, a press on what has come there is taken for the second tap of the one before. */
const pastASecondTap = (page: Page): Promise<void> => page.waitForTimeout(700);

/** The plan and the list under it as a person has them, and what is too faint, too small or too wide in them. */
async function look(page: Page, name: string, width: number, at: Locator = section(page)): Promise<void> {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await at.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${OUT}/gang-${name}-${String(width)}.png` });
  await at.screenshot({ path: `${OUT}/gang-${name}-${String(width)}-part.png` });
  expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${name} at ${String(width)}: nothing runs off the side`).toBeLessThanOrEqual(1);
  expect.soft(await unreadableText(page, ".rev-gangways", `${name} at ${String(width)}`)).toEqual([]);
  const small = await section(page).locator("p, button, q, label, .rev-gangway__mark").evaluateAll((all) => all.filter((one) => one.getClientRects().length > 0)
    .map((one) => ({ what: (one.textContent ?? "").slice(0, 40), size: Number.parseFloat(getComputedStyle(one).fontSize) })).filter((one) => one.size < 12));
  expect.soft(small, `${name}: the smallest text`).toEqual([]);
  if (width < 600) {
    const low = await section(page).locator("button:visible, textarea:visible").evaluateAll((all) => all.map((one) => ({ what: one.textContent, height: Math.round(one.getBoundingClientRect().height) })).filter((one) => one.height < 44));
    expect.soft(low, `${name}: a finger's size`).toEqual([]);
  }
  const marks = await page.locator(".rev-plan__gangway text").evaluateAll((all) => all.map((mark) => Number.parseFloat(getComputedStyle(mark).fontSize) * (mark instanceof SVGTextElement ? mark.getScreenCTM()?.a ?? 0 : 0)));
  if (marks.length > 0) expect.soft(Math.min(...marks), `${name} at ${String(width)}: the marks on the plan`).toBeGreaterThanOrEqual(12);
}

for (const width of [390, 1440]) {
  test.describe(`tight gangways at ${String(width)}`, () => {
    test("nine places on three walls, opened, and each answer", async ({ page }) => {
      const house = await openDesk(page, {}, width);
      await expect(press(page, "Accept it: the window wall")).toBeVisible();
      await look(page, "a-nine", width);
      await look(page, "a-plan", width, page.locator(".rev-plan"));
      await press(page, "Show the 5 places").click();
      await look(page, "b-opened", width);
      await press(page, "Hide the places").click();
      await press(page, "Accept it: the window wall").click();
      await expect(section(page)).toContainText("Accepted by you, 13:00.");
      await pastASecondTap(page);
      await press(page, "Refuse it: the door wall").click();
      await expect(page.getByLabel("Why it is refused")).toBeFocused();
      await look(page, "c-form", width);
      await page.keyboard.type("The trolley with the plates does not pass here. Take the outer chair off each table, or move the row half a metre in.");
      await look(page, "c-written", width);
      await page.keyboard.press("Control+Enter");
      await expect(section(page)).toContainText("Refused by you, 13:00.");
      await look(page, "d-two-answers", width);
      await look(page, "d-plan", width, page.locator(".rev-plan"));
      await pastASecondTap(page);
      await press(page, "Approve…").click();
      await page.screenshot({ path: `${OUT}/gang-e-approve-leads-${String(width)}.png` });
      await press(page, "Ask for changes…").click();
      await expect(page.getByLabel("What needs to change")).toHaveValue(/^The door wall \(0\.61 m\): The trolley/u);
      await page.screenshot({ path: `${OUT}/gang-e-changes-${String(width)}.png` });
      expect(house.places.filter(DOORS).every((place) => place.decision?.decision === "denied")).toBe(true);
    });

    test("one place apart from the rest, a change of mind, and all accepted", async ({ page }) => {
      await openDesk(page, { places: NINE.map((place) => (WINDOWS(place) ? place : { ...place, decision: decided("approved", "Ross Kerr", { note: DOORS(place) ? "Service comes from the kitchen side" : null }) })) }, width);
      await press(page, "Show the 5 places").click();
      await press(page, "Ask for a change: 1b, 0.61 m on the window wall").click();
      await page.getByLabel("What needs to change").fill("Turn this table so that no chair stands towards the window.");
      await press(page, "Ask for this change").click();
      await expect(section(page)).toContainText("Change asked for by you, 13:00.");
      await look(page, "f-one-apart", width);
      await look(page, "f-plan", width, page.locator(".rev-plan"));
      await pastASecondTap(page);
      await press(page, "Accept the other 4: the window wall").click();
      await expect(section(page)).toContainText("4 accepted, 1 to be changed");
      await pastASecondTap(page);
      await press(page, "Change it: 1b, 0.61 m on the window wall").click();
      await look(page, "g-change", width);
      await pastASecondTap(page);
      await press(page, "Accept it: 1b, 0.61 m on the window wall").click();
      await expect(section(page)).toContainText("Every one is accepted.");
      await look(page, "h-all-accepted", width);
      await look(page, "h-plan", width, page.locator(".rev-plan"));
      await press(page, "Back to the next step").click();
      await expect(press(page, "Approve…")).toBeFocused();
      await page.screenshot({ path: `${OUT}/gang-h-back-${String(width)}.png` });
    });

    test("a press on its way, one with no answer, one that was made, a colleague first, signed out", async ({ page }) => {
      for (const [name, how, says] of [
        ["i-on-its-way", "waits", "Accepting…"], ["j-no-answer", "is cut off", "1"], ["k-made-unheard", "is made and cut off", "Accepted by you, 13:00."],
        ["l-colleague-first", "somebody was first", "Ross Kerr decided on the window wall"], ["m-signed-out", "signed out", "1"],
      ] as const) {
        await page.unrouteAll({ behavior: "ignoreErrors" });
        await openDesk(page, { press: how }, width);
        await press(page, "Accept it: the window wall").click();
        await expect(section(page)).toContainText(says, { timeout: 45_000 });
        await page.waitForTimeout(how === "is cut off" ? 3_000 : 600);
        await look(page, name, width);
      }
    });

    test("being read, not to be read, one alone, none, not measured, and with its planner", async ({ page }) => {
      const one = NINE.filter(DOORS).slice(0, 1);
      for (const [name, given] of [
        ["n-reading", { reading: "waits" }], ["o-unread", { reading: "is cut off" }], ["p-one", { places: one }], ["q-none", { places: [] }], ["r-not-measured", { places: [], measured: false }],
        ["s-carried", { places: NINE.map((place) => (WINDOWS(place) ? { ...place, decision: decided("approved", "Ross Kerr", { version: 2, widthM: 0.63, at: "2026-09-28T09:12:00.000Z" }) } : place)) }],
        ["t-with-planner", { status: "changes_requested", places: NINE.map((place) => ({ ...place, decision: DOORS(place) ? decided("denied", "Catherine Tait", { note: "The trolley does not pass here." }) : WINDOWS(place) ? decided("approved", "Ross Kerr") : null })) }],
      ] as const satisfies readonly (readonly [string, Partial<House>])[]) {
        await page.unrouteAll({ behavior: "ignoreErrors" });
        await openDesk(page, given, width);
        await expect(section(page)).toBeVisible({ timeout: 45_000 });
        if (name === "o-unread") await expect(section(page)).toContainText("could not be read", { timeout: 60_000 });
        else await page.waitForTimeout(900);
        await look(page, name, width);
      }
    });

    test("a refusal that arrives while the layout is being approved", async ({ page }) => {
      await openDesk(page, {
        places: NINE.map((place) => ({ ...place, decision: decided("approved", "Catherine Tait", { mine: true }) })),
        meanwhile: (places) => places.map((place) => (DOORS(place) ? { ...place, decision: decided("denied", "Ross Kerr", { note: "The trolley does not pass here.", at: "2026-10-03T11:59:00.000Z" }) } : place)),
      }, width);
      await press(page, "Approve…").click();
      await press(page, "Approve and email").click();
      await expect(section(page)).toContainText("Refused by Ross Kerr", { timeout: 20_000 });
      await page.waitForTimeout(600);
      await page.screenshot({ path: `${OUT}/gang-u-refused-meanwhile-${String(width)}.png` });
      await look(page, "u-refused-list", width);
    });

    test("the setup sheet of the approved layout, on the screen and on paper", async ({ page }) => {
      const approved = NINE.map((place) => ({ ...place, decision: decided("approved", WINDOWS(place) ? "Catherine Tait" : "Ross Kerr", { note: WINDOWS(place) ? "Keep the trolley on the door side" : null }) }));
      await page.setViewportSize({ width, height: width < 500 ? 844 : 900 });
      await page.clock.setFixedTime(new Date(NOW));
      await page.addInitScript(({ venueId, me }) => {
        Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
        Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: { id: me, email: "elaine@reviews.test", role: "hallkeeper", platformRole: "none", venueId, name: "Elaine Muir" }, writable: false });
      }, { venueId: VENUE, me: ME });
      await page.route(`${API}/**`, (route) => {
        const { pathname } = new URL(route.request().url());
        const data = (value: unknown): Promise<void> => route.fulfill({ json: { data: value } });
        const refuse = (status: number, code: string, error: string): Promise<void> => route.fulfill({ status, json: { error, code } });
        if (pathname === `/configurations/${LAYOUT}`) return data({ id: LAYOUT, spaceId: ROOM, venueId: VENUE, userId: null, name: "Chamber dinner", isPublicPreview: false, revision: 3, objects: [], metadata: null, reviewStatus: "approved", guestCount: 120 });
        if (pathname === `/configurations/${LAYOUT}/review/available-transitions`) return data({ configurationId: LAYOUT, currentStatus: "approved", availableTransitions: [], internalDemoReviewEligible: false });
        if (pathname === `/hallkeeper/${LAYOUT}/v2`) return data(sheet(approved));
        if (pathname === `/hallkeeper/${LAYOUT}/progress`) return data({ configId: LAYOUT, eventId: EVENT, linkedEvents: 1, checked: {}, quantities: {} });
        return common(pathname, data, refuse);
      });
      await page.goto(`/hallkeeper/${LAYOUT}`);
      const list = page.getByText("Tight gangways on this plan");
      await expect(list).toBeVisible({ timeout: 30_000 });
      await list.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${OUT}/gang-v-sheet-closed-${String(width)}.png`, fullPage: true });
      await list.click();
      await page.screenshot({ path: `${OUT}/gang-v-sheet-open-${String(width)}.png`, fullPage: true });
      expect.soft(await unreadableText(page, ".hkf-app", "the sheet")).toEqual([]);
      await page.emulateMedia({ media: "print" });
      await expect(page.getByRole("heading", { name: "Tight gangways", exact: true })).toBeVisible();
      await page.screenshot({ path: `${OUT}/gang-w-paper-${String(width)}.png`, fullPage: true });
      expect.soft(await unreadableOnPaper(page, ".hk-print-only", "the printed sheet")).toEqual([]);
    });
  });
}
