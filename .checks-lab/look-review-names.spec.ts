import { expect, test, type Page } from "@playwright/test";
import { VALID_CONFIGURATION_REVIEW_TRANSITIONS, type ConfigurationReviewStatus } from "@omnitwin/types";
import type { PendingReviewEntry, ReviewHistoryEntry } from "../src/api/configuration-reviews.js";
import { contrastBetween } from "./support/readability.js";

// ---------------------------------------------------------------------------
// E2E: the Layout reviews desk (roadmap X2).
//
// The review API is emulated in memory over the real state machine: each
// review's gates are the transitions `@omnitwin/types` allows from where it
// stands (a staff reviewer holds every venue and submitter edge), a move the
// machine forbids is refused with the API's 409, and every move is written to
// the review's timeline. Nothing about a transition is mocked per test.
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
      totals: { entries: [{ name: "Six-foot round table with the ivory cloth and the gold organza runner of the spring fair", category: "table", qty: 16 }, { name: "Banquetchairwithoutanybreakinitsnamefromasuppliersownlist", category: "chair", qty: 160 }], totalRows: 2, totalItems: 176 },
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

function queueRow(page: Page, name: string) {
  return page.locator(`button[data-review-id][aria-label^="${name},"]`);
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

for (const width of [320, 390, 768, 1280]) {
  test(`a review whose things have long names at ${String(width)}`, async ({ page }) => {
    await openDesk(page);
    await page.setViewportSize({ width, height: width < 500 ? 844 : 900 });
    await arriveAtDesk(page, `/dashboard?view=reviews&review=${WEDDING_ID}`);
    await planIsDrawn(page, "Anderson wedding reception");
    const items = page.locator(".rev-plan__items");
    await items.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${process.env.LAB_OUT ?? "test-results"}/review-names-${String(width)}.png` });
    await items.screenshot({ path: `${process.env.LAB_OUT ?? "test-results"}/review-names-${String(width)}-part.png` });
    expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  });
}
