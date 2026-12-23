import { test, expect, type Page } from "@playwright/test";

// ---------------------------------------------------------------------------
// E2E: Planner submit-for-review flow
//
// Final leg of the three-role journey (planner → staff → hallkeeper).
// The planner is editing a config in the 3D editor; the SubmitForReviewPanel
// surfaces a "Submit for Approval" CTA when the config is in an
// editable review state (draft / changes_requested / rejected).
//
// This spec mocks every backend call that the editor startup + submit
// action performs, then verifies:
//   1. The panel surfaces the submit button in an editable state.
//   2. Clicking submit posts to /configurations/:id/review/submit.
//   3. On success, the panel flips to the locked (submitted) state.
//   4. A layout whose room is not known is not sent, and the panel says why.
//   5. A layout the venue sent back opens with the venue's answer and note.
//
// The editor's 3D canvas isn't asserted on — we rely on the panel's
// `data-testid` hooks (`submit-for-review-panel`, `submit-for-review-button`,
// `withdraw-review-button`) which don't depend on R3F rendering.
// ---------------------------------------------------------------------------

const API = "http://localhost:3001";
const CONFIG_ID = "11111111-1111-4111-8111-111111111111";
const SPACE_ID = "22222222-2222-4222-8222-222222222222";
const VENUE_ID = "33333333-3333-4333-8333-333333333333";
const ROOM = `${API}/venues/${VENUE_ID}/spaces/${SPACE_ID}`;

const MOCK_OBJECT = {
  id: "e2e-submit-object-001",
  configurationId: CONFIG_ID,
  assetDefinitionId: "round-table-6ft",
  positionX: "0",
  positionY: "0",
  positionZ: "0",
  rotationX: "0",
  rotationY: "0",
  rotationZ: "0",
  scale: "1",
  sortOrder: 0,
  metadata: null,
};

const MOCK_REVIEW_SNAPSHOT = {
  id: "44444444-4444-4444-8444-444444444444",
  configurationId: CONFIG_ID,
  version: 1,
  payload: {
    config: {
      id: CONFIG_ID,
      name: "Submit Review Layout",
      layoutStyle: "dinner-rounds",
      guestCount: 80,
    },
    venue: {
      name: "Trades Hall Glasgow",
      address: "85 Glassford Street",
      logoUrl: null,
      timezone: "Europe/London",
    },
    space: {
      name: "Grand Hall",
      widthM: 21,
      lengthM: 10,
      heightM: 7,
    },
    timing: null,
    instructions: null,
    phases: [],
    totals: {
      entries: [],
      totalRows: 0,
      totalItems: 0,
    },
    diagramUrl: null,
    webViewUrl: `http://localhost:5173/hallkeeper/${CONFIG_ID}`,
    generatedAt: "2026-04-17T09:00:00.000Z",
    approval: null,
  },
  diagramUrl: null,
  pdfUrl: null,
  sourceHash: "0".repeat(64),
  createdAt: "2026-04-17T09:00:00.000Z",
  createdBy: null,
  approvedAt: null,
  approvedBy: null,
};

async function seedAuthenticatedPlanner(page: Page): Promise<void> {
  await page.addInitScript(() => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", {
      value: {
        id: "e2e-planner-submit",
        email: "planner@e2e.test",
        role: "planner",
        venueId: null,
        name: "E2E Planner",
      },
      writable: false,
    });
  });
}

/**
 * Bare minimum API stubs for the editor + review panel. The editor's
 * auto-save WebSocket is left unmocked — the submit flow doesn't
 * depend on it resolving, just on the REST endpoints.
 */
/** What the venue wrote when it sent the layout back. */
const VENUE_NOTE = "Please move the top table back from the fire exit.";

/** The layout's review history as the route answers it, oldest first: sent, read, and sent back with a note. */
function historyFor(status: "draft" | "changes_requested" | "rejected"): readonly Record<string, string | null>[] {
  if (status === "draft") return [];
  const line = (n: number, fromStatus: string, toStatus: string, createdAt: string, note: string | null) => ({
    id: `55555555-5555-4555-8555-00000000000${String(n)}`, configurationId: CONFIG_ID,
    fromStatus, toStatus, changedByName: "Venue reviewer", note, createdAt,
  });
  return [
    line(1, "draft", "submitted", "2026-04-15T09:00:00.000Z", null),
    line(2, "submitted", "under_review", "2026-04-16T09:00:00.000Z", null),
    line(3, "under_review", status, "2026-04-16T15:30:00.000Z", VENUE_NOTE),
  ];
}

async function mockSubmitFlow(
  page: Page,
  opts: { initialStatus: "draft" | "changes_requested" | "rejected" },
): Promise<{ submitCalls: number }> {
  const state = { submitCalls: 0, currentStatus: opts.initialStatus as string };

  await page.route(`${API}/configurations/${CONFIG_ID}`, (route) => {
    void route.fulfill({
      json: {
        data: {
          id: CONFIG_ID,
          spaceId: SPACE_ID,
          venueId: VENUE_ID,
          userId: "e2e-planner-submit",
          name: "Submit Review Layout",
          isPublicPreview: false,
          revision: 1,
          objects: [MOCK_OBJECT],
        },
      },
    });
  });

  await page.route(`${API}/public/configurations/${CONFIG_ID}`, (route) => {
    void route.fulfill({
      json: {
        data: {
          id: CONFIG_ID,
          spaceId: SPACE_ID,
          venueId: VENUE_ID,
          userId: "e2e-planner-submit",
          name: "Submit Review Layout",
          isPublicPreview: false,
          revision: 1,
          objects: [MOCK_OBJECT],
        },
      },
    });
  });

  // The layout's own room, with the floor outline the planner requires of a room: without one the room's read
  // fails, and a layout whose room is not known is not sent (T-856). A plain room, and not the Grand Hall: the hall
  // and its capture take most of a case's thirty seconds to draw on a busy runner, and nothing here looks at the room.
  await page.route(ROOM, (route) => {
    void route.fulfill({
      json: {
        data: {
          id: SPACE_ID,
          venueId: VENUE_ID,
          name: "Review Room",
          slug: "review-room",
          widthM: "21",
          lengthM: "10",
          heightM: "7",
          // Centred on the origin, as stored rooms are, so the layout's table at (0, 0) stands in the middle of it.
          floorPlanOutline: [{ x: -10.5, y: -5 }, { x: 10.5, y: -5 }, { x: 10.5, y: 5 }, { x: -10.5, y: 5 }],
        },
      },
    });
  });

  await page.route(`${API}/configurations/${CONFIG_ID}/review/available-transitions*`, (route) => {
    void route.fulfill({
      json: {
        data: {
          configurationId: CONFIG_ID,
          currentStatus: state.currentStatus,
          availableTransitions: ["submitted", "withdrawn"],
        },
      },
    });
  });

  await page.route(`${API}/configurations/${CONFIG_ID}/review/history*`, (route) => {
    void route.fulfill({ json: { data: { configurationId: CONFIG_ID, entries: historyFor(opts.initialStatus) } } });
  });

  await page.route(`${API}/configurations/${CONFIG_ID}/review/submit`, (route) => {
    state.submitCalls += 1;
    state.currentStatus = "submitted";
    void route.fulfill({
      json: {
        data: {
          created: true,
          snapshot: MOCK_REVIEW_SNAPSHOT,
          reviewStatus: "submitted",
        },
      },
    });
  });

  // Prevent orthographic capture + thumbnail PUT from flaking the test.
  await page.route(`${API}/configurations/${CONFIG_ID}/public-thumbnail`, (route) => {
    void route.fulfill({ status: 200, json: { data: { ok: true } } });
  });

  return state;
}

// Allow the authenticated editor bootstrap to settle before testing the
// review disclosure. The existing visibility budget stays unchanged.
const PANEL_VISIBLE_TIMEOUT = 20_000;

// A layout its reader can send arrives with its review panel open: nothing to unfold before sending.
async function openReview(page: Page, status: "Draft" | "Changes Requested"): Promise<void> {
  const disclosure = page.getByRole("button", { name: `Review saved plan: ${status}`, exact: true });
  await expect(disclosure).toBeVisible({ timeout: PANEL_VISIBLE_TIMEOUT });
  await expect(disclosure).toHaveAttribute("aria-expanded", "true");
}

test.describe("Planner submit for review", () => {
  test("draft config surfaces the 'Submit for Approval' button", async ({ page }) => {
    await seedAuthenticatedPlanner(page);
    await mockSubmitFlow(page, { initialStatus: "draft" });
    await page.goto(`/plan/${CONFIG_ID}`);
    await openReview(page, "Draft");

    const button = page.getByTestId("submit-for-review-button");
    await expect(button).toBeVisible({ timeout: PANEL_VISIBLE_TIMEOUT });
    await expect(button).toHaveText(/Submit for Approval/i);
  });

  test("clicking Submit hits the /submit endpoint and flips UI to locked", async ({ page }) => {
    await seedAuthenticatedPlanner(page);
    const state = await mockSubmitFlow(page, { initialStatus: "draft" });
    await page.goto(`/plan/${CONFIG_ID}`);
    await openReview(page, "Draft");

    const button = page.getByTestId("submit-for-review-button");
    await expect(button).toBeVisible({ timeout: PANEL_VISIBLE_TIMEOUT });
    await button.click();

    // The submit endpoint was called.
    await expect.poll(() => state.submitCalls, { timeout: 5_000 }).toBeGreaterThan(0);

    // Panel re-renders to the locked state — withdraw replaces submit.
    const withdraw = page.getByTestId("withdraw-review-button");
    await expect(withdraw).toBeVisible({ timeout: 5_000 });
  });

  // The layout's gangway review goes to the venue with it, and is worked out from the room's own size and doors.
  test("a layout whose room could not be loaded is not sent, and the panel says to reload", async ({ page }) => {
    await seedAuthenticatedPlanner(page);
    const state = await mockSubmitFlow(page, { initialStatus: "draft" });
    // Registered after the stand-in's own answer, so this is the one the page gets: the read fails, as on a lost connection.
    await page.route(ROOM, (route) => { void route.abort("failed"); });
    await page.goto(`/plan/${CONFIG_ID}`);
    await openReview(page, "Draft");

    const button = page.getByTestId("submit-for-review-button");
    await expect(button).toBeVisible({ timeout: PANEL_VISIBLE_TIMEOUT });
    await button.click();

    await expect(page.getByRole("alert").filter({ hasText: "its room" }))
      .toHaveText("This layout is saved, but its room could not be loaded, so it was not sent. Reload the page, then send it again.");
    expect(state.submitCalls).toBe(0);
    await expect(button).toBeVisible();
    await expect(page.getByTestId("withdraw-review-button")).toBeHidden();
  });
  // A room still loading is refused in other words ("has not loaded yet ... Try again in a moment"). That is held by a
  // case on the page itself (gangway-review-room.test.tsx): in the 3D room the arrival waits for the room to be known,
  // so the way to press Send before it is the 2D plan.

  test("changes_requested state also surfaces the submit button (re-submit path)", async ({ page }) => {
    await seedAuthenticatedPlanner(page);
    await mockSubmitFlow(page, { initialStatus: "changes_requested" });
    await page.goto(`/plan/${CONFIG_ID}`);
    await openReview(page, "Changes Requested");

    // The venue's answer and its note, read as the plan opens.
    const answer = page.getByTestId("venue-answer");
    await expect(answer).toContainText("The venue asked for changes");
    await expect(answer).toContainText(VENUE_NOTE);
    const button = page.getByTestId("submit-for-review-button");
    await expect(button).toBeVisible({ timeout: PANEL_VISIBLE_TIMEOUT });
  });
});
