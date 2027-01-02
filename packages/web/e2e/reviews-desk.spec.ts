import { expect, test, type Page } from "@playwright/test";
import {
  DecideGangwaysSchema, GANGWAY_REFUSALS, SCOTTISH_GANGWAY_GUIDANCE, VALID_CONFIGURATION_REVIEW_TRANSITIONS, gangwaysHold, gangwaysHoldWords,
  type ConfigurationReviewStatus, type GangwayPlace, type ReviewGangways,
} from "@omnitwin/types";
import type { PendingReviewEntry, ReviewHistoryEntry } from "../src/api/configuration-reviews.js";
import { contrastBetween } from "./support/readability.js";

// ---------------------------------------------------------------------------
// E2E: the Layout reviews desk (roadmap X2).
//
// The review API is emulated in memory over the real state machine: each
// review's gates are the transitions `@omnitwin/types` allows from where it
// stands (a staff reviewer holds every venue and submitter edge), a move the
// machine forbids is refused with the API's 409, and every move is written to
// the review's timeline. Nothing about a transition is mocked per test. The
// same holds for a layout's tight gangways: a press writes a decision, and an
// approval is refused while one of them stands.
// ---------------------------------------------------------------------------

const API = "http://localhost:3001";
const VENUE_ID = "00000000-0000-4000-8000-000000009201";
const ROOM_ID = "00000000-0000-4000-8000-000000009202";
const STAFF_ID = "00000000-0000-4000-8000-000000009291";
const PLANNER_ID = "00000000-0000-4000-8000-000000009292";
const WEDDING_ID = "00000000-0000-4000-8000-000000009211";
const DINNER_ID = "00000000-0000-4000-8000-000000009212";
const BALL_ID = "00000000-0000-4000-8000-000000009213";
/** 13:00 in Glasgow on Saturday 3 October 2026. */
const NOW = new Date("2026-10-03T12:00:00.000Z");

const VENUE = {
  id: VENUE_ID, name: "Trades Hall Glasgow", slug: "trades-hall", address: "85 Glassford Street",
  logoUrl: null, brandColour: null, timezone: "Europe/London",
  spaces: [{ id: ROOM_ID, venueId: VENUE_ID, name: "Grand Hall", slug: "grand-hall",
    widthM: "21", lengthM: "10.5", heightM: "7", floorPlanOutline: [] }],
};

interface EmulatedReview {
  entry: PendingReviewEntry;
  history: ReviewHistoryEntry[];
}

interface ReviewEmulator {
  readonly reviews: Map<string, EmulatedReview>;
  readonly moves: { readonly id: string; readonly to: string; readonly body: unknown }[];
  /** The tight gangways of the layouts that have any. */
  readonly gangways: Map<string, GangwayPlace[]>;
}

const PENDING = new Set<ConfigurationReviewStatus>(["submitted", "under_review", "changes_requested"]);
const MOVE_PATHS: Readonly<Record<string, ConfigurationReviewStatus>> = {
  "start-review": "under_review",
  approve: "approved",
  "request-changes": "changes_requested",
  reject: "rejected",
  withdraw: "withdrawn",
};

function review(id: string, name: string, status: ConfigurationReviewStatus, submittedAt: string, eventStartsAt: string | null): EmulatedReview {
  const history: ReviewHistoryEntry[] = [{
    id: `${id.slice(0, -4)}a001`, configurationId: id, fromStatus: "draft", toStatus: "submitted",
    changedByName: "Fiona Grant", note: null, createdAt: submittedAt,
  }];
  if (status === "under_review") {
    history.push({ id: `${id.slice(0, -4)}a002`, configurationId: id, fromStatus: "submitted", toStatus: "under_review",
      changedByName: "Catherine Tait", note: null, createdAt: "2026-10-03T08:14:00.000Z" });
  }
  return {
    entry: {
      id, name, venueId: VENUE_ID, spaceId: ROOM_ID, userId: PLANNER_ID, reviewStatus: status,
      submittedAt, updatedAt: submittedAt, guestCount: 160, spaceName: "Grand Hall", plannerName: "Fiona Grant",
      eventStartsAt, stageSince: history.at(-1)?.createdAt ?? submittedAt, stageByName: history.at(-1)?.changedByName ?? null,
    },
    history,
  };
}

function snapshot(id: string, name: string) {
  return {
    id: `${id.slice(0, -4)}b001`, configurationId: id, version: 1,
    payload: {
      config: { id, name, guestCount: 160, layoutStyle: "dinner-rounds" },
      venue: { name: "Trades Hall Glasgow", address: "85 Glassford Street", logoUrl: null, timezone: "Europe/London" },
      space: { name: "Grand Hall", widthM: 21, lengthM: 10.5, heightM: 7 },
      timing: null, instructions: null, phases: [],
      totals: { entries: [{ name: "Round table", category: "table", qty: 16 }, { name: "Banquet chair", category: "chair", qty: 160 }], totalRows: 2, totalItems: 176 },
      diagramUrl: null,
      floorPlan: {
        coordinateSpace: "real_m_v1",
        outline: [{ x: 0, z: 0 }, { x: 21, z: 0 }, { x: 21, z: 10.5 }, { x: 0, z: 10.5 }],
        objects: Array.from({ length: 8 }, (_, index) => ({
          objectId: `00000000-0000-4000-8000-0000000093${String(10 + index)}`,
          assetDefinitionId: "00000000-0000-4000-8000-000000009399",
          name: "Round table", category: "table", x: 3 + (index % 4) * 5, z: 3 + Math.floor(index / 4) * 4.5,
          rotationY: 0, scale: 1, widthM: 1.8, depthM: 1.8, collisionType: "cylinder",
        })),
      },
      webViewUrl: `http://localhost:5173/hallkeeper/${id}`, generatedAt: "2026-10-01T09:00:00.000Z", approval: null,
    },
    diagramUrl: null, pdfUrl: null, sourceHash: "c".repeat(64), createdAt: "2026-10-01T09:00:00.000Z",
    createdBy: null, approvedAt: null, approvedBy: null,
  };
}

/** A place `widthM` wide against a wall of the 21 m by 10.5 m room, with the floor of the gangway that it narrows. */
function tight(id: string, gangway: string, widthM: number, [x1, z1, x2, z2]: readonly [number, number, number, number]): GangwayPlace {
  return { id, gangway, widthM, guidance: SCOTTISH_GANGWAY_GUIDANCE, sides: [gangway, "Round table 1's chairs"], decision: null,
    location: { kind: "polygon", points: [{ x: x1, z: z1 }, { x: x2, z: z1 }, { x: x2, z: z2 }, { x: x1, z: z2 }] } };
}

function gangwaysOfReview(emulator: ReviewEmulator, id: string, item: EmulatedReview): ReviewGangways {
  const deciding = item.entry.reviewStatus === "submitted" || item.entry.reviewStatus === "under_review";
  return { snapshotId: snapshot(id, item.entry.name).id, version: 1, measured: true, mayDecide: deciding, withVenue: false, places: emulator.gangways.get(id) ?? [] };
}

async function openDesk(page: Page, viewers: readonly string[] = []): Promise<ReviewEmulator> {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.clock.setFixedTime(NOW);
  await page.addInitScript(({ venueId, staffId }) => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", {
      value: { id: staffId, email: "catherine@reviews.test", role: "staff", platformRole: "none", venueId, name: "Catherine Tait" },
      writable: false,
    });
  }, { venueId: VENUE_ID, staffId: STAFF_ID });

  const emulator: ReviewEmulator = {
    reviews: new Map([
      [WEDDING_ID, review(WEDDING_ID, "Anderson wedding reception", "submitted", "2026-10-02T15:00:00.000Z", "2027-06-05T13:00:00.000Z")],
      [DINNER_ID, review(DINNER_ID, "Merchants' dinner", "submitted", "2026-10-03T09:30:00.000Z", "2026-11-20T18:30:00.000Z")],
      [BALL_ID, review(BALL_ID, "Hogmanay ball", "under_review", "2026-10-01T10:00:00.000Z", "2026-12-31T19:00:00.000Z")],
    ]),
    moves: [],
    gangways: new Map(),
  };

  await page.route(`${API}/**`, (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    if (path === "/configurations/reviews/pending") {
      const entries = [...emulator.reviews.values()].filter((item) => PENDING.has(item.entry.reviewStatus)).map((item) => item.entry);
      void route.fulfill({ json: { data: { entries } } });
      return;
    }
    const match = /^\/configurations\/([0-9a-f-]{36})\/(review\/[a-z-/]+|snapshot\/latest)$/u.exec(path);
    const item = match === null ? undefined : emulator.reviews.get(match[1] ?? "");
    if (match !== null && item !== undefined) {
      const [, id = "", rest = ""] = match;
      if (rest === "review/history") {
        void route.fulfill({ json: { data: { configurationId: id, entries: item.history } } });
      } else if (rest === "review/available-transitions") {
        void route.fulfill({ json: { data: {
          configurationId: id, currentStatus: item.entry.reviewStatus,
          availableTransitions: VALID_CONFIGURATION_REVIEW_TRANSITIONS[item.entry.reviewStatus], internalDemoReviewEligible: false,
        } } });
      } else if (rest === "snapshot/latest") {
        void route.fulfill({ json: { data: snapshot(id, item.entry.name) } });
      } else if (rest === "review/gangways") {
        if (request.method() === "POST") {
          const press = DecideGangwaysSchema.parse(request.postDataJSON());
          const key = request.headers()["idempotency-key"] ?? "";
          emulator.gangways.set(id, (emulator.gangways.get(id) ?? []).map((place, index) => (press.places.some((one) => one.id === place.id)
            ? { ...place, decision: { id: `${key.slice(0, -2)}${String(10 + index)}`, decision: press.decision, note: press.note ?? null, by: "Catherine Tait",
                mine: true, at: NOW.toISOString(), version: 1, widthM: place.widthM, press: key } }
            : place)));
        }
        void route.fulfill({ status: request.method() === "POST" ? 201 : 200, json: { data: gangwaysOfReview(emulator, id, item) } });
      } else if (rest === "review/viewers/heartbeat") {
        void route.fulfill({ json: { data: { ok: true } } });
      } else if (rest === "review/viewers") {
        void route.fulfill({ json: { data: { configurationId: id,
          viewers: viewers.map((displayName, index) => ({ userId: `00000000-0000-4000-8000-00000000948${String(index)}`, displayName, lastSeenAt: NOW.toISOString() })) } } });
      } else if (rest === "review/viewers/self") {
        void route.fulfill({ status: 204 });
      } else {
        const to = MOVE_PATHS[rest.replace("review/", "")];
        if (to === undefined || request.method() !== "POST") {
          void route.fulfill({ status: 404, json: { error: `Not emulated: ${path}` } });
          return;
        }
        const from = item.entry.reviewStatus;
        if (!VALID_CONFIGURATION_REVIEW_TRANSITIONS[from].includes(to)) {
          void route.fulfill({ status: 409, json: { error: `Cannot move from ${from} to ${to}`, code: "INVALID_TRANSITION" } });
          return;
        }
        const hold = gangwaysHold(emulator.gangways.get(id) ?? []);
        if (to === "approved" && hold !== null) {
          void route.fulfill({ status: 409, json: { error: `The layout was not approved. ${gangwaysHoldWords(hold)}`,
            code: GANGWAY_REFUSALS.undecided, details: gangwaysOfReview(emulator, id, item) } });
          return;
        }
        const body: unknown = request.postDataJSON();
        const note = typeof body === "object" && body !== null && "note" in body && typeof body.note === "string" ? body.note : null;
        emulator.moves.push({ id, to, body });
        const at = NOW.toISOString();
        item.history.push({ id: `${id.slice(0, -4)}c${String(item.history.length).padStart(3, "0")}`, configurationId: id,
          fromStatus: from, toStatus: to, changedByName: "Catherine Tait", note, createdAt: at });
        item.entry = { ...item.entry, reviewStatus: to, updatedAt: at, stageSince: at, stageByName: "Catherine Tait" };
        void route.fulfill({ json: { data: to === "approved"
          ? { reviewStatus: to, notificationPolicy: "team_requested", snapshot: snapshot(id, item.entry.name) }
          : { reviewStatus: to } } });
      }
      return;
    }
    if (path === `/venues/${VENUE_ID}` || path === "/venues") {
      void route.fulfill({ json: { data: path === "/venues" ? [VENUE] : VENUE } });
    } else if (path === "/notifications/unread-count") {
      void route.fulfill({ json: { data: { unread: 0 } } });
    } else if (path.startsWith("/notifications")) {
      void route.fulfill({ json: { data: [] } });
    } else {
      void route.fulfill({ status: 404, json: { error: `Not emulated: ${path}` } });
    }
  });
  return emulator;
}

/** A review's row, by the title it shows; its name is what the row shows. */
function queueRow(page: Page, name: string) {
  return page.locator("button[data-review-id]").filter({ has: page.locator(".enq-row__title").getByText(name, { exact: true }) });
}

/**
 * Opens the desk and waits for its queue. On a freshly started development server the desk's first load can
 * outlast a check's five seconds, and what follows is about the desk, not about how long it took to arrive.
 */
async function arriveAtDesk(page: Page, address: string): Promise<void> {
  await page.goto(address);
  await expect(queueRow(page, "Merchants' dinner")).toBeVisible({ timeout: 20_000 });
}

/**
 * A decision waits until the plan it is about has been read, and the plan can be the last answer to come. A key
 * pressed before that lands beside the decision, so the case goes on once the plan is drawn, as a reviewer does.
 */
async function planIsDrawn(page: Page, name: string): Promise<void> {
  await expect(page.getByRole("img", { name: `Plan of ${name} as submitted` })).toBeVisible();
}

test.describe("Layout reviews desk", () => {
  test("a reviewer triages three layouts with the keyboard alone, deciding each without opening a tab", async ({ page, context }) => {
    const emulator = await openDesk(page);
    const pagesOpened: string[] = [];
    context.on("page", (opened) => { pagesOpened.push(opened.url()); });

    await arriveAtDesk(page, "/dashboard?view=reviews");
    await expect(page.getByRole("main")).toHaveAccessibleName("Pending reviews");
    await expect(page.getByRole("button", { name: "2 To start" })).toBeVisible();
    await expect(page.getByRole("button", { name: "1 In review" })).toBeVisible();
    const wedding = queueRow(page, "Anderson wedding reception");
    await expect(wedding).toHaveAttribute("tabindex", "0");
    await wedding.focus();

    // The first layout: open it, start the review, approve it.
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { level: 2, name: "Anderson wedding reception" })).toBeFocused();
    await expect(page).toHaveURL(new RegExp(`review=${WEDDING_ID}`, "u"));
    // The steps arrive with the review's gates; the reader tabs to them once shown.
    await planIsDrawn(page, "Anderson wedding reception");
    await expect(page.getByRole("button", { name: "Start review" })).toBeVisible();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Start review" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: "Approve…" })).toBeFocused();
    await expect(page.getByTestId("review-claim")).toHaveText("In review with you since 13:00");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("approve-consequence")).toHaveText("Approving emails the planner and your venue's hallkeepers.");
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Approve and email" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByText("Approved. The planner and your hallkeepers are being emailed.")).toBeVisible();
    await expect(queueRow(page, "Anderson wedding reception")).toHaveCount(0);

    // The next layout: send it back to its planner with a note.
    await expect(page.getByRole("button", { name: "Open the next review" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { level: 2, name: "Merchants' dinner" })).toBeFocused();
    await planIsDrawn(page, "Merchants' dinner");
    await expect(page.getByRole("button", { name: "Start review" })).toBeVisible();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Start review" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: "Approve…" })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Ask for changes…" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByLabel("What needs to change")).toBeFocused();
    await page.keyboard.type("Keep the 1.2 m route clear beside the main doors.");
    await page.keyboard.press("Control+Enter");
    await expect(page.getByText("Back with Fiona Grant for changes. It returns to To start when it is submitted again.")).toBeVisible();
    await expect(queueRow(page, "Merchants' dinner")).toHaveAccessibleName(/With planner/u);

    // The third, already in review: j carries on down the queue from here.
    await page.keyboard.press("j");
    await expect(page.getByRole("heading", { level: 2, name: "Hogmanay ball" })).toBeFocused();
    await expect(page.getByRole("button", { name: "Approve…" })).toBeEnabled();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Approve…" })).toBeFocused();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Approve and email" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByText("Approved. The planner and your hallkeepers are being emailed.")).toBeVisible();
    await expect(page.getByText("Nothing else is waiting on you.")).toBeVisible();

    expect(emulator.moves.map((move) => `${move.id === WEDDING_ID ? "wedding" : move.id === DINNER_ID ? "dinner" : "ball"}:${move.to}`)).toEqual([
      "wedding:under_review", "wedding:approved", "dinner:under_review", "dinner:changes_requested", "ball:approved",
    ]);
    // The request names the version the desk showed, so the API can refuse it once a newer one is in.
    expect(emulator.moves.find((move) => move.to === "changes_requested")?.body).toEqual({
      note: "Keep the 1.2 m route clear beside the main doors.", snapshotId: snapshot(DINNER_ID, "Merchants' dinner").id,
    });
    await expect(page.getByTestId("reviews-summary")).toHaveText("Nothing is waiting to be started. 1 layout with its planner for changes.");
    // Every decision was made here: no tab or window opened.
    expect(pagesOpened).toEqual([]);
    expect(context.pages()).toHaveLength(1);
  });

  test("a layout is approved once its tight gangways are accepted, by the keyboard alone and on a phone", async ({ page }) => {
    const emulator = await openDesk(page);
    emulator.gangways.set(BALL_ID, [
      tight("gangway:zMin:table-1+wall:zMin", "the window wall", 0.66, [2, 0, 4, 1.1]),
      tight("gangway:zMin:table-2+wall:zMin", "the window wall", 0.72, [7, 0, 9, 1.1]),
      tight("gangway:xMax:table-3+wall:xMax", "the door wall", 0.9, [19.9, 4, 21, 6]),
    ]);
    await arriveAtDesk(page, `/dashboard?view=reviews&review=${BALL_ID}`);
    const windows = page.locator('[data-gangway="zMin"]'), doors = page.locator('[data-gangway="xMax"]');
    await expect(page.getByText("It can be approved once every tight gangway is accepted. 2 gangways still need a decision.")).toBeVisible();
    await expect(page.getByRole("img", { name: /with 2 tight gangways marked$/u })).toBeVisible();

    // The approval leads to what it waits for, and one press accepts both places on that wall.
    await page.getByRole("button", { name: "Approve…" }).focus();
    await page.keyboard.press("Enter");
    await expect(windows).toBeFocused();
    await expect(windows).toBeInViewport({ ratio: 1 });
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Accept it: the window wall" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(windows).toContainText("Accepted by you, 13:00.");
    await expect(windows).toBeFocused();

    // The other one is refused, in words that stand ready where the layout is sent back.
    await page.getByRole("button", { name: "Refuse it: the door wall" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByLabel("Why it is refused")).toBeFocused();
    await page.keyboard.type("The trolley does not pass there.");
    await page.keyboard.press("Control+Enter");
    await expect(doors).toContainText("Refused by you, 13:00.");
    await page.getByRole("button", { name: "Ask for changes…" }).click();
    await expect(page.getByLabel("What needs to change")).toHaveValue("2, between the door wall and Round table 1's chairs (0.90 m): The trolley does not pass there.");
    await page.getByRole("button", { name: "Cancel" }).click();

    // On a phone: every press is a finger's height, the marks on the plan are the message's and can be read, and nothing runs off the side.
    await page.setViewportSize({ width: 390, height: 844 });
    // Within half a second of a change, a press on what has come there is taken for the second tap of the one before.
    const pastASecondTap = (): Promise<void> => page.waitForTimeout(600);
    await pastASecondTap();
    await doors.getByRole("button", { name: "Change it: the door wall" }).click();
    await expect(page.getByRole("button", { name: "Keep it as it is" })).toBeVisible();
    for (const press of await doors.getByRole("button").all()) expect((await press.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    await expect(page.locator(".rev-plan__plate text")).toHaveText(["1a", "1b", "2"]);
    const numberOnPlan = await page.locator(".rev-plan__gangway text").first().evaluate((mark) => {
      const scale = mark instanceof SVGTextElement ? mark.getScreenCTM()?.a ?? 0 : 0;
      return Number.parseFloat(getComputedStyle(mark).fontSize) * scale;
    });
    expect(numberOnPlan).toBeGreaterThanOrEqual(12);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
    await pastASecondTap();
    await page.getByRole("button", { name: "Accept it: the door wall" }).click();
    await expect(page.getByText("Every one is accepted.")).toBeVisible();
    await page.getByRole("button", { name: "Back to the next step" }).click();
    await expect(page.getByRole("button", { name: "Approve…" })).toBeFocused();
    await page.keyboard.press("Enter");
    await page.getByRole("button", { name: "Approve and email" }).click();
    await expect(page.getByText("Approved. The planner and your hallkeepers are being emailed.")).toBeVisible();
    expect(emulator.moves.map(({ to }) => to)).toEqual(["approved"]);
  });

  test("the open review survives a reload through its address, and a colleague looking at it reads at 4.5:1 or better", async ({ page }) => {
    await openDesk(page, ["Ross Kerr"]);
    await arriveAtDesk(page, `/dashboard?view=reviews&review=${DINNER_ID}`);
    await expect(page.getByRole("heading", { level: 2, name: "Merchants' dinner" })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("heading", { level: 2, name: "Merchants' dinner" })).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`review=${DINNER_ID}`, "u"));
    await expect(queueRow(page, "Merchants' dinner")).toHaveAttribute("aria-current", "true");

    const presence = page.getByTestId("review-presence");
    await expect(presence).toHaveText("Ross Kerr is looking at this too.");
    const { words, behind } = await presence.evaluate((element) => {
      let ground: Element | null = element;
      while (ground !== null && /rgba?\(0, 0, 0, 0\)|transparent/u.test(getComputedStyle(ground).backgroundColor)) ground = ground.parentElement;
      return { words: getComputedStyle(element).color, behind: ground === null ? "rgb(255, 255, 255)" : getComputedStyle(ground).backgroundColor };
    });
    expect(contrastBetween(words, behind)).toBeGreaterThanOrEqual(4.5);

    // Closing the review takes it out of the address.
    await page.getByRole("button", { name: "Close review" }).click();
    await expect(page).not.toHaveURL(/review=/u);
    await expect(page.getByRole("complementary", { name: "Queue overview" })).toBeVisible();
  });
});
