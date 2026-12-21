// Where keyboard focus lands when a phase preview is left by the editing-paused panel's own Exit preview, on the
// plain screen (the control), on a screen whose tools are hidden, and with the bottom bar folded away. Measuring only.
import { photograph, GRAND_HALL, PLAN, VENUE } from "./frames-lib.mjs";
import { CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE, CanonicalLayoutSnapshotV0Schema, RoomLayoutTimelineResponseSchema } from "../packages/types/dist/index.js";

const DAY = "2027-02-13";
const NEXT_DAY = "2027-02-14";
const dayRange = (date) => ({ from: `${date}T04:00:00.000Z`, to: `${new Date(Date.parse(`${date}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10)}T04:00:00.000Z` });
const EVENT = "00000000-0000-4000-8000-00000000e101";
const STAFF = "00000000-0000-4000-8000-00000000b001";
const DRINKS = "00000000-0000-4000-8000-00000000f101";
const BREAKFAST = "00000000-0000-4000-8000-00000000f102";
const ROUND = "aec69e97-d577-5931-ba13-8258dbdd9050";

const half = { x: Number(GRAND_HALL.widthM) / 2, y: Number(GRAND_HALL.lengthM) / 2 };
function frozen(tables) {
  const objects = [];
  for (let index = 0; index < tables; index++) {
    objects.push({
      objectId: `00000000-0000-4000-8000-${String(objects.length + 1).padStart(12, "0")}`,
      assetDefinition: { assetDefinitionId: ROUND, category: "table", widthM: 1.83, depthM: 1.83, heightM: 0.76, seatCount: 10, collisionType: "cylinder" },
      position: { x: -7.2 + (index % 4) * 4.8, y: 0, z: -3.2 + Math.floor(index / 4) * 3.2 }, rotation: { x: 0, y: 0, z: 0 }, scale: 1, sortOrder: objects.length, groupId: null, metadata: null,
    });
  }
  const base = CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE;
  return CanonicalLayoutSnapshotV0Schema.parse({
    ...base, configurationId: PLAN, venueId: VENUE.id, spaceId: GRAND_HALL.id, layoutName: "Wedding dinner", createdBy: STAFF,
    venueRuntime: {
      ...base.venueRuntime, venueId: VENUE.id, venueSlug: VENUE.slug, spaceId: GRAND_HALL.id, spaceSlug: GRAND_HALL.slug, spaceName: GRAND_HALL.name,
      floorPlanOutline: [{ x: -half.x, y: -half.y }, { x: half.x, y: -half.y }, { x: half.x, y: half.y }, { x: -half.x, y: half.y }],
      spaceDimensions: { width: Number(GRAND_HALL.widthM), length: Number(GRAND_HALL.lengthM), height: Number(GRAND_HALL.heightM) },
    },
    objects,
  });
}
const keyframe = (snapshotId, payload) => ({
  state: "available", snapshotId, snapshotStatus: "frozen", canonicalSnapshotId: "00000000-0000-4000-8000-00000000ca01",
  proofDigest: "ab".repeat(32), frozenBy: STAFF, supersedesSnapshotId: null, createdAt: "2027-02-01T10:00:00.000Z",
  frozenAt: "2027-02-01T10:00:00.000Z", objectCount: payload.objects.length, guestCount: 120, payload,
});
const phase = (id, name, sortOrder, startsAt, endsAt, frame) => ({
  id, kind: "phase", eventId: EVENT, eventName: "Mackenzie-Ross wedding", eventType: "wedding", eventStatus: "in_planning",
  eventGuestCount: 120, phaseId: id, phaseName: name, templateKey: null, sortOrder, startsAt, endsAt, guestCount: 120,
  opsTasksCount: 0, reviewGatesCount: 0, densityStatus: "not_checked", densityLabel: "Density not yet checked",
  staffConflictsStatus: "not_checked", staffConflictsLabel: "Staffing not yet checked", keyframe: frame,
  figures: {
    guests: { value: 120, source: "frozen_snapshot" },
    seatedCapacity: { state: "available", value: frame.payload.objects.length * 10, basis: "table_seat_counts", source: "frozen_snapshot" },
    staffing: { state: "not_checked", value: null, source: "phase_staff_conflicts", staffConflictsStatus: "not_checked", staffConflictsLabel: "Staffing not yet checked" },
    revenue: { state: "unavailable", reason: "no_matching_planning_scenario" },
  },
});
const { from, to } = dayRange(DAY);
const WEDDING_DAY = RoomLayoutTimelineResponseSchema.parse({
  venueId: VENUE.id, spaceId: GRAND_HALL.id, timeZone: "Europe/London", from, to, range: { scope: "day", anchorDate: DAY, from, to },
  frames: [
    phase(DRINKS, "Drinks reception", 0, `${DAY}T14:00:00.000Z`, `${DAY}T16:00:00.000Z`, keyframe("00000000-0000-4000-8000-00000000d101", frozen(4))),
    phase(BREAKFAST, "Wedding breakfast", 1, `${DAY}T17:00:00.000Z`, `${DAY}T21:30:00.000Z`, keyframe("00000000-0000-4000-8000-00000000d102", frozen(8))),
  ],
});
void NEXT_DAY;
const answers = { "GET /calendar/layout-timeline": { json: { data: WEDDING_DAY } } };
const link = `/plan/${PLAN}?timelineScope=day&timelineDate=${DAY}&timelinePhaseId=${BREAKFAST}`;

/** Focus, and whether what holds it can be seen; the timeline bar's own visibility; the chrome and fold state. */
async function read(page) {
  return page.evaluate(() => {
    const focused = document.activeElement;
    const dock = document.querySelector("[data-testid=cockpit-bottom]");
    return {
      focus: focused === null || focused === document.body ? "nothing" : (focused.getAttribute("aria-label") ?? focused.textContent?.trim().slice(0, 40) ?? focused.tagName),
      focusTag: focused?.tagName ?? null,
      focusVisibility: focused === null || focused === document.body ? null : getComputedStyle(focused).visibility,
      dockVisibility: dock === null ? null : getComputedStyle(dock).visibility,
      panel: document.querySelector("[data-testid=cockpit-preview-lock]") !== null,
      caption: document.querySelector("[data-testid=layout-timeline-preview-caption]")?.textContent ?? null,
      cleared: document.documentElement.getAttribute("data-planner-chrome"),
      foldBottom: document.documentElement.getAttribute("data-planner-fold-bottom"),
    };
  });
}

async function rested(page) {
  await page.getByTestId("layout-timeline-preview-caption").waitFor({ state: "visible", timeout: 20000 });
  await page.waitForTimeout(1200);
}

/** The panel's Exit preview, taken by the keyboard: focused, then Enter. */
async function exitByPanel(page) {
  const button = page.locator("button.cockpit-preview-lock__exit");
  await button.focus();
  const before = await read(page);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(60);
  const soon = await read(page);
  await page.waitForTimeout(1500);
  const later = await read(page);
  return { before, soon, later };
}

await photograph(async (session) => {
  // Control: the plain screen.
  await session.open({ name: "plain-panel-exit", as: "staff", viewport: [1366, 641], answers, path: link }, async (shot) => {
    await rested(shot.page);
    const facts = await exitByPanel(shot.page);
    await shot.take("plain-panel-exit", { facts });
  });

  // The tools hidden by the \ key during the preview; the panel stays, so its button can be reached.
  await session.open({ name: "cleared-panel-exit", as: "staff", viewport: [1366, 641], answers, path: link }, async (shot) => {
    const { page } = shot;
    await rested(page);
    await page.keyboard.press("Backslash");
    await page.waitForTimeout(1500);
    const hidden = await read(page);
    const facts = await exitByPanel(page);
    await shot.take("cleared-panel-exit", { facts: { hidden, ...facts } });
  });

  // The bottom bar folded away on this device before the link was opened.
  await session.open({ name: "folded-bottom-panel-exit", as: "staff", viewport: [1366, 641], answers, path: link }, async (shot) => {
    const { page } = shot;
    await page.evaluate(() => {
      localStorage.setItem("venviewer.planner-chrome-folds", JSON.stringify({ v: 1, folded: { left: false, right: false, top: false, bottom: true }, hints: 3 }));
    });
    await page.reload();
    await page.getByTestId("cockpit-shell").waitFor({ state: "visible", timeout: 120000 });
    await page.waitForFunction(() => document.querySelector("[data-testid=planner-threshold]") === null
      && !(document.querySelector("[data-testid=planner-behind-threshold]")?.hasAttribute("inert") ?? false), null, { timeout: 120000, polling: 250 });
    await rested(page);
    const facts = await exitByPanel(page);
    await shot.take("folded-bottom-panel-exit", { facts });
  });
});
