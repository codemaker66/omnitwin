import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  BuildingChecksDaySchema, CalendarResponseSchema, DecideGangwaysSchema, GangwaysPlanSchema, GangwaysWaitingSchema, OPERATING_SETTINGS_DEFAULTS, ReviewGangwaysSchema,
  RotaWeekSchema, SCOTTISH_GANGWAY_GUIDANCE, gangwaysHold, type DecideGangways, type GangwayPlace,
} from "@omnitwin/types";
import { unreadableText } from "./support/readability.js";

// ---------------------------------------------------------------------------
// E2E: a hallkeeper decides on tight gangways, from the Day Board to the last
// of them.
//
// A planner sends Saturday's layout on Friday, and the office has gone home.
// The board says that two gangways wait and opens them; two places along the
// window wall are accepted with one press, whose answer is lost on the way
// back; the one at the door is refused with a note. Back on the board nothing
// waits any more. By touch on a phone, and with the keyboard at a desk.
//
// The API is a stand-in that keeps what it was told: a press is written once
// for its key, and what the board and the page are told comes from the same
// places.
// ---------------------------------------------------------------------------

const API = "http://localhost:3001";
const VENUE = "20000000-0000-4000-8000-000000000002";
const HALL = "30000000-0000-4000-8000-000000000001";
const LAYOUT = "60000000-0000-4000-8000-000000000001";
const VERSION = "60000000-0000-4000-8000-000000000002";
const WEDDING = "50000000-0000-4000-8000-000000000009";
const LINE = "2 gangways wait for your decision: Anderson wedding, Saturday 9 January, Grand Hall";
const NOTE = "The door opens into this chair";
/** 21:10 in Glasgow on Friday 8 January 2027. */
const NOW = new Date("2027-01-08T21:10:00.000Z");
const at = (hhmm: string, day = "2027-01-08"): string => new Date(`${day}T${hhmm}:00.000Z`).toISOString();

const DAY = CalendarResponseSchema.parse({
  venueId: VENUE,
  range: { from: at("00:00"), to: at("00:00", "2027-01-09") },
  rooms: [{ id: HALL, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 }],
  entries: [{
    entryType: "booking", id: "50000000-0000-4000-8000-000000000002", spaceId: HALL, kind: "ink", status: "active", state: "ink", title: "Chamber dinner", eventType: "dinner",
    startsAt: at("18:00"), endsAt: at("23:00"), rank: null, jointFlag: false, decisionAt: null, ownerUserId: null, nextAction: null, nextActionDueAt: null, eventId: null,
    seriesId: null, guestCount: 120,
  }],
  conflicts: {
    conflicts: [],
    checks: { inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" }, turnaround: { status: "checked", uncoveredPairCount: 0, detail: "All gaps covered." } },
  },
});
const FLOOR_WEEK = RotaWeekSchema.parse({
  venueId: VENUE, timeZone: "Europe/London", weekStart: "2027-01-04", from: at("00:00", "2027-01-04"), to: at("00:00", "2027-01-11"), access: "read",
  people: [], records: [], unavailability: [], rooms: [], accounts: [], shifts: [],
});

/** A place `widthM` wide against a wall of the 21 m by 10.5 m room, with the floor of the gangway that it narrows. */
function tight(id: string, gangway: string, table: string, widthM: number, [x1, z1, x2, z2]: readonly [number, number, number, number]): GangwayPlace {
  return {
    id, gangway, widthM, guidance: SCOTTISH_GANGWAY_GUIDANCE, sides: [gangway, `${table}'s chairs`], decision: null,
    location: { kind: "polygon", points: [{ x: x1, z: z1 }, { x: x2, z: z1 }, { x: x2, z: z2 }, { x: x1, z: z2 }] },
  };
}

/** The venue's side of it: the layout, what was decided, and what became of the line between. */
class Venue {
  places: readonly GangwayPlace[] = [
    tight("gangway:zMin:t-1+wall:zMin", "the window wall", "Table 1", 0.66, [2.1, 0, 3.9, 1.1]),
    tight("gangway:zMin:t-2+wall:zMin", "the window wall", "Table 2", 0.72, [7.1, 0, 8.9, 1.1]),
    tight("gangway:xMax:t-8+wall:xMax", "the door wall", "Table 8", 0.9, [19.9, 6.6, 21, 8.4]),
  ];
  readonly presses: { readonly key: string; readonly press: DecideGangways }[] = [];
  /** The next press is written, and its answer never arrives; nothing can be read until the line is back. */
  losesTheNextAnswer = false;
  down = false;

  waiting(): unknown {
    const waiting = gangwaysHold(this.places)?.waiting ?? 0;
    return GangwaysWaitingSchema.parse(waiting === 0 ? { layouts: [], total: 0 } : {
      layouts: [{ configurationId: LAYOUT, name: "Anderson wedding", eventId: WEDDING, startsAt: at("14:00", "2027-01-09"), roomId: HALL, roomName: "Grand Hall", gangways: waiting }], total: 1,
    });
  }

  gangways(): unknown {
    return ReviewGangwaysSchema.parse({ snapshotId: VERSION, version: 2, measured: true, mayDecide: true, withVenue: true, places: this.places });
  }

  plan(): unknown {
    return GangwaysPlanSchema.parse({
      reviewStatus: "submitted", timeZone: "Europe/London", layoutName: "Dinner, final", event: { id: WEDDING, name: "Anderson wedding", startsAt: at("14:00", "2027-01-09") }, roomName: "Grand Hall",
      version: {
        snapshotId: VERSION, version: 2, sentBy: "Fiona Grant", sentAt: at("15:02"),
        floorPlan: {
          coordinateSpace: "real_m_v1", outline: [{ x: 0, z: 0 }, { x: 21, z: 0 }, { x: 21, z: 10.5 }, { x: 0, z: 10.5 }],
          objects: Array.from({ length: 8 }, (_, index) => ({
            objectId: `70000000-0000-4000-8000-0000000000${String(10 + index)}`, assetDefinitionId: "70000000-0000-4000-8000-000000000099", name: "Round table", category: "table",
            x: 3 + (index % 4) * 5, z: 3 + Math.floor(index / 4) * 4.5, rotationY: 0, scale: 1, widthM: 1.8, depthM: 1.8, collisionType: "cylinder", label: `Table ${String(index + 1)}`,
          })),
        },
      },
    });
  }

  /** Writes a press, once for its key. */
  take(key: string, press: DecideGangways): void {
    this.presses.push({ key, press });
    this.places = this.places.map((place, index) => (press.places.some(({ id }) => id === place.id) && place.decision?.press !== key ? {
      ...place, decision: {
        id: `${key.slice(0, -2)}${String(10 + index)}`, decision: press.decision, note: press.note ?? null, by: "Graham Hall", mine: true, at: NOW.toISOString(), version: 2,
        widthM: place.widthM, press: key,
      },
    } : place));
  }
}

async function openBoard(page: Page, width: number): Promise<Venue> {
  const venue = new Venue();
  await page.setViewportSize({ width, height: width < 760 ? 844 : 900 });
  await page.clock.setFixedTime(NOW);
  await page.addInitScript((venueId) => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", {
      value: { id: "e2e-user-hallkeeper", email: "hallkeeper@e2e.test", role: "hallkeeper", platformRole: "none", venueId, name: "Graham Hall" }, writable: false,
    });
  }, VENUE);
  await page.routeWebSocket(`${API.replace(/^http/u, "ws")}/ws/diary`, () => undefined);
  await page.route(`${API}/**`, async (route) => {
    const request = route.request(), { pathname, searchParams } = new URL(request.url());
    const data = (value: unknown, status = 200): Promise<void> => route.fulfill({ status, json: { data: value } });
    if (venue.down) return route.abort("connectionreset");
    if (pathname === `/configurations/${LAYOUT}/review/gangways` && request.method() === "POST") {
      venue.take(request.headers()["idempotency-key"] ?? "", DecideGangwaysSchema.parse(request.postDataJSON()));
      if (!venue.losesTheNextAnswer) return data(venue.gangways(), 201);
      venue.losesTheNextAnswer = false;
      venue.down = true;
      return route.abort("connectionreset");
    }
    switch (pathname) {
      case `/configurations/${LAYOUT}/review/gangways`: return data(venue.gangways());
      case `/configurations/${LAYOUT}/review/gangways/plan`: return data(venue.plan());
      case "/configurations/reviews/gangways-waiting": return data(venue.waiting());
      case "/calendar": return data(DAY);
      case `/venues/${VENUE}`: return data({
        id: VENUE, name: "Trades Hall Glasgow", slug: "trades-hall-glasgow", address: "85 Glassford Street", logoUrl: null, brandColour: null, timezone: "Europe/London", spaces: [],
      });
      case `/venues/${VENUE}/operating-settings`: return data(OPERATING_SETTINGS_DEFAULTS);
      case `/venues/${VENUE}/rota/week`: return data(FLOOR_WEEK);
      case `/venues/${VENUE}/building-checks`: return data(BuildingChecksDaySchema.parse({ day: searchParams.get("day"), opening: [], lockup: [] }));
      case "/notifications/unread-count": return data({ unread: 0 });
      case "/notifications": case "/events/awaiting-acknowledgement": case `/venues/${VENUE}/supplier-arrivals`: case `/venues/${VENUE}/observations`: case `/venues/${VENUE}/requests`:
        return data([]);
      default: return route.abort("connectionrefused");
    }
  });
  await page.goto("/hallkeeper/today");
  return venue;
}

/** Every link and button of the page that is lower than a finger needs, by its words. */
async function tooLow(scope: Locator): Promise<readonly string[]> {
  return scope.locator("a:visible, button:visible, textarea:visible").evaluateAll((all) => all
    .map((one) => [one.getAttribute("aria-label") ?? one.textContent ?? one.tagName, Math.round(one.getBoundingClientRect().height * 10) / 10] as const)
    .filter(([, tall]) => tall < 44).map(([words, tall]) => `${words}: ${String(tall)} px`));
}

const gangways = (page: Page): Locator => page.locator(".hk-gangways");
const wall = (page: Page, key: string): Locator => page.locator(`[data-gangway="${key}"]`);
const marks = (page: Page): Locator => page.locator(".rev-plan__plate text");

async function lineIsBack(page: Page, venue: Venue): Promise<void> {
  await page.context().setOffline(true);
  venue.down = false;
  await page.context().setOffline(false);
}

async function arrived(page: Page): Promise<void> {
  await expect(page).toHaveURL(new RegExp(`/hallkeeper/gangways/${LAYOUT}$`, "u"));
  await expect(page.getByRole("heading", { level: 1, name: "Anderson wedding" })).toBeVisible();
  await expect(gangways(page)).toContainText("Saturday 9 January, from 14:00");
  await expect(gangways(page)).toContainText("by Fiona Grant");
  await expect(marks(page)).toHaveText(["1a", "1b", "2"]);
  await expect(gangways(page)).toContainText("2 gangways still need a decision.");
}

async function decidedAll(page: Page, venue: Venue): Promise<void> {
  await expect(wall(page, "xMax")).toContainText("Refused by you, 21:10.");
  await expect(wall(page, "xMax").locator("q")).toHaveText(NOTE);
  await expect(gangways(page)).toContainText("One is refused. The office sends the layout back with your note.");
  await expect(gangways(page).getByText(/Deciding emails nobody/u)).toHaveCount(1);
  expect(venue.presses.map(({ press }) => [press.decision, press.places.length, press.note ?? null])).toEqual([["approved", 2, null], ["denied", 1, NOTE]]);
}

test.describe("A hallkeeper decides on tight gangways", () => {
  test.describe("on a phone", () => {
    test.use({ hasTouch: true });

    test("by touch, from the Day Board's line to the last one, and through an answer that was lost", async ({ page }) => {
      test.setTimeout(60_000);
      const venue = await openBoard(page, 390);
      const line = page.getByRole("link", { name: LINE });
      await expect(line).toBeVisible({ timeout: 20_000 });
      expect(await tooLow(page.locator(".dayboard-gangways"))).toEqual([]);
      expect(await unreadableText(page, ".dayboard-gangways", "the line on the board")).toEqual([]);
      await line.tap();
      await arrived(page);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "nothing is wider than the phone").toBe(true);
      expect(await tooLow(gangways(page))).toEqual([]);

      venue.losesTheNextAnswer = true;
      await page.getByRole("button", { name: "Accept it: the window wall" }).tap();
      await expect(wall(page, "zMin")).toContainText("nobody can tell yet whether this was saved");
      await lineIsBack(page, venue);
      await expect(wall(page, "zMin")).toContainText("Accepted by you, 21:10.");
      await expect(gangways(page)).toContainText("1 gangway still needs a decision.");
      expect(venue.presses, "it was sent once").toHaveLength(1);

      await page.getByRole("button", { name: "Refuse it: the door wall" }).tap();
      await expect(page.getByRole("textbox", { name: "Why it is refused" })).toBeFocused();
      await page.keyboard.type(NOTE);
      expect(await tooLow(gangways(page))).toEqual([]);
      await page.getByRole("button", { name: "Refuse it", exact: true }).tap();
      await decidedAll(page, venue);
      expect(await unreadableText(page, ".hk-gangways", "the page with every place decided")).toEqual([]);

      await page.locator(".hk-gangways__panel").getByRole("link", { name: "Back to the Day Board" }).tap();
      await expect(page.locator(".dayboard-rooms")).toBeVisible({ timeout: 20_000 });
      await expect(page.getByRole("region", { name: "Tight gangways to decide" })).toHaveCount(0);
    });
  });

  test("with the keyboard alone at a desk, and the plan and the presses side by side", async ({ page }) => {
    test.setTimeout(60_000);
    const venue = await openBoard(page, 1_440);
    const line = page.getByRole("link", { name: LINE });
    await expect(line).toBeVisible({ timeout: 20_000 });
    await line.focus();
    await page.keyboard.press("Enter");
    await arrived(page);
    const [plan, panel] = await Promise.all([page.locator(".hk-gangways__plan").boundingBox(), page.locator(".hk-gangways__panel").boundingBox()]);
    expect((plan?.x ?? 0) + (plan?.width ?? 0), "the presses stand beside the plan").toBeLessThanOrEqual(panel?.x ?? 0);

    venue.losesTheNextAnswer = true;
    const accept = page.getByRole("button", { name: "Accept it: the window wall" });
    await accept.focus();
    await expect(accept).toHaveCSS("outline-style", "solid");
    await page.keyboard.press("Enter");
    await expect(wall(page, "zMin")).toContainText("nobody can tell yet whether this was saved");
    await lineIsBack(page, venue);
    await expect(wall(page, "zMin")).toContainText("Accepted by you, 21:10.");
    // The buttons that were pressed have gone: their wall has the keyboard, and Tab goes on from it.
    await expect(wall(page, "zMin")).toBeFocused();
    await expect(gangways(page).getByRole("status").filter({ hasText: "Accepted: the window wall. 1 gangway still needs a decision." })).toBeAttached();

    const refuse = page.getByRole("button", { name: "Refuse it: the door wall" });
    for (let step = 0; step < 12 && !(await refuse.evaluate((one) => one === document.activeElement)); step += 1) await page.keyboard.press("Tab");
    await expect(refuse).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("textbox", { name: "Why it is refused" })).toBeFocused();
    await page.keyboard.type(NOTE);
    await page.keyboard.press("Control+Enter");
    await decidedAll(page, venue);
    await expect(wall(page, "xMax")).toBeFocused();
    expect(await unreadableText(page, ".hk-gangways", "the page with every place decided, at a desk")).toEqual([]);
  });
});
