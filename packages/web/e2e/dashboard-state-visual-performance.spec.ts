import { expect, test, type Page } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { VALID_CONFIGURATION_REVIEW_TRANSITIONS, type VenueDashboardAnalytics } from "@omnitwin/types";
import type { PendingReviewEntry, ReviewHistoryEntry } from "../src/api/configuration-reviews.js";
import type { Loadout, LoadoutDetail, LoadoutDetailPhoto } from "../src/api/loadouts.js";
import type { PricingRule } from "../src/api/pricing.js";
import type { Space } from "../src/api/spaces.js";
import {
  collectAccessibilityAudit,
  expectAccessibilityAuditClean,
  type AccessibilityAuditResult,
  type AccessibilityViewport,
} from "./support/accessibility-audit.js";

const API = "http://localhost:3001";
const NOW = "2026-06-18T12:00:00.000Z";
const VENUE_ID = "00000000-0000-4000-8000-000000004001";
const SPACE_ID = "00000000-0000-4000-8000-000000004002";
const EVENT_ID = "00000000-0000-4000-8000-000000004003";
const CONFIG_ID = "00000000-0000-4000-8000-000000004007";
const SNAPSHOT_ID = "00000000-0000-4000-8000-000000004008";
const NOTIFICATION_ID = "00000000-0000-4000-8000-000000004009";
const LOADOUT_ID = "00000000-0000-4000-8000-000000004019";
const LOADOUT_PHOTO_ID = "00000000-0000-4000-8000-000000004030";
const LOADOUT_SECOND_PHOTO_ID = "00000000-0000-4000-8000-000000004031";
const HASH = "b".repeat(64);

const SAMPLE_MS = Number.parseInt(process.env.FRAME_BUDGET_SAMPLE_MS ?? "1200", 10);
const TARGET_FRAME_MS = 16.7;
const PASS_P95_MS = Number.parseFloat(process.env.FRAME_BUDGET_PASS_P95_MS ?? "18.5");
const MAX_SUSTAINED_OVER_BUDGET = Number.parseInt(process.env.FRAME_BUDGET_MAX_SUSTAINED ?? "1", 10);
const artifactDir = (): string => test.info().outputPath("dashboard-state");

type SeedRole = "staff" | "planner" | "hallkeeper" | "admin" | "platform-admin" | "manager" | "supplier";
type DashboardViewportName = "desktop" | "mobile";

interface PageProblems {
  readonly pageErrors: readonly string[];
  readonly consoleErrors: readonly string[];
}

interface DashboardMockOptions {
  readonly failVenues?: boolean;
  readonly failAnalytics?: boolean;
  readonly failReviewApprove?: boolean;
  readonly failLoadoutCaption?: boolean;
}

interface FrameSummary {
  readonly count: number;
  readonly averageMs: number;
  readonly p95Ms: number;
  readonly maxMs: number;
  readonly overTargetCount: number;
  readonly sustainedOverTarget: number;
  readonly overPassBudgetCount: number;
  readonly sustainedOverPassBudget: number;
}

interface CdpDelta {
  readonly scriptDurationMs: number;
  readonly layoutDurationMs: number;
  readonly recalcStyleDurationMs: number;
  readonly taskDurationMs: number;
  readonly jsHeapUsedBytes: number;
}

interface StatePassResult {
  readonly name: string;
  readonly viewport: DashboardViewportName;
  readonly screenshotPath: string;
  readonly screenshotBytes: number;
  readonly idle: FrameSummary;
  readonly interaction: FrameSummary;
  readonly cdp: CdpDelta;
  readonly passed: boolean;
}

interface CdpMetricsPayload {
  readonly metrics: readonly {
    readonly name: string;
    readonly value: number;
  }[];
}

const results: StatePassResult[] = [];
const accessibilityResults: AccessibilityAuditResult[] = [];

function accessibilityViewport(name: DashboardViewportName): AccessibilityViewport {
  if (name === "mobile") return { name: "mobile", width: 390, height: 844 };
  return { name: "desktop", width: 1440, height: 900 };
}

function watchPageProblems(page: Page): PageProblems {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];

  page.on("pageerror", (error) => {
    pageErrors.push(error.message);
  });
  page.on("console", (message) => {
    const text = message.text();
    if (
      message.type() === "error" &&
      !text.startsWith("Failed to load resource:") &&
      !text.includes("button audit") &&
      !text.includes("t469")
    ) {
      consoleErrors.push(text);
    }
  });

  return { pageErrors, consoleErrors };
}

async function seedAuthenticatedUser(page: Page, role: SeedRole): Promise<void> {
  await page.addInitScript(({ seedRole, venueId }) => {
    const roleSuffix: Record<string, string> = {
      staff: "91",
      planner: "92",
      hallkeeper: "93",
      admin: "94",
      "platform-admin": "97",
      manager: "95",
      supplier: "96",
    };
    const isPlatformAdmin = seedRole === "platform-admin";
    const venueRole = isPlatformAdmin ? "admin" : seedRole;

    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", {
      value: {
        id: `00000000-0000-4000-8000-0000000040${roleSuffix[seedRole] ?? "99"}`,
        email: `${seedRole}@t469-frame.test`,
        role: venueRole,
        platformRole: isPlatformAdmin ? "admin" : "none",
        venueId: isPlatformAdmin ? null : venueId,
        name: `${seedRole[0]?.toUpperCase() ?? "U"}${seedRole.slice(1)} Frame Budget`,
      },
      writable: false,
    });
  }, { seedRole: role, venueId: VENUE_ID });
}

function venueDetailFixture() {
  return {
    id: VENUE_ID,
    name: "Trades Hall Glasgow",
    slug: "trades-hall",
    address: "85 Glassford Street",
    logoUrl: null,
    brandColour: null,
    spaces: [spaceFixture()],
  };
}

function spaceFixture() {
  return {
    id: SPACE_ID,
    venueId: VENUE_ID,
    name: "Grand Hall",
    slug: "grand-hall",
    widthM: "21",
    lengthM: "10.5",
    heightM: "7.5",
    floorPlanOutline: [
      { x: 0, y: 0 },
      { x: 21, y: 0 },
      { x: 21, y: 10.5 },
      { x: 0, y: 10.5 },
    ],
  };
}

function dashboardSpaceFixture(): Space {
  return {
    ...spaceFixture(),
    loadoutCount: 1,
  };
}

function pricingRuleFixture(): PricingRule {
  return {
    id: "00000000-0000-4000-8000-000000004038",
    venueId: VENUE_ID,
    spaceId: SPACE_ID,
    name: "Grand Hall Half Day",
    type: "flat_rate",
    amount: "950.00",
    currency: "GBP",
    minHours: null,
    minGuests: null,
    isActive: true,
    validFrom: null,
    validTo: null,
  };
}

// The review is in review, so its gates are the ones the state machine
// itself allows from there (roadmap X2 retired a fixture that offered
// approval straight from "submitted", which the API refuses).
function pendingReviewFixture(): PendingReviewEntry {
  return {
    id: CONFIG_ID,
    name: "Reception Room dinner review",
    venueId: VENUE_ID,
    spaceId: SPACE_ID,
    userId: null,
    reviewStatus: "under_review",
    submittedAt: "2026-06-18T09:00:00.000Z",
    updatedAt: NOW,
    guestCount: 120,
    spaceName: "Reception Room",
    plannerName: null,
    eventStartsAt: "2026-09-12T17:00:00.000Z",
    stageSince: "2026-06-18T10:30:00.000Z",
    stageByName: "Staff Frame Budget",
  };
}

function reviewHistoryFixture(): ReviewHistoryEntry[] {
  return [{
    id: "00000000-0000-4000-8000-000000004024",
    configurationId: CONFIG_ID,
    fromStatus: "draft",
    toStatus: "submitted",
    changedByName: "Planner Frame Budget",
    note: "Submitted for venue review.",
    createdAt: "2026-06-18T09:00:00.000Z",
  }, {
    id: "00000000-0000-4000-8000-000000004025",
    configurationId: CONFIG_ID,
    fromStatus: "submitted",
    toStatus: "under_review",
    changedByName: "Staff Frame Budget",
    note: null,
    createdAt: "2026-06-18T10:30:00.000Z",
  }];
}

/** The plan as it was submitted: a real sheet, so the panel draws it. */
function reviewSnapshotFixture() {
  return {
    ...snapshotEnvelopeFixture(),
    version: 1,
    createdAt: "2026-06-18T09:00:00.000Z",
    approvedAt: null,
    payload: {
      config: { id: CONFIG_ID, name: "Reception Room dinner review", guestCount: 120, layoutStyle: "dinner-rounds" },
      venue: { name: "Trades Hall Glasgow", address: "85 Glassford Street", logoUrl: null, timezone: "Europe/London" },
      space: { name: "Reception Room", widthM: 12, lengthM: 8, heightM: 4 },
      timing: null,
      instructions: null,
      phases: [],
      totals: {
        entries: [{ name: "Round table", category: "table", qty: 12 }, { name: "Banquet chair", category: "chair", qty: 120 }],
        totalRows: 2,
        totalItems: 132,
      },
      diagramUrl: null,
      floorPlan: {
        coordinateSpace: "real_m_v1",
        outline: [{ x: 0, z: 0 }, { x: 12, z: 0 }, { x: 12, z: 8 }, { x: 0, z: 8 }],
        objects: Array.from({ length: 6 }, (_, index) => ({
          objectId: `00000000-0000-4000-8000-0000000041${String(10 + index)}`,
          assetDefinitionId: "00000000-0000-4000-8000-000000004199",
          name: "Round table", category: "table", x: 2 + (index % 3) * 4, z: 2.5 + Math.floor(index / 3) * 3.5,
          rotationY: 0, scale: 1, widthM: 1.8, depthM: 1.8, collisionType: "cylinder",
        })),
      },
      webViewUrl: `http://localhost:5173/hallkeeper/${CONFIG_ID}`,
      generatedAt: "2026-06-18T09:00:00.000Z",
      approval: null,
    },
  };
}

function snapshotEnvelopeFixture() {
  return {
    id: SNAPSHOT_ID,
    configurationId: CONFIG_ID,
    version: 2,
    payload: {},
    diagramUrl: null,
    pdfUrl: null,
    sourceHash: HASH,
    createdAt: NOW,
    createdBy: null,
    approvedAt: NOW,
    approvedBy: null,
  };
}

function loadoutPhotoFixture(overrides: Partial<LoadoutDetailPhoto> = {}): LoadoutDetailPhoto {
  return {
    id: LOADOUT_PHOTO_ID,
    fileId: "00000000-0000-4000-8000-000000004034",
    caption: "Room entrance",
    sortOrder: 0,
    fileKey: "loadouts/setup-entrance.jpg",
    filename: "setup-entrance.jpg",
    contentType: "image/jpeg",
    // No signed URL, so the card shows its filename, as the baselines expect.
    readUrl: null,
    ...overrides,
  };
}

function loadoutFixture(): Loadout {
  return {
    id: LOADOUT_ID,
    name: "Ceremony reference setup",
    description: "Room reference for a formal ceremony layout.",
    createdAt: NOW,
    photoCount: 2,
    coverFileKey: "loadouts/setup-entrance.jpg",
  };
}

function loadoutDetailFixture(): LoadoutDetail {
  return {
    id: LOADOUT_ID,
    spaceId: SPACE_ID,
    venueId: VENUE_ID,
    name: "Ceremony reference setup",
    description: "Room reference for a formal ceremony layout.",
    createdAt: NOW,
    updatedAt: NOW,
    photos: [
      loadoutPhotoFixture(),
      loadoutPhotoFixture({
        id: LOADOUT_SECOND_PHOTO_ID,
        fileId: "00000000-0000-4000-8000-000000004033",
        caption: null,
        sortOrder: 1,
        fileKey: "loadouts/ceremony-platform.jpg",
        filename: "ceremony-platform.jpg",
      }),
    ],
  };
}

function revenueAnalyticsFixture(): VenueDashboardAnalytics {
  return {
    generatedAt: NOW,
    currency: "GBP",
    pipelineValueMinor: 475_000,
    enquiryConversionPercent: 42,
    proposalStatusCounts: {
      draft: 2,
      sent: 3,
      accepted: 1,
      changes_requested: 1,
    },
    roomUtilisation: [
      {
        spaceId: SPACE_ID,
        roomName: "Grand Hall",
        bookedEvents: 4,
        proposedEvents: 3,
        utilisationPercent: 64,
        reviewBottlenecks: 1,
      },
    ],
    revenueScenarios: [
      {
        id: "00000000-0000-4000-8000-000000004016",
        venueId: VENUE_ID,
        eventId: EVENT_ID,
        configurationId: null,
        quoteId: null,
        name: "Dinner reception planning scenario",
        scenarioKind: "quote_based",
        status: "active",
        currency: "GBP",
        plannedGuestCount: 120,
        estimatedRevenueMinor: 220_000,
        estimatedCostMinor: 70_000,
        estimatedMarginMinor: 150_000,
        comfortStatus: "review_required",
        reviewGateCount: 2,
        createdBy: null,
        createdAt: NOW,
        updatedAt: NOW,
      },
    ],
    comfortFloorWarnings: ["Bar queue comfort floor requires review."],
    reviewBottlenecks: ["Route clearance gate needs human review."],
    disclosure: "Commercial planning insight - review constraints preserved",
  };
}

async function mockDashboardRoutes(page: Page, options: DashboardMockOptions = {}): Promise<void> {
  let failLoadoutCaption = options.failLoadoutCaption === true;
  let failReviewApprove = options.failReviewApprove === true;
  let remainingAnalyticsFailures = options.failAnalytics === true ? 2 : 0;

  await page.route(`${API}/venues`, (route) => {
    if (options.failVenues === true) {
      void route.fulfill({ status: 500, json: { error: "t469 venue registry failure", code: "INTERNAL_ERROR" } });
      return;
    }
    void route.fulfill({ json: { data: [venueDetailFixture()] } });
  });
  await page.route(`${API}/venues/${VENUE_ID}`, (route) => {
    void route.fulfill({ json: { data: venueDetailFixture() } });
  });
  await page.route(`${API}/venues/${VENUE_ID}/spaces`, (route) => {
    void route.fulfill({ json: { data: [dashboardSpaceFixture()] } });
  });
  await page.route(`${API}/venues/${VENUE_ID}/spaces/${SPACE_ID}`, (route) => {
    void route.fulfill({ json: { data: spaceFixture() } });
  });
  await page.route(`${API}/venues/${VENUE_ID}/pricing`, (route) => {
    void route.fulfill({ json: { data: [pricingRuleFixture()] } });
  });
  await page.route(`${API}/enquiries**`, (route) => {
    void route.fulfill({ json: { data: [], meta: { total: 0, limit: 20, offset: 0 } } });
  });
  await page.route(`${API}/notifications**`, (route) => {
    // The shell's nav chip reads /notifications/unread-count, as the API serves it.
    if (new URL(route.request().url()).pathname === "/notifications/unread-count") {
      void route.fulfill({ json: { data: { unread: 1 } } });
      return;
    }
    void route.fulfill({
      json: {
        data: [
          {
            id: NOTIFICATION_ID,
            changeId: "00000000-0000-4000-8000-000000004006",
            eventId: EVENT_ID,
            venueId: VENUE_ID,
            audienceRole: "staff",
            recipientUserId: null,
            title: "Guest count updated",
            body: "The client updated the guest count. Review the plan before the handoff is used.",
            severity: "attention",
            actionPath: `/ops/events/${EVENT_ID}`,
            createdAt: NOW,
            readAt: null,
          },
        ],
      },
    });
  });
  await page.route(`${API}/analytics/venue-dashboard**`, (route) => {
    if (remainingAnalyticsFailures > 0) {
      remainingAnalyticsFailures -= 1;
      void route.fulfill({ status: 500, json: { error: "t469 analytics unavailable", code: "INTERNAL_ERROR" } });
      return;
    }
    void route.fulfill({ json: { data: revenueAnalyticsFixture() } });
  });
  await page.route(`${API}/configurations/reviews/pending`, (route) => {
    void route.fulfill({ json: { data: { entries: [pendingReviewFixture()] } } });
  });
  await page.route(`${API}/configurations/${CONFIG_ID}/review/history`, (route) => {
    void route.fulfill({ json: { data: { configurationId: CONFIG_ID, entries: reviewHistoryFixture() } } });
  });
  await page.route(`${API}/configurations/${CONFIG_ID}/review/available-transitions`, (route) => {
    void route.fulfill({
      json: {
        data: {
          configurationId: CONFIG_ID,
          currentStatus: "under_review",
          availableTransitions: VALID_CONFIGURATION_REVIEW_TRANSITIONS.under_review,
        },
      },
    });
  });
  await page.route(`${API}/configurations/${CONFIG_ID}/snapshot/latest`, (route) => {
    void route.fulfill({ json: { data: reviewSnapshotFixture() } });
  });
  await page.route(`${API}/configurations/${CONFIG_ID}/review/gangways`, (route) => {
    void route.fulfill({ json: { data: { snapshotId: SNAPSHOT_ID, version: 1, measured: true, mayDecide: false, withVenue: false, places: [] } } });
  });
  await page.route(`${API}/configurations/${CONFIG_ID}/review/approve`, (route) => {
    if (failReviewApprove) {
      failReviewApprove = false;
      // A refusal: the desk knows that nothing was saved. After a 500 it says that no answer came.
      void route.fulfill({ status: 422, json: { error: "Approval did not save", code: "VALIDATION_ERROR" } });
      return;
    }
    void route.fulfill({ json: { data: { reviewStatus: "approved", snapshot: snapshotEnvelopeFixture() } } });
  });
  await page.route(`${API}/configurations/${CONFIG_ID}/review/viewers/heartbeat`, (route) => {
    void route.fulfill({ json: { data: { ok: true } } });
  });
  await page.route(`${API}/configurations/${CONFIG_ID}/review/viewers`, (route) => {
    void route.fulfill({ json: { data: { configurationId: CONFIG_ID, viewers: [] } } });
  });
  await page.route(`${API}/configurations/${CONFIG_ID}/review/viewers/self`, (route) => {
    void route.fulfill({ status: 204 });
  });
  await page.route(`${API}/venues/${VENUE_ID}/spaces/${SPACE_ID}/loadouts`, (route) => {
    void route.fulfill({ json: { data: [loadoutFixture()] } });
  });
  await page.route(`${API}/venues/${VENUE_ID}/spaces/${SPACE_ID}/loadouts/${LOADOUT_ID}`, (route) => {
    void route.fulfill({ json: { data: loadoutDetailFixture() } });
  });
  await page.route(`${API}/loadouts/${LOADOUT_ID}/photos/${LOADOUT_PHOTO_ID}`, (route) => {
    if (failLoadoutCaption) {
      failLoadoutCaption = false;
      // A refusal: its words stand on the page as they came, in the picture kept of it.
      void route.fulfill({ status: 403, json: { error: "t469 caption save failure", code: "FORBIDDEN" } });
      return;
    }
    void route.fulfill({ json: { data: loadoutPhotoFixture({ caption: "Main doors still clear" }) } });
  });
}

async function mockHallkeeperDeniedRoutes(page: Page, responseGate: Promise<void>): Promise<void> {
  await page.route(`${API}/hallkeeper/${CONFIG_ID}/v2`, async (route) => {
    await responseGate;
    await route.fulfill({ status: 403, json: { error: "t469 hallkeeper denied" } });
  });
  await page.route(`${API}/hallkeeper/${CONFIG_ID}/progress`, (route) => {
    void route.fulfill({ json: { data: { configId: CONFIG_ID, checked: {} } } });
  });
}

function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index] ?? 0;
}

function sustainedAbove(frames: readonly number[], thresholdMs: number): number {
  let current = 0;
  let max = 0;
  for (const frame of frames) {
    if (frame > thresholdMs) {
      current += 1;
      max = Math.max(max, current);
    } else {
      current = 0;
    }
  }
  return max;
}

function summarize(frames: readonly number[]): FrameSummary {
  const total = frames.reduce((sum, frame) => sum + frame, 0);
  return {
    count: frames.length,
    averageMs: frames.length === 0 ? 0 : total / frames.length,
    p95Ms: percentile(frames, 95),
    maxMs: frames.length === 0 ? 0 : Math.max(...frames),
    overTargetCount: frames.filter((frame) => frame > TARGET_FRAME_MS).length,
    sustainedOverTarget: sustainedAbove(frames, TARGET_FRAME_MS),
    overPassBudgetCount: frames.filter((frame) => frame > PASS_P95_MS).length,
    sustainedOverPassBudget: sustainedAbove(frames, PASS_P95_MS),
  };
}

async function sampleFrames(page: Page, durationMs: number): Promise<number[]> {
  return page.evaluate((sampleDuration) => new Promise<number[]>((resolve) => {
    const frames: number[] = [];
    let last = performance.now();
    const end = last + sampleDuration;

    function tick(now: number): void {
      frames.push(now - last);
      last = now;
      if (now >= end) {
        resolve(frames.slice(1));
        return;
      }
      requestAnimationFrame(tick);
    }

    requestAnimationFrame(tick);
  }), durationMs);
}

function cdpMetricMap(payload: CdpMetricsPayload): Record<string, number> {
  const out: Record<string, number> = {};
  for (const metric of payload.metrics) {
    out[metric.name] = metric.value;
  }
  return out;
}

function metricDeltaMs(after: Record<string, number>, before: Record<string, number>, name: string): number {
  return ((after[name] ?? 0) - (before[name] ?? 0)) * 1000;
}

async function takeSmokeScreenshot(page: Page, screenshotPath: string): Promise<number> {
  await mkdir(dirname(screenshotPath), { recursive: true });
  const screenshot = await page.screenshot({ path: screenshotPath, fullPage: false });
  expect(screenshot.byteLength, `${screenshotPath} should not be a blank or tiny screenshot`).toBeGreaterThan(12_000);
  return screenshot.byteLength;
}

async function assertNoRuntimeBreakage(page: Page, problems: PageProblems): Promise<void> {
  await expect(page.locator("vite-error-overlay")).toHaveCount(0);
  await expect(page.getByText(/Internal Server Error|Failed to fetch dynamically imported module/u)).toHaveCount(0);
  expect(problems.pageErrors).toEqual([]);
  expect(problems.consoleErrors).toEqual([]);
}

async function recordFrameAndVisualState(
  page: Page,
  problems: PageProblems,
  name: string,
  viewport: DashboardViewportName,
  interaction: () => Promise<void>,
): Promise<void> {
  const screenshotPath = `${artifactDir()}/${viewport}-${name}.png`;
  await page.waitForTimeout(250);
  await assertNoRuntimeBreakage(page, problems);
  const screenshotBytes = await takeSmokeScreenshot(page, screenshotPath);
  await expect(page).toHaveScreenshot(`${viewport}-${name}.png`, {
    animations: "disabled",
    fullPage: false,
    maxDiffPixelRatio: 0.02,
    threshold: 0.2,
  });

  const session = await page.context().newCDPSession(page);
  await session.send("Performance.enable");
  const before = cdpMetricMap(await session.send("Performance.getMetrics") as CdpMetricsPayload);

  const idleFrames = await sampleFrames(page, SAMPLE_MS);
  await interaction();
  const interactionFrames = await sampleFrames(page, SAMPLE_MS);

  const after = cdpMetricMap(await session.send("Performance.getMetrics") as CdpMetricsPayload);
  await session.detach();

  const idle = summarize(idleFrames);
  const interactionSummary = summarize(interactionFrames);
  const cdp: CdpDelta = {
    scriptDurationMs: metricDeltaMs(after, before, "ScriptDuration"),
    layoutDurationMs: metricDeltaMs(after, before, "LayoutDuration"),
    recalcStyleDurationMs: metricDeltaMs(after, before, "RecalcStyleDuration"),
    taskDurationMs: metricDeltaMs(after, before, "TaskDuration"),
    jsHeapUsedBytes: after.JSHeapUsedSize ?? 0,
  };

  const passed =
    idle.p95Ms <= PASS_P95_MS &&
    interactionSummary.p95Ms <= PASS_P95_MS &&
    idle.sustainedOverPassBudget <= MAX_SUSTAINED_OVER_BUDGET &&
    interactionSummary.sustainedOverPassBudget <= MAX_SUSTAINED_OVER_BUDGET;

  results.push({
    name,
    viewport,
    screenshotPath,
    screenshotBytes,
    idle,
    interaction: interactionSummary,
    cdp,
    passed,
  });

  expect(idle.p95Ms, `${name} idle p95 frame budget`).toBeLessThanOrEqual(PASS_P95_MS);
  expect(interactionSummary.p95Ms, `${name} interaction p95 frame budget`).toBeLessThanOrEqual(PASS_P95_MS);
  expect(idle.sustainedOverPassBudget, `${name} idle sustained pass-budget misses`).toBeLessThanOrEqual(MAX_SUSTAINED_OVER_BUDGET);
  expect(interactionSummary.sustainedOverPassBudget, `${name} interaction sustained pass-budget misses`).toBeLessThanOrEqual(MAX_SUSTAINED_OVER_BUDGET);
}

async function recordAccessibilityState(
  page: Page,
  problems: PageProblems,
  name: string,
  path: string,
  viewport: DashboardViewportName,
  maxFocusSteps = 14,
): Promise<void> {
  const result = await collectAccessibilityAudit(page, {
    name,
    path,
    problems,
    viewport: accessibilityViewport(viewport),
    maxFocusSteps,
  });
  accessibilityResults.push(result);
  expectAccessibilityAuditClean(result);
}

// Cases own their pages and mocks; keep file order without failure cascades.
test.describe.configure({ mode: "default" });

test.afterAll(async () => {
  await mkdir(dirname(`${artifactDir()}/report.json`), { recursive: true });
  await writeFile(`${artifactDir()}/report.json`, `${JSON.stringify({
    generatedAt: new Date().toISOString(),
    targetFrameMs: TARGET_FRAME_MS,
    passP95Ms: PASS_P95_MS,
    maxSustainedOverBudget: MAX_SUSTAINED_OVER_BUDGET,
    sampleMs: SAMPLE_MS,
    results,
    accessibilityResults,
  }, null, 2)}\n`, "utf8");
});

test.describe("T-469 dashboard drawer visual and frame-budget pass", () => {
  test("reviews drawer approval-error state stays visually stable and within frame budget", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    const problems = watchPageProblems(page);
    await seedAuthenticatedUser(page, "staff");
    await mockDashboardRoutes(page, { failReviewApprove: true });
    // The desk says the date, the greeting and each wait: hold the clock so
    // the picture is the same on every run. Timers and frames still run.
    await page.clock.setFixedTime(new Date(NOW));

    await page.goto("/dashboard?view=reviews");
    await page.waitForSelector("#dashboard-main", { timeout: 15_000 });
    await page.locator("button[data-review-id]").filter({ has: page.locator(".enq-row__title", { hasText: /^Reception Room dinner review$/u }) }).click();
    await expect(page.getByRole("heading", { level: 2, name: "Reception Room dinner review" })).toBeVisible();
    await expect(page.getByText("Version 1, frozen Thu 18 Jun, 10:00")).toBeVisible();
    await page.getByRole("button", { name: "Approve…" }).click();
    await page.getByRole("button", { name: "Approve and email" }).click();
    await expect(page.getByTestId("review-action-error")).toContainText("Approval did not save");

    await recordFrameAndVisualState(page, problems, "reviews-action-error", "desktop", async () => {
      await page.mouse.move(1100, 520);
      await page.mouse.wheel(0, 320);
      await page.mouse.wheel(0, -160);
    });
    await recordAccessibilityState(page, problems, "reviews drawer approval-error state", "/dashboard?view=reviews", "desktop", 16);
  });

  test("loadout drawer caption-error state stays visually stable and within frame budget", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    const problems = watchPageProblems(page);
    await seedAuthenticatedUser(page, "staff");
    await mockDashboardRoutes(page, { failLoadoutCaption: true });

    await page.goto("/dashboard?view=loadouts");
    await page.waitForSelector("#dashboard-main", { timeout: 15_000 });
    await page.getByRole("button", { name: "Open reference loadout Ceremony reference setup" }).click();
    await expect(page.getByRole("heading", { name: "Ceremony reference setup" })).toBeVisible();
    await page.getByRole("button", { name: "Room entrance" }).click();
    await page.getByLabel("Caption for setup-entrance.jpg").fill("Main doors still clear");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByTestId("loadout-action-error")).toContainText("t469 caption save failure");

    await recordFrameAndVisualState(page, problems, "loadout-caption-error", "desktop", async () => {
      await page.mouse.move(1060, 650);
      await page.mouse.wheel(0, 360);
      await page.mouse.wheel(0, -220);
    });
    await recordAccessibilityState(page, problems, "loadout drawer caption-error state", "/dashboard?view=loadouts", "desktop", 16);
  });

  test("executive analytics success and error surfaces stay within frame budget", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    const problems = watchPageProblems(page);
    await seedAuthenticatedUser(page, "manager");
    await mockDashboardRoutes(page);

    // No role lands on analytics any more (every role opens on Enquiries),
    // so the case asks for the view it measures.
    await page.goto("/dashboard?view=analytics");
    await page.waitForSelector("#dashboard-main", { timeout: 15_000 });
    await expect(page.getByRole("heading", { name: "Executive analytics" })).toBeVisible();

    await recordFrameAndVisualState(page, problems, "executive-analytics-success", "desktop", async () => {
      await page.mouse.move(760, 430);
      await page.mouse.wheel(0, 340);
      await page.mouse.wheel(0, -180);
    });
    await recordAccessibilityState(page, problems, "executive analytics success", "/dashboard?view=analytics", "desktop", 16);
  });

  test("executive analytics API failure state stays readable and within frame budget", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    const problems = watchPageProblems(page);
    await seedAuthenticatedUser(page, "manager");
    await mockDashboardRoutes(page, { failAnalytics: true });

    await page.goto("/dashboard?view=analytics");
    await page.waitForSelector("#dashboard-main", { timeout: 15_000 });
    await expect(page.getByRole("heading", { name: "Analytics unavailable" })).toBeVisible();

    await recordFrameAndVisualState(page, problems, "executive-analytics-error", "desktop", async () => {
      await page.mouse.move(690, 400);
      await page.keyboard.press("Tab");
    });
    await recordAccessibilityState(page, problems, "executive analytics API failure", "/dashboard?view=analytics", "desktop", 10);
  });

  test("supplier denied dashboard route stays polished and within frame budget", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    const problems = watchPageProblems(page);
    await seedAuthenticatedUser(page, "supplier");

    await page.goto("/dashboard");
    const denied = page.getByRole("main", { name: "Workspace access denied" });
    await expect(denied.getByRole("heading", { level: 1, name: "Access needed", exact: true })).toBeVisible();
    await expect(denied.getByRole("alert")).toContainText("Ask your venue admin to grant access.");
    await expect(page.locator("#dashboard-main")).toHaveCount(0);

    await recordFrameAndVisualState(page, problems, "supplier-denied", "desktop", async () => {
      await page.mouse.move(720, 420);
      await page.keyboard.press("Tab");
    });
    await recordAccessibilityState(page, problems, "supplier dashboard denied state", "/dashboard", "desktop", 10);
  });

  test("admin denied dashboard sub-route stays polished and within frame budget", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    const problems = watchPageProblems(page);
    await seedAuthenticatedUser(page, "hallkeeper");
    await mockDashboardRoutes(page);

    await page.goto("/dashboard?view=admin");
    await page.waitForSelector("#dashboard-main", { timeout: 15_000 });
    await expect(page.getByRole("heading", { level: 1, name: "That dashboard surface is not available for this role" })).toBeVisible();

    await recordFrameAndVisualState(page, problems, "admin-subroute-denied", "desktop", async () => {
      await page.mouse.move(780, 520);
      await page.keyboard.press("Tab");
    });
    await recordAccessibilityState(page, problems, "admin subroute denied state", "/dashboard?view=admin", "desktop", 10);
  });

  test("admin registry error state stays polished and within frame budget", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    const problems = watchPageProblems(page);
    await seedAuthenticatedUser(page, "platform-admin");
    await mockDashboardRoutes(page, { failVenues: true });

    await page.goto("/dashboard?view=admin");
    await page.waitForSelector("#dashboard-main", { timeout: 15_000 });
    await expect(page.getByRole("heading", { name: "Venue registry unavailable" })).toBeVisible();

    await recordFrameAndVisualState(page, problems, "admin-registry-error", "desktop", async () => {
      await page.mouse.move(760, 500);
      await page.keyboard.press("Tab");
    });
    await recordAccessibilityState(page, problems, "admin registry error state", "/dashboard?view=admin", "desktop", 10);
  });

  test("hallkeeper mobile API-denied state remains readable, contained, and within frame budget", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    const problems = watchPageProblems(page);
    await seedAuthenticatedUser(page, "planner");
    let releaseResponse: () => void = () => undefined;
    const responseGate = new Promise<void>((resolve) => { releaseResponse = resolve; });
    await mockHallkeeperDeniedRoutes(page, responseGate);
    const targetBounds: { state: string; name: string; width: number; height: number }[] = [];
    const assertHeaderTargets = async (state: string): Promise<void> => {
      const navigation = page.getByRole("navigation", { name: "Hallkeeper navigation" });
      // The fictional workflow walkthrough is admin-only under /dev (T-616),
      // so the sheet's header offers the hallkeeper's own room plans instead.
      for (const [name, href] of [["Today's rooms", "/hallkeeper/today"], ["Room plans", "/hallkeeper/rooms"]] as const) {
        const link = navigation.getByRole("link", { name, exact: true });
        await expect(link).toBeInViewport();
        await expect(link).toHaveAttribute("href", href);
        const bounds = await link.boundingBox();
        expect(bounds, `${state}: ${name} has rendered bounds`).not.toBeNull();
        if (bounds === null) throw new Error(`${state}: ${name} has no rendered bounds`);
        expect(bounds.width, `${state}: ${name} target width`).toBeGreaterThanOrEqual(44);
        expect(bounds.height, `${state}: ${name} target height`).toBeGreaterThanOrEqual(44);
        targetBounds.push({ state, name, width: bounds.width, height: bounds.height });
      }
    };
    try {
      await page.goto(`/hallkeeper/${CONFIG_ID}`, { waitUntil: "domcontentloaded" });
      await expect(page.getByRole("main", { name: "Hallkeeper sheet loading" })).toBeVisible();
      await assertHeaderTargets("loading");
    } finally {
      releaseResponse();
    }
    await expect(page.getByText("You don't have permission to view this event's sheet.")).toBeVisible();
    await assertHeaderTargets("denied");
    await test.info().attach("hallkeeper-loading-and-denied-targets", {
      body: JSON.stringify(targetBounds, null, 2), contentType: "application/json",
    });

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, "hallkeeper denied mobile state should not horizontally overflow").toBeLessThanOrEqual(1);

    await recordFrameAndVisualState(page, problems, "hallkeeper-mobile-denied", "mobile", async () => {
      await page.mouse.wheel(0, 260);
      await page.keyboard.press("Tab");
    });
    await recordAccessibilityState(page, problems, "hallkeeper mobile API-denied state", `/hallkeeper/${CONFIG_ID}`, "mobile", 10);
  });
});
