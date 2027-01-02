import { expect, test, type Locator, type Page } from "@playwright/test";
import type { Booking, CalendarBookingEntry } from "@omnitwin/types";
import type { Enquiry } from "../src/api/enquiries.js";
import type { Opportunity } from "../src/api/crm.js";
import { repliesAnswered } from "./support/enquiry-replies.js";

// ---------------------------------------------------------------------------
// E2E: the Enquiries desk hands a lead on (roadmap N6).
//
// Create opportunity lands on the deal, selected in the pipeline beside the
// board, and a second press lands on the same deal rather than making another
// or saying one was "opened" somewhere else. Hold a date in the Diary opens
// the Diary on the date asked for with the hold ready, and the hold is on the
// board once made. The API is emulated as it serves the desk, the pipeline
// and the Diary; it answers a second press as the real route does, with the
// deal the first made, and a hold for a guest who chose no room only with a
// room someone chose.
// ---------------------------------------------------------------------------

const API = "http://localhost:3001";
const VENUE_ID = "00000000-0000-4000-8000-000000008101";
const SPACE_ID = "00000000-0000-4000-8000-000000008102";
const ENQUIRY_ID = "00000000-0000-4000-8000-000000008103";
const DEAL_ID = "00000000-0000-4000-8000-000000008104";
const SALOON_ID = "00000000-0000-4000-8000-000000008105";
const HOLD_ID = "00000000-0000-4000-8000-000000008106";
const STAFF_ID = "00000000-0000-4000-8000-000000008191";
const NOW = "2026-09-27T09:00:00.000Z";

const ENQUIRY: Enquiry = {
  id: ENQUIRY_ID, venueId: VENUE_ID, spaceId: SPACE_ID, configurationId: null, userId: null,
  guestEmail: "elaine@handoff.test", guestPhone: null, guestName: "Elaine Fraser", state: "approved",
  name: "Elaine Fraser", email: "elaine@handoff.test", preferredDate: "2027-05-14", eventType: "wedding",
  estimatedGuests: 120, message: "Is Saturday 14 May free?", source: "walkthrough", roomChosen: false,
  createdAt: NOW, updatedAt: NOW,
};

const DEAL: Opportunity = {
  id: DEAL_ID, venueId: VENUE_ID, clientAccountId: null, primaryContactId: null, sourceEnquiryId: ENQUIRY_ID,
  ownerUserId: null, title: "wedding — Elaine Fraser", stage: "new", eventType: "wedding", preferredDate: "2027-05-14",
  guestCount: 120, estimatedValueMinor: 0, currency: "GBP",
  nextAction: "Prepare a proposal draft and confirm room, date, and guest-count assumptions with the client.",
  nextActionDueAt: null, createdAt: NOW, updatedAt: NOW, closedAt: null, deletedAt: null,
};

interface Presses {
  made: number;
  answered: string[];
  /** Every hold the Diary asked for, and the holds made. */
  holdRequests: Record<string, unknown>[];
  holds: CalendarBookingEntry[];
  /** The hold that has taken the option meanwhile, while the next presses are to meet one. */
  taker: string | null;
}

/** What the API says of an option that another hold has. */
const takenBy = (title: string): string =>
  `${title} already has 1st option for some or all of that time. The next free one is 2nd. Nothing was saved.`;

/** A hold as the API serves it, from what the Diary sent. */
function heldFrom(body: Record<string, unknown>): Booking {
  const text = (key: string): string => (typeof body[key] === "string" ? body[key] : "");
  return {
    id: HOLD_ID, venueId: VENUE_ID, spaceId: text("spaceId"), eventId: null, kind: "hold", status: "active",
    state: "hold", title: text("title"), eventType: "wedding", startsAt: text("startsAt"), endsAt: text("endsAt"),
    rank: 1, jointFlag: false, decisionAt: text("decisionAt"), ownerUserId: STAFF_ID, nextAction: text("nextAction"),
    nextActionDueAt: text("nextActionDueAt"), seriesId: null, notes: null, createdBy: STAFF_ID, enquiryId: ENQUIRY_ID,
    createdAt: NOW, updatedAt: NOW,
  };
}

async function openDesk(page: Page): Promise<Presses> {
  await page.addInitScript(({ venueId, staffId }) => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", {
      value: { id: staffId, email: "staff@handoff.test", role: "staff", platformRole: "none", venueId, name: "Staff Handoff" },
      writable: false,
    });
    window.localStorage.setItem(`venviewer:diary-welcome-seen:${staffId}`, "1");
  }, { venueId: VENUE_ID, staffId: STAFF_ID });
  const presses: Presses = { made: 0, answered: [], holdRequests: [], holds: [], taker: null };
  await page.route(`${API}/**`, (route) => {
    if (repliesAnswered(route)) return;
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === "/calendar") {
      const from = Date.parse(url.searchParams.get("from") ?? "");
      const to = Date.parse(url.searchParams.get("to") ?? "");
      void route.fulfill({ json: { data: {
        venueId: VENUE_ID,
        range: { from: new Date(from).toISOString(), to: new Date(to).toISOString() },
        rooms: [
          { id: SPACE_ID, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 },
          { id: SALOON_ID, name: "Saloon", slug: "saloon", sortOrder: 1 },
        ],
        entries: presses.holds.filter((row) => Date.parse(row.startsAt) < to && Date.parse(row.endsAt) > from),
        conflicts: { conflicts: [], checks: {
          inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" },
          turnaround: { status: "checked", uncoveredPairCount: 0, detail: "Every gap is covered by a turnaround rule." },
        } },
        turnaroundRules: [],
        decisionsDue: { holds: [], total: 0 },
        nextActionsDue: { holds: [], total: 0 },
        contested: { dates: [], total: 0 },
      } } });
    } else if (url.pathname === "/bookings" && request.method() === "GET") {
      // The enquiry's own live bookings: every hold made here is this enquiry's.
      void route.fulfill({ json: { data: url.searchParams.get("enquiryId") === ENQUIRY_ID ? presses.holds : [] } });
    } else if (url.pathname === "/bookings/from-enquiry" && request.method() === "POST") {
      const body = request.postDataJSON() as Record<string, unknown>;
      presses.holdRequests.push(body);
      // As the route does: the room a guest did not choose is not taken.
      if (typeof body["spaceId"] !== "string") {
        void route.fulfill({ status: 400, json: { error: "Choose a room for this hold. The guest did not choose one.", code: "ROOM_NOT_CHOSEN" } });
        return;
      }
      if (presses.taker !== null) {
        void route.fulfill({ status: 409, json: { error: takenBy(presses.taker), code: "OPTION_TAKEN", details: { next: 2 } } });
        return;
      }
      const held = heldFrom(body);
      presses.holds.push({ ...held, entryType: "booking", ownerName: "Staff Handoff" } as CalendarBookingEntry);
      void route.fulfill({ status: 201, json: { data: held } });
    } else if (url.pathname === `/venues/${VENUE_ID}/hold-rule`) {
      void route.fulfill({ json: { data: {
        rule: { decideDays: 14, decideTime: "12:00", nextStep: "Ring to ask how they are getting on", nextStepDaysBefore: 2, fridayBefore: true },
        revision: 1, changedBy: "Admin Handoff", changedAt: NOW, timeZone: "Europe/London",
      } } });
    } else if (url.pathname === "/enquiries") {
      void route.fulfill({ json: { data: [ENQUIRY], meta: { total: 1, limit: 20, offset: 0, order: "created_desc" } } });
    } else if (url.pathname === `/enquiries/${ENQUIRY_ID}/history`) {
      void route.fulfill({ json: { data: [] } });
    } else if (url.pathname === `/enquiries/${ENQUIRY_ID}`) {
      void route.fulfill({ json: { data: ENQUIRY } });
    } else if (url.pathname === `/crm/from-enquiry/${ENQUIRY_ID}` && request.method() === "POST") {
      // The real route makes one deal per enquiry and answers every later
      // press with it.
      const created = presses.made === 0;
      presses.made += 1;
      presses.answered.push(DEAL_ID);
      void route.fulfill({
        status: created ? 201 : 200,
        json: { data: { created, opportunity: DEAL, clientAccount: null, contact: null, followUpTask: null } },
      });
    } else if (url.pathname === "/crm/pipeline") {
      const opportunities = presses.made === 0 ? [] : [DEAL];
      void route.fulfill({ json: { data: {
        opportunities, todayTasks: [], stageCounts: { new: opportunities.length }, pipelineValueMinor: 0, currency: "GBP",
        page: { total: opportunities.length, limit: 50, offset: 0, taskTotal: 0, taskLimit: 50, taskOffset: 0 },
      } } });
    } else if (url.pathname === `/opportunities/${DEAL_ID}`) {
      void route.fulfill({ json: { data: { opportunity: DEAL, activities: [], tasks: [], proposals: [] } } });
    } else if (url.pathname === `/venues/${VENUE_ID}` || url.pathname === "/venues") {
      const venue = { id: VENUE_ID, name: "Trades Hall Glasgow", slug: "trades-hall", address: "85 Glassford Street",
        logoUrl: null, brandColour: null, spaces: [{ id: SPACE_ID, venueId: VENUE_ID, name: "Grand Hall", slug: "grand-hall",
          widthM: "21", lengthM: "10.5", heightM: "7", floorPlanOutline: [] }] };
      void route.fulfill({ json: { data: url.pathname === "/venues" ? [venue] : venue } });
    } else if (url.pathname === "/notifications/unread-count") {
      void route.fulfill({ json: { data: { unread: 0 } } });
    } else if (url.pathname.startsWith("/notifications")) {
      void route.fulfill({ json: { data: [] } });
    } else {
      void route.fulfill({ status: 404, json: { error: `Not mocked: ${url.pathname}` } });
    }
  });
  await page.routeWebSocket(`${API.replace(/^http/u, "ws")}/ws/diary`, (ws) => {
    ws.onMessage((raw) => {
      const message = JSON.parse(String(raw)) as { type: string };
      if (message.type === "auth") {
        ws.send(JSON.stringify({ type: "hello", venueId: VENUE_ID, presence: [{ userId: STAFF_ID, name: "Staff Handoff", role: "staff" }] }));
      }
    });
  });
  await page.goto("/dashboard?view=enquiries");
  return presses;
}

/** How far the field with the keyboard reaches past the buttons at the drawer's
 *  bottom edge, with what is said under it: nothing when all of it is in sight.
 *  Null once the keyboard is on those buttons. */
function hiddenByTheFoot(drawer: Locator): Promise<number | null> {
  return drawer.evaluate((panel) => {
    const foot = panel.querySelector(".diary-drawer-foot");
    const field = document.activeElement;
    if (foot === null || field === null || !panel.contains(field)) throw new Error("the keyboard has left the form");
    if (foot.contains(field)) return null;
    const said = field.closest("label")?.querySelector('[role="alert"]') ?? field;
    const lowest = Math.max(field.getBoundingClientRect().bottom, said.getBoundingClientRect().bottom);
    return Math.max(0, Math.round(lowest - foot.getBoundingClientRect().top));
  });
}

/** Goes through the form with Tab, from its title to its buttons. */
async function tabToTheButtons(page: Page, drawer: Locator): Promise<number> {
  await drawer.getByLabel("Title").focus();
  for (let presses = 0; presses < 80; presses += 1) {
    await expect.poll(() => hiddenByTheFoot(drawer)).toBeFalsy();
    if (await hiddenByTheFoot(drawer) === null) return presses;
    await page.keyboard.press("Tab");
  }
  throw new Error("Tab never reached the buttons");
}

async function pressCreateOpportunity(page: Page): Promise<void> {
  await page.locator("button[data-enquiry-id]").filter({ has: page.locator(".enq-row__title").getByText("Elaine Fraser", { exact: true }) }).click();
  await page.getByRole("region", { name: "Elaine Fraser" }).getByRole("button", { name: "Create opportunity" }).click();
}

test.describe("Enquiries desk, handing a lead on", () => {
  test("Create opportunity lands on the deal, selected in the pipeline, and a second press lands on the same deal", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const presses = await openDesk(page);

    await pressCreateOpportunity(page);
    await expect(page).toHaveURL(new RegExp(`[?&]view=pipeline&opportunity=${DEAL_ID}$`, "u"));
    const detail = page.getByRole("region", { name: DEAL.title });
    await expect(detail.getByRole("heading", { level: 2, name: DEAL.title })).toBeVisible();
    // The board is beside it, with the deal on it.
    await expect(page.getByTestId(`opportunity-${DEAL_ID}`)).toBeVisible();
    // No notice claims the deal was opened somewhere else.
    await expect(page.getByText("Existing opportunity opened")).toHaveCount(0);

    // Back to the desk, and a second press lands on the same deal.
    await page.goBack();
    await expect(page).toHaveURL(/view=enquiries/u);
    await pressCreateOpportunity(page);
    await expect(page).toHaveURL(new RegExp(`[?&]view=pipeline&opportunity=${DEAL_ID}$`, "u"));
    await expect(page.getByRole("region", { name: DEAL.title }).getByRole("heading", { level: 2, name: DEAL.title })).toBeVisible();
    expect(presses.made).toBe(2);
    expect(presses.answered).toEqual([DEAL_ID, DEAL_ID]);
    await expect(page.getByText("Existing opportunity opened")).toHaveCount(0);
  });

  test("Hold a date in the Diary opens the Diary on the date asked for, and the hold is on the board once made", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.clock.setFixedTime(new Date(NOW));
    const presses = await openDesk(page);

    await page.locator("button[data-enquiry-id]").filter({ has: page.locator(".enq-row__title").getByText("Elaine Fraser", { exact: true }) }).click();
    await page.getByRole("region", { name: "Elaine Fraser" }).getByRole("link", { name: "Hold a date in the Diary" }).click();

    // The Diary opens on the week asked for with the hold ready, and the
    // address forgets the enquiry, so a reload or Back holds nothing twice.
    const drawer = page.getByRole("dialog", { name: "Hold a date for this enquiry" });
    await expect(drawer).toBeVisible({ timeout: 20_000 });
    await expect(page).toHaveURL(/\/diary\?date=2027-05-14$/u);
    await expect(drawer.getByLabel("Title")).toHaveValue("Elaine Fraser — Wedding");
    await expect(drawer.getByLabel("Starts")).toHaveValue(/^2027-05-14T/u);
    // The guest chose no room, so none is taken for them.
    await expect(drawer.getByLabel("Room")).toHaveValue("");

    await drawer.getByLabel("Room").selectOption({ label: "Saloon" });
    // The venue's rule has filled in what the hold needs, by the day it is placed.
    await expect(drawer.getByLabel("Decision date")).toHaveValue("2026-10-09T12:00");

    // On two phones no field is under the buttons while the keyboard goes down to them.
    for (const size of [{ width: 390, height: 700 }, { width: 320, height: 568 }]) {
      await page.setViewportSize(size);
      expect(await tabToTheButtons(page, drawer)).toBeGreaterThan(8);
    }

    // Somebody else takes the option meanwhile. On a desk and on two phones the
    // refusal stands beside the button, the option and what is wrong with it are
    // in sight above that, and so is every field on the way back down.
    presses.taker = "The Incorporation of Weavers, annual dinner and the Deacon's installation";
    for (const size of [{ width: 390, height: 700 }, { width: 320, height: 568 }, { width: 1440, height: 900 }]) {
      await page.setViewportSize(size);
      await drawer.getByRole("button", { name: "Hold the date" }).click();
      const option = drawer.getByRole("spinbutton");
      await expect(option).toBeFocused();
      await expect(option).toHaveAttribute("aria-invalid", "true");
      await expect(drawer.getByText(takenBy(presses.taker))).toBeInViewport({ ratio: 1 });
      await expect.poll(() => hiddenByTheFoot(drawer)).toBe(0);
      expect(await tabToTheButtons(page, drawer)).toBeGreaterThan(8);
      await expect(drawer.getByRole("button", { name: "Hold the date" })).toBeInViewport({ ratio: 1 });
    }
    presses.taker = null;

    await drawer.getByLabel("Decision date").fill("2027-04-30T12:00");
    await drawer.getByLabel("Next action", { exact: true }).fill("Send the wedding brochure.");
    await drawer.getByLabel("Next action due").fill("2026-10-02T09:00");
    await drawer.getByRole("button", { name: "Hold the date" }).click();

    await expect(drawer).toHaveCount(0);
    // Three that were refused, and the one that was kept.
    expect(presses.holdRequests).toHaveLength(4);
    expect(presses.holds).toHaveLength(1);
    expect(presses.holdRequests[3]).toMatchObject({ enquiryId: ENQUIRY_ID, spaceId: SALOON_ID });
    await expect(page.locator("button[id^=\"diary-block-\"]", { hasText: "Elaine Fraser — Wedding" })).toBeVisible();

    // Back on the desk and forward again: the Diary holds nothing twice.
    await page.goBack();
    await expect(page).toHaveURL(/view=enquiries/u);
    await page.goForward();
    await expect(page.locator("button[id^=\"diary-block-\"]", { hasText: "Elaine Fraser — Wedding" })).toBeVisible();
    await expect(page.getByRole("dialog", { name: "Hold a date for this enquiry" })).toHaveCount(0);
    expect(presses.holdRequests).toHaveLength(4);
  });
});
