// Where a phase preview leaves keyboard focus and what the timeline's bar says, as venue staff meet it: the
// editing-paused panel's Exit preview on the plain screen, with the tools hidden, with the bottom bar folded, and with
// no timeline left to show (the left dock folded too); the bar's own Exit preview with the bottom bar folded; a link to
// a room flip on a day of one phase; and Next to a day the timeline cannot open, then Previous back. At 1366 by 641,
// and the bar's way out, the flip and the day back at 390 by 844. Taken on the code before this round too.
import { photograph, GRAND_HALL, PLAN, VENUE } from "./frames-lib.mjs";
import { CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE, CanonicalLayoutSnapshotV0Schema, RoomLayoutTimelineResponseSchema } from "../packages/types/dist/index.js";
const { DEVICES } = await import("./planner-lib.mjs");

DEVICES["phone-390"] = { ...DEVICES.phone, viewport: { width: 390, height: 844 } };
const DESK = { viewport: [1366, 641] };
const PHONE = { device: "phone-390" };
const TABLET = { device: "tablet" };

// A Saturday in February: London is on GMT, so the house's day runs 04:00Z to 04:00Z.
const DAY = "2027-02-13";
const NEXT_DAY = "2027-02-14";
const dayRange = (date) => ({ from: `${date}T04:00:00.000Z`, to: `${new Date(Date.parse(`${date}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10)}T04:00:00.000Z` });
const EVENT = "00000000-0000-4000-8000-00000000e101";
const STAFF = "00000000-0000-4000-8000-00000000b001";
const DRINKS = "00000000-0000-4000-8000-00000000f101";
const BREAKFAST = "00000000-0000-4000-8000-00000000f102";
const FLIP = "00000000-0000-4000-8000-00000000f104";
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
const phase = (id, name, sortOrder, startsAt, endsAt, frame, kind = "phase") => ({
  id, kind, eventId: EVENT, eventName: "Mackenzie-Ross wedding", eventType: "wedding", eventStatus: "in_planning",
  eventGuestCount: 120, phaseId: id, phaseName: name, templateKey: kind === "room_flip" ? "room-flip" : null, sortOrder, startsAt, endsAt, guestCount: 120,
  opsTasksCount: 0, reviewGatesCount: 0, densityStatus: "not_checked", densityLabel: "Density not yet checked",
  staffConflictsStatus: "not_checked", staffConflictsLabel: "Staffing not yet checked", keyframe: frame,
  figures: {
    guests: frame.state === "available" ? { value: 120, source: "frozen_snapshot" } : { value: 120, source: "phase" },
    seatedCapacity: frame.state === "available"
      ? { state: "available", value: frame.payload.objects.length * 10, basis: "table_seat_counts", source: "frozen_snapshot" }
      : { state: "unavailable", reason: "no_valid_frozen_keyframe" },
    staffing: { state: "not_checked", value: null, source: "phase_staff_conflicts", staffConflictsStatus: "not_checked", staffConflictsLabel: "Staffing not yet checked" },
    revenue: { state: "unavailable", reason: frame.state === "available" ? "no_matching_planning_scenario" : "no_valid_frozen_keyframe" },
  },
});
const timeline = (date, frames) => {
  const { from, to } = dayRange(date);
  return RoomLayoutTimelineResponseSchema.parse({
    venueId: VENUE.id, spaceId: GRAND_HALL.id, timeZone: "Europe/London", from, to, range: { scope: "day", anchorDate: date, from, to }, frames,
  });
};
const drinks = phase(DRINKS, "Drinks reception", 0, `${DAY}T14:00:00.000Z`, `${DAY}T16:00:00.000Z`, keyframe("00000000-0000-4000-8000-00000000d101", frozen(4)));
const breakfast = phase(BREAKFAST, "Wedding breakfast", 1, `${DAY}T17:00:00.000Z`, `${DAY}T21:30:00.000Z`, keyframe("00000000-0000-4000-8000-00000000d102", frozen(8)));
// The route's own words for a flip, which the planner must not show.
const flip = phase(FLIP, "Room flip", 1, `${DAY}T16:00:00.000Z`, `${DAY}T17:00:00.000Z`, { state: "missing", reason: "room_flip_gap", message: "Room flip is a transition gap, not a saved layout." }, "room_flip");
const dayOf = (frames) => ({ "GET /calendar/layout-timeline": { json: { data: timeline(DAY, frames) } } });
const WEDDING_DAY = dayOf([drinks, breakfast]);
const ONE_PHASE_DAY = dayOf([drinks]);
const FLIP_DAY = dayOf([drinks, flip]);
const link = (phaseId) => `/plan/${PLAN}?timelineScope=day&timelineDate=${DAY}&timelinePhaseId=${phaseId}`;
const AFTER = process.argv[process.argv.indexOf("--label") + 1] === "after";

/** Focus, and whether what holds it can be seen; the bar, the stage's caption and the panel; the chrome's state. */
async function read(page) {
  return page.evaluate(() => {
    const text = (selector) => document.querySelector(selector)?.innerText.replace(/\s+/gu, " ").trim() ?? null;
    const focused = document.activeElement;
    const none = focused === null || focused === document.body;
    const dock = document.querySelector("[data-testid=cockpit-bottom]");
    return {
      focus: none ? "nothing" : (focused.getAttribute("aria-label") ?? focused.textContent?.trim().slice(0, 40) ?? focused.tagName),
      focusTag: none ? null : focused.tagName,
      focusId: none ? null : focused.id || null,
      focusIsCrest: !none && focused.hasAttribute("data-planner-crest"),
      focusVisibility: none ? null : getComputedStyle(focused).visibility,
      focusOpacity: none ? null : getComputedStyle(focused).opacity,
      crestNameShown: document.querySelector(".reference-crest__label[data-shown=true]") !== null,
      dockVisibility: dock === null ? null : getComputedStyle(dock).visibility,
      bar: text(".layout-compact-state"),
      caption: text("[data-testid=layout-timeline-preview-caption]"),
      working: document.querySelector("[data-testid=layout-timeline-preview-caption] [data-activity-indicator]") !== null,
      panel: document.querySelector("[data-testid=cockpit-preview-lock]") !== null,
      cleared: document.documentElement.getAttribute("data-planner-chrome"),
      foldBottom: document.documentElement.getAttribute("data-planner-fold-bottom"),
      foldLeft: document.documentElement.getAttribute("data-planner-fold-left"),
    };
  });
}

/** Once the stage's caption has words: from this change's last round it is in place, empty, with no preview. */
async function rested(page) {
  await page.waitForFunction(() => (document.querySelector("[data-testid=layout-timeline-preview-caption]")?.textContent ?? "").trim() !== "", null, { timeout: AFTER ? 20000 : 8000, polling: 100 }).catch((error) => { if (AFTER) throw error; });
  await page.waitForTimeout(1200);
}

/** On this branch, a claim the frame must hold; the code before is photographed as it is. */
function expectAfter(facts, claim, holds) {
  if (AFTER && !holds) throw new Error(`${claim}: ${JSON.stringify(facts)}`);
}

/** A way out taken by the keyboard: focused, then Enter; read at once and once the folds have settled. */
async function leaveBy(page, selector) {
  const button = page.locator(selector);
  if (!AFTER && (await button.count()) === 0) { const as = await read(page); return { absent: selector, before: as, soon: as, later: as }; }
  await button.focus();
  const before = await read(page);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(60);
  const soon = await read(page);
  await page.waitForTimeout(1500);
  const later = await read(page);
  return { before, soon, later };
}

/** The planner opened again, at `path` or where it is, once the arrival curtain has gone. */
async function reopen(page, path) {
  if (path === undefined) await page.reload();
  else await page.goto(new URL(path, page.url()).href);
  await page.getByTestId("cockpit-shell").waitFor({ state: "visible", timeout: 120000 });
  await page.waitForFunction(() => document.querySelector("[data-testid=planner-threshold]") === null
    && !(document.querySelector("[data-testid=planner-behind-threshold]")?.hasAttribute("inert") ?? false), null, { timeout: 120000, polling: 250 });
}

/** The units folded on this device, as a person folds them, then the planner opened again. */
async function foldAndReopen(page, folded) {
  await page.evaluate((units) => {
    localStorage.setItem("venviewer.planner-chrome-folds", JSON.stringify({ v: 1, folded: { left: false, right: false, top: false, bottom: false, ...units }, hints: 3 }));
  }, folded);
  await reopen(page);
}

/** The next day answered here: no phases, or a read that fails. */
async function answerNextDay(page, how) {
  await page.route(/\/calendar\/layout-timeline\?/u, async (route) => {
    const request = route.request();
    if (request.method() !== "GET" || new URL(request.url()).searchParams.get("anchorDate") !== NEXT_DAY) return route.fallback();
    const headers = { "access-control-allow-origin": "*" };
    return how === "fails"
      ? route.fulfill({ status: 503, headers, json: { error: "The schedule is not available.", code: "SERVICE_UNAVAILABLE" } })
      : route.fulfill({ status: 200, headers, json: { data: timeline(NEXT_DAY, []) } });
  });
}

/** Next day, then Previous day once the next day's read has ended; read once the day is back. */
async function nextThenBack(page) {
  await page.getByRole("button", { name: "Next day" }).click();
  await page.waitForTimeout(2500);
  const away = await read(page);
  await page.getByRole("button", { name: "Previous day" }).click();
  await page.waitForTimeout(3000);
  return { away, back: await read(page) };
}

const focusSeen = (facts) => facts.focusVisibility === "visible" && facts.focusOpacity !== "0";

await photograph(async (session) => {
  // Control: the plain screen.
  await session.open({ name: "panel-exit-plain", as: "staff", ...DESK, answers: WEDDING_DAY, path: link(BREAKFAST) }, async (shot) => {
    await rested(shot.page);
    const facts = await leaveBy(shot.page, "button.cockpit-preview-lock__exit");
    expectAfter(facts, "focus lands on the timeline's bar", facts.later.focus === "Room layout timeline" && focusSeen(facts.later));
    await shot.take("panel-exit-plain", { facts });
  });

  // The tools hidden with the \ key during the preview: the panel stays, so its button can be reached.
  await session.open({ name: "panel-exit-cleared", as: "staff", ...DESK, answers: WEDDING_DAY, path: link(BREAKFAST) }, async (shot) => {
    const { page } = shot;
    await rested(page);
    await page.keyboard.press("Backslash");
    await page.waitForTimeout(1500);
    const facts = await leaveBy(page, "button.cockpit-preview-lock__exit");
    const on = (one) => one.focusIsCrest && focusSeen(one) && !one.crestNameShown;
    expectAfter(facts, "focus lands on the crest, quietly, at once and after", on(facts.soon) && on(facts.later));
    await shot.take("panel-exit-cleared", { facts });
  });

  // The bottom bar folded away on this device: by the panel's way out, then by the bar's own.
  await session.open({ name: "exit-folded-bottom", as: "staff", ...DESK, answers: WEDDING_DAY, path: link(BREAKFAST) }, async (shot) => {
    const { page } = shot;
    await foldAndReopen(page, { bottom: true });
    await rested(page);
    const panel = await leaveBy(page, "button.cockpit-preview-lock__exit");
    const on = (one) => one.focusId === "chrome-spine-bottom" && focusSeen(one);
    expectAfter(panel, "the panel's way out leaves focus on the bottom bar's spine", on(panel.soon) && on(panel.later));
    await shot.take("panel-exit-folded-bottom", { facts: panel });

    await reopen(page, link(DRINKS));
    await rested(page);
    const bar = await leaveBy(page, "button.layout-exit-preview");
    expectAfter(bar, "the bar's way out leaves focus on the bottom bar's spine", on(bar.later));
    await shot.take("bar-exit-folded-bottom", { facts: bar });
  });

  // A day of one phase opened by a link to it: leaving, no timeline is left to show.
  await session.open({ name: "panel-exit-no-timeline", as: "staff", ...DESK, answers: ONE_PHASE_DAY, path: link(DRINKS) }, async (shot) => {
    await rested(shot.page);
    const facts = await leaveBy(shot.page, "button.cockpit-preview-lock__exit");
    expectAfter(facts, "focus lands on the crest, quietly", facts.later.focusIsCrest && focusSeen(facts.later) && !facts.later.crestNameShown);
    await shot.take("panel-exit-no-timeline", { facts });
  });

  // The same with the left dock folded, the crest with it.
  await session.open({ name: "panel-exit-no-timeline-left-folded", as: "staff", ...DESK, answers: ONE_PHASE_DAY, path: link(DRINKS) }, async (shot) => {
    const { page } = shot;
    await foldAndReopen(page, { left: true });
    await rested(page);
    const facts = await leaveBy(page, "button.cockpit-preview-lock__exit");
    expectAfter(facts, "focus lands on the left spine", facts.later.focusId === "chrome-spine-left" && focusSeen(facts.later));
    await shot.take("panel-exit-no-timeline-left-folded", { facts });
  });

  for (const [size, window] of [["1366x641", DESK], ["820x1180", TABLET], ["390x844", PHONE]]) {
    // A link to the room flip on a day whose only phase is Drinks reception.
    await session.open({ name: `flip-one-phase-${size}`, as: "staff", ...window, answers: FLIP_DAY, path: link(FLIP) }, async (shot) => {
      await rested(shot.page);
      const facts = await read(shot.page);
      expectAfter(facts, "the bar names no phase over the flip", (facts.bar ?? "").startsWith("One phase in this range") && !(facts.bar ?? "").includes("Drinks reception"));
      expectAfter(facts, "the stage says the flip in the planner's words", facts.caption === "This is the room's turnaround between phases. Nothing is shown in its place.");
      await shot.take(`flip-one-phase-${size}`, { facts });
    });

    // Next to a day of no phases, then Previous back.
    await session.open({ name: `back-from-an-empty-day-${size}`, as: "staff", ...window, answers: WEDDING_DAY, path: link(BREAKFAST) }, async (shot) => {
      const { page } = shot;
      await rested(page);
      await answerNextDay(page, "empty");
      const facts = await nextThenBack(page);
      expectAfter(facts, "the day opens again on its first phase", facts.back.caption === "Showing the frozen layout for Drinks reception. Nothing here changes your layout." && !facts.back.working);
      await shot.take(`back-from-an-empty-day-${size}`, { facts });
    });
  }

  // Next to a day whose read fails, then Previous back.
  await session.open({ name: "back-from-a-failed-read", as: "staff", ...DESK, answers: WEDDING_DAY, path: link(BREAKFAST) }, async (shot) => {
    const { page } = shot;
    await rested(page);
    await answerNextDay(page, "fails");
    const facts = await nextThenBack(page);
    expectAfter(facts, "the day opens again on its first phase", facts.back.caption === "Showing the frozen layout for Drinks reception. Nothing here changes your layout." && !facts.back.working);
    await shot.take("back-from-a-failed-read", { facts });
  });

  // The phone's way out is the bar's own Exit preview: focus stays on the bar.
  await session.open({ name: "bar-exit-390x844", as: "staff", ...PHONE, answers: WEDDING_DAY, path: link(BREAKFAST) }, async (shot) => {
    await rested(shot.page);
    const facts = await leaveBy(shot.page, "button.layout-exit-preview");
    expectAfter(facts, "focus lands on the timeline's bar", facts.later.focus === "Room layout timeline" && focusSeen(facts.later));
    await shot.take("bar-exit-390x844", { facts });
  });
});
