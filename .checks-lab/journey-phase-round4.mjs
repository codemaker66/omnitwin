// Where the keyboard goes and what is said, as venue staff meet it, for this round: the bar's Exit preview on a phone and
// a tablet when it takes the timeline away (a link to a day's only phase); a preview started from the timeline's bar,
// said by a stage voice that was there before its words; the bar after Exit preview on a read that failed; and the
// freeze, pressed from the keyboard, while it works, while the timeline is read back and once it has landed, and a
// freeze refused. At 1366 by 641 and 390 by 844 (and the tablet for the phone's way back). Taken on the code before
// this round too.
import { photograph, GRAND_HALL, PLAN, VENUE } from "./frames-lib.mjs";
import { letTheOldRibbonRead } from "./old-ribbon.mjs";
import {
  CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE,
  CanonicalLayoutSnapshotV0Schema,
  EventPhaseGraphSchema,
  FreezePhaseLayoutSnapshotResponseSchema,
  RoomLayoutTimelineResponseSchema,
} from "../packages/types/dist/index.js";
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
const NEXT_DRINKS = "00000000-0000-4000-8000-00000000f201";
const NEXT_LUNCH = "00000000-0000-4000-8000-00000000f202";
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
const timeline = (date, frames) => {
  const { from, to } = dayRange(date);
  return RoomLayoutTimelineResponseSchema.parse({
    venueId: VENUE.id, spaceId: GRAND_HALL.id, timeZone: "Europe/London", from, to, range: { scope: "day", anchorDate: date, from, to }, frames,
  });
};
const drinks = phase(DRINKS, "Drinks reception", 0, `${DAY}T14:00:00.000Z`, `${DAY}T16:00:00.000Z`, keyframe("00000000-0000-4000-8000-00000000d101", frozen(4)));
const breakfast = phase(BREAKFAST, "Wedding breakfast", 1, `${DAY}T17:00:00.000Z`, `${DAY}T21:30:00.000Z`, keyframe("00000000-0000-4000-8000-00000000d102", frozen(8)));
const nextDrinks = phase(NEXT_DRINKS, "Morning coffee", 0, `${NEXT_DAY}T10:00:00.000Z`, `${NEXT_DAY}T11:00:00.000Z`, keyframe("00000000-0000-4000-8000-00000000d201", frozen(2)));
const nextLunch = phase(NEXT_LUNCH, "Farewell lunch", 1, `${NEXT_DAY}T12:00:00.000Z`, `${NEXT_DAY}T14:00:00.000Z`, keyframe("00000000-0000-4000-8000-00000000d202", frozen(6)));
const dayOf = (frames) => ({ "GET /calendar/layout-timeline": { json: { data: timeline(DAY, frames) } } });
const WEDDING_DAY = dayOf([drinks, breakfast]);
const ONE_PHASE_DAY = dayOf([drinks]);
// The error normaliser's answer for a server fault (packages/api/src/middleware/error-normalizer.ts).
const READ_FAILS = { "GET /calendar/layout-timeline": { status: 500, json: { error: "Internal server error.", code: "INTERNAL_ERROR" } } };
const link = (phaseId) => `/plan/${PLAN}?timelineScope=day&timelineDate=${DAY}&timelinePhaseId=${phaseId}`;
const plainDay = `/plan/${PLAN}?timelineScope=day&timelineDate=${DAY}`;
const linkedPlan = `/plan/${PLAN}?eventId=${EVENT}&timelineScope=day&timelineDate=${DAY}`;

// The linked event, as the phase graph route sends it: the wedding, its one phase in the Grand Hall.
const at = "2027-02-01T10:00:00.000Z";
const GRAPH = EventPhaseGraphSchema.parse({
  event: {
    id: EVENT, venueId: VENUE.id, createdBy: null, name: "Mackenzie-Ross wedding", eventType: "wedding", status: "in_planning",
    startsAt: `${DAY}T14:00:00.000Z`, endsAt: null, guestCount: 120, clientName: null, notes: null, createdAt: at, updatedAt: at,
  },
  phases: [{
    id: DRINKS, eventId: EVENT, spaceId: GRAND_HALL.id, templateKey: null, name: "Drinks reception", sortOrder: 0,
    startsAt: `${DAY}T14:00:00.000Z`, durationMinutes: 120, guestCount: 120, opsTasksCount: 0, reviewGatesCount: 0,
    densityStatus: "not_checked", densityLabel: "Density not yet checked", staffConflictsStatus: "not_checked",
    staffConflictsLabel: "Staffing not yet checked", notes: null, createdAt: at, updatedAt: at,
  }],
  scenarios: [], layoutVariants: [], configurationLinks: [], phaseLayoutSnapshots: [],
});
const FROZEN = FreezePhaseLayoutSnapshotResponseSchema.parse({
  outcome: "created", eventId: EVENT, phaseId: DRINKS, configurationId: PLAN, snapshotId: "00000000-0000-4000-8000-00000000d111",
  canonicalSnapshotId: "00000000-0000-4000-8000-00000000ca01", snapshotHash: "cd".repeat(32), proofDigest: "ab".repeat(32), frozenBy: STAFF,
  status: "frozen", coordinateSpace: "real_m_v1", objectCount: 4, guestCount: 120, createdAt: "2027-02-12T09:00:00.000Z",
  frozenAt: "2027-02-12T09:00:00.000Z", supersedesSnapshotId: "00000000-0000-4000-8000-00000000d101",
});
const GRAPH_ROUTE = { "GET /events/*/phase-graph": { json: { data: GRAPH } } };
const FREEZE_ROUTE = "POST /events/*/phases/*/layout-snapshots";
// The route's own refusal (services/phase-layout-snapshot.ts), which the planner must not show.
const REFUSAL = { error: "This saved plan has no planning-evidence run attached to its canonical snapshot.", code: "CONFIGURATION_PROOF_MISSING" };
const AFTER = process.argv[process.argv.indexOf("--label") + 1] === "after";
const sleep = (ms) => new Promise((wake) => { setTimeout(wake, ms); });

/** Focus and whether it can be seen; the bar and its voice; the stage's caption; the freeze and its word. */
async function read(page) {
  return page.evaluate(() => {
    const text = (element) => element?.innerText.replace(/\s+/gu, " ").trim() ?? null;
    const focused = document.activeElement;
    const none = focused === null || focused === document.body;
    const dock = document.querySelector("[data-testid=cockpit-bottom]");
    const bar = document.querySelector(".layout-compact-state");
    const caption = document.querySelector("[data-testid=layout-timeline-preview-caption]");
    const freeze = document.querySelector(".phase-layout-freeze-action__button");
    const box = caption?.getBoundingClientRect();
    return {
      focus: none ? "nothing" : (focused.getAttribute("aria-label") ?? focused.textContent?.trim().slice(0, 40) ?? focused.tagName),
      focusTag: none ? null : focused.tagName,
      focusInTopBar: !none && focused.closest("[data-testid=mobile-planner-topbar]") !== null,
      focusIsFreeze: !none && focused === freeze,
      focusVisibility: none ? null : getComputedStyle(focused).visibility,
      focusOpacity: none ? null : getComputedStyle(focused).opacity,
      dock: dock !== null,
      bar: text(bar),
      barRole: bar?.getAttribute("role") ?? null,
      dockAlerts: dock === null ? [] : [...dock.querySelectorAll("[role=alert]")].map((one) => text(one)),
      caption: text(caption),
      captionRole: caption?.getAttribute("role") ?? null,
      captionBox: box === undefined ? null : `${String(Math.round(box.width))}x${String(Math.round(box.height))}`,
      captionClip: caption === null ? null : getComputedStyle(caption).clipPath,
      freeze: freeze === null ? null : {
        words: text(freeze), disabled: freeze.hasAttribute("disabled"),
        ariaDisabled: freeze.getAttribute("aria-disabled"), ariaBusy: freeze.getAttribute("aria-busy"),
      },
      freezeWord: text(document.querySelector(".phase-layout-freeze-action__status")),
    };
  });
}

/** Once the stage's caption has words (it is in place, empty, before a preview on this round's code). */
async function rested(page) {
  await page.waitForFunction(() => (document.querySelector("[data-testid=layout-timeline-preview-caption]")?.textContent ?? "").trim() !== "", null, { timeout: AFTER ? 30000 : 8000, polling: 100 }).catch((error) => { if (AFTER) throw error; });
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

const focusSeen = (facts) => facts.focusVisibility === "visible" && facts.focusOpacity !== "0";

await photograph(async (session) => {
  if (!AFTER) letTheOldRibbonRead(session);
  // K1. A phone and a tablet have no crest and no panel: leaving a link to a day's only phase by the bar's own Exit
  // preview takes the timeline away, and the keyboard goes to the top bar.
  for (const [size, window] of [["390x844", PHONE], ["820x1180", TABLET]]) {
    await session.open({ name: `bar-exit-no-timeline-${size}`, as: "staff", ...window, answers: ONE_PHASE_DAY, path: link(DRINKS) }, async (shot) => {
      await rested(shot.page);
      const facts = await leaveBy(shot.page, "button.layout-exit-preview");
      const on = (one) => one.focusInTopBar && focusSeen(one);
      expectAfter(facts, "focus lands on the top bar, at once and after", !facts.later.dock && on(facts.soon) && on(facts.later));
      await shot.take(`bar-exit-no-timeline-${size}`, { facts });
    });
  }

  // S1. A preview started from the bar (Next day, with no preview open): the stage's voice is there, empty and out of
  // sight, before its first words, and the words arrive in that same region.
  for (const [size, window] of [["1366x641", DESK], ["820x1180", TABLET], ["390x844", PHONE]]) {
    await session.open({ name: `preview-from-the-bar-${size}`, as: "staff", ...window, answers: WEDDING_DAY, path: plainDay }, async (shot) => {
      const { page } = shot;
      await page.waitForTimeout(1500);
      const before = await read(page);
      await page.evaluate(() => { const caption = document.querySelector("[data-testid=layout-timeline-preview-caption]"); if (caption !== null) caption.dataset.round4 = "there before"; });
      expectAfter(before, "the stage's voice is in place, empty and out of sight, before any preview", before.captionRole === "status" && before.caption === "" && before.captionBox === "1x1");
      await shot.take(`plain-before-a-preview-${size}`, { facts: before });
      await page.route(/\/calendar\/layout-timeline\?/u, async (route) => {
        const request = route.request();
        if (request.method() !== "GET" || new URL(request.url()).searchParams.get("anchorDate") !== NEXT_DAY) return route.fallback();
        return route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*" }, json: { data: timeline(NEXT_DAY, [nextDrinks, nextLunch]) } });
      });
      await page.getByRole("button", { name: "Next day" }).click();
      await rested(page);
      const after = await read(page);
      const same = await page.evaluate(() => document.querySelector("[data-testid=layout-timeline-preview-caption]")?.dataset.round4 ?? null);
      const facts = { before, after, sameRegion: same === "there before" };
      expectAfter(facts, "the preview's first words arrive in the region that was there", facts.sameRegion && after.caption === "Showing the frozen layout for Morning coffee. Nothing here changes your layout." && after.barRole === null);
      await shot.take(`preview-from-the-bar-${size}`, { facts });
    });
  }

  // S2. A read that fails during a preview: the stage says it; Exit preview gives the bar its voice back, a status
  // that says nothing new, and the keyboard goes to the timeline.
  for (const [size, window] of [["1366x641", DESK], ["820x1180", TABLET], ["390x844", PHONE]]) {
    await session.open({ name: `exit-after-a-failed-read-${size}`, as: "staff", ...window, answers: READ_FAILS, path: link(BREAKFAST) }, async (shot) => {
      await rested(shot.page);
      const facts = await leaveBy(shot.page, "button.layout-exit-preview");
      expectAfter(facts, "the stage said it during the preview", facts.before.caption === "The requested room timeline could not be loaded. Nothing is shown in its place." && facts.before.barRole === null);
      expectAfter(facts, "after Exit preview the bar is a status, no alert, focus on the timeline", facts.later.barRole === "status" && facts.later.dockAlerts.length === 0 && facts.later.focus === "Room layout timeline" && focusSeen(facts.later));
      await shot.take(`exit-after-a-failed-read-${size}`, { facts });
    });
  }

  // S3. The freeze, pressed from the keyboard, on a linked day whose one phase staff may freeze again: while it saves
  // and freezes, while the timeline is read back, and once that read has landed.
  for (const [size, window] of [["1366x641", DESK], ["820x1180", TABLET], ["390x844", PHONE]]) {
    const answers = { ...ONE_PHASE_DAY, ...GRAPH_ROUTE, [FREEZE_ROUTE]: { status: 201, json: { data: FROZEN }, delayMs: 1500 } };
    await session.open({ name: `freeze-by-keyboard-${size}`, as: "staff", ...window, answers, path: linkedPlan }, async (shot) => {
      const { page } = shot;
      const button = page.locator(".phase-layout-freeze-action__button");
      await button.waitFor({ state: "visible", timeout: 60000 });
      await page.waitForTimeout(800);
      // The read back is held until its picture is taken, so the keyboard can be followed through it on any machine.
      let letGo = () => undefined; let asked = () => undefined;
      const held = new Promise((wake) => { letGo = wake; });
      const askedFor = new Promise((wake) => { asked = wake; });
      await page.route(/\/calendar\/layout-timeline\?/u, async (route) => { asked(); await held; return route.fallback(); });
      await button.focus();
      const ready = await read(page);
      await page.keyboard.press("Enter");
      await page.waitForTimeout(400);
      const working = await read(page);
      await shot.take(`freeze-working-${size}`, { facts: working });
      await Promise.race([askedFor, sleep(20000)]);
      await page.waitForTimeout(800);
      const reading = await read(page);
      await shot.take(`freeze-read-back-${size}`, { facts: reading });
      letGo();
      await page.waitForTimeout(3500);
      const landed = await read(page);
      const facts = { ready, working, reading, landed };
      const kept = (one) => one.focusIsFreeze && focusSeen(one) && one.freeze !== null && !one.freeze.disabled && one.freeze.ariaDisabled === (one === landed ? null : "true");
      expectAfter(facts, "the keyboard stays on the freeze while it works, busy", kept(working) && working.freeze.ariaBusy === "true");
      expectAfter(facts, "the freeze and its word stay while the timeline is read back", kept(reading) && reading.freezeWord === "Frozen layout saved." && reading.bar === "Opening the room's timeline…");
      expectAfter(facts, "and once the read has landed, when it can be pressed again", kept(landed) && landed.freezeWord === "Frozen layout saved." && landed.bar !== "Opening the room's timeline…");
      await shot.take(`freeze-landed-${size}`, { facts });
    });
  }

  // S3. A freeze the route refuses: said in the planner's words, the keyboard still on the freeze.
  for (const [size, window] of [["1366x641", DESK], ["820x1180", TABLET], ["390x844", PHONE]]) {
    const answers = { ...ONE_PHASE_DAY, ...GRAPH_ROUTE, [FREEZE_ROUTE]: { status: 409, json: REFUSAL, delayMs: 800 } };
    await session.open({ name: `freeze-refused-${size}`, as: "staff", ...window, answers, path: linkedPlan }, async (shot) => {
      const { page } = shot;
      const button = page.locator(".phase-layout-freeze-action__button");
      await button.waitFor({ state: "visible", timeout: 60000 });
      await page.waitForTimeout(800);
      await button.focus();
      await page.keyboard.press("Enter");
      await page.waitForTimeout(300);
      const working = await read(page);
      await page.waitForTimeout(2200);
      const refused = await read(page);
      const pageWords = await page.evaluate(() => document.body.innerText);
      const facts = { working, refused, routeWordsOnPage: pageWords.includes(REFUSAL.error) };
      expectAfter(facts, "the refusal in the planner's words, the keyboard on the freeze throughout",
        refused.freezeWord === "This layout did not pass the checks a frozen layout needs, so nothing was frozen." && !facts.routeWordsOnPage
        && working.focusIsFreeze && refused.focusIsFreeze && focusSeen(refused));
      await shot.take(`freeze-refused-${size}`, { facts });
    });
  }
});
