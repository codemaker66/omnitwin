// A freeze on a day of three phases, as venue staff meet it: which phase the bar is on once the timeline has been read
// back, and what the next press then freezes; and a freeze whose answer comes after another day was opened, saved and
// not confirmed, said in the bar's own line, on the open bar and on the closed one. At 1366 by 641, 820 by 1180 and
// 390 by 844. Taken on the code before too.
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
const EVENING = "00000000-0000-4000-8000-00000000f103";
const evening = phase(EVENING, "Evening reception", 2, `${DAY}T21:30:00.000Z`, `${NEXT_DAY}T01:00:00.000Z`, keyframe("00000000-0000-4000-8000-00000000d103", frozen(6)));
const nextDrinks = phase(NEXT_DRINKS, "Morning coffee", 0, `${NEXT_DAY}T10:00:00.000Z`, `${NEXT_DAY}T11:00:00.000Z`, keyframe("00000000-0000-4000-8000-00000000d201", frozen(2)));
const nextLunch = phase(NEXT_LUNCH, "Farewell lunch", 1, `${NEXT_DAY}T12:00:00.000Z`, `${NEXT_DAY}T14:00:00.000Z`, keyframe("00000000-0000-4000-8000-00000000d202", frozen(6)));
const dayOf = (frames) => ({ "GET /calendar/layout-timeline": { json: { data: timeline(DAY, frames) } } });
const WEDDING_DAY = dayOf([drinks, breakfast, evening]);
const onEvening = `/plan/${PLAN}?eventId=${EVENT}&timelineScope=day&timelineDate=${DAY}&timelinePhaseId=${EVENING}`;

// The linked event, as the phase graph route sends it: the wedding, its three phases in the Grand Hall.
const at = "2027-02-01T10:00:00.000Z";
const GRAPH = EventPhaseGraphSchema.parse({
  event: {
    id: EVENT, venueId: VENUE.id, createdBy: null, name: "Mackenzie-Ross wedding", eventType: "wedding", status: "in_planning",
    startsAt: `${DAY}T14:00:00.000Z`, endsAt: null, guestCount: 120, clientName: null, notes: null, createdAt: at, updatedAt: at,
  },
  phases: [[DRINKS, "Drinks reception", 14, 120], [BREAKFAST, "Wedding breakfast", 17, 270], [EVENING, "Evening reception", 21.5, 210]].map(([id, name, hour, durationMinutes], sortOrder) => ({
    id, eventId: EVENT, spaceId: GRAND_HALL.id, templateKey: null, name, sortOrder,
    startsAt: new Date(Date.parse(`${DAY}T00:00:00.000Z`) + hour * 3_600_000).toISOString(), durationMinutes, guestCount: 120, opsTasksCount: 0, reviewGatesCount: 0,
    densityStatus: "not_checked", densityLabel: "Density not yet checked", staffConflictsStatus: "not_checked",
    staffConflictsLabel: "Staffing not yet checked", notes: null, createdAt: at, updatedAt: at,
  })),
  scenarios: [], layoutVariants: [], configurationLinks: [], phaseLayoutSnapshots: [],
});
const frozenAs = (outcome, phaseId) => FreezePhaseLayoutSnapshotResponseSchema.parse({
  outcome, eventId: EVENT, phaseId, configurationId: PLAN, snapshotId: "00000000-0000-4000-8000-00000000d111",
  canonicalSnapshotId: "00000000-0000-4000-8000-00000000ca01", snapshotHash: "cd".repeat(32), proofDigest: "ab".repeat(32), frozenBy: STAFF,
  status: "frozen", coordinateSpace: "real_m_v1", objectCount: 4, guestCount: 120, createdAt: "2027-02-12T09:00:00.000Z",
  frozenAt: "2027-02-12T09:00:00.000Z", supersedesSnapshotId: "00000000-0000-4000-8000-00000000d101",
});
const GRAPH_ROUTE = { "GET /events/*/phase-graph": { json: { data: GRAPH } } };
const AFTER = process.argv[process.argv.indexOf("--label") + 1] === "after";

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
      phase: text(document.querySelector('.layout-phase[aria-pressed="true"] .layout-phase__name')),
      phaseRow: (() => {
        const row = document.querySelector(".layout-compact-state");
        if (row === null) return null;
        const r = row.getBoundingClientRect();
        return { box: [r.left, r.top, r.right, r.bottom].map(Math.round), cut: row.scrollHeight > row.clientHeight + 1, screen: innerWidth };
      })(),
      news: (() => {
        const line = document.querySelector("[data-testid=layout-freeze-news]");
        if (line === null || dock === null || text(line) === "") return null;
        const l = line.getBoundingClientRect();
        const d = dock.getBoundingClientRect();
        return {
          words: text(line), role: line.getAttribute("role"), box: [l.left, l.top, l.right, l.bottom].map(Math.round), bar: [d.left, d.top, d.right, d.bottom].map(Math.round),
          whole: l.left >= d.left && l.right <= Math.min(d.right, innerWidth) && l.top >= d.top && l.bottom <= Math.min(d.bottom, innerHeight) && line.scrollWidth <= line.clientWidth,
        };
      })(),
    };
  });
}

/** Once the stage's caption has words (it is in place, empty, before a preview on this round's code). */
async function rested(page) {
  await page.waitForFunction(() => (document.querySelector("[data-testid=layout-timeline-preview-caption]")?.textContent ?? "").trim() !== "", null, { timeout: 30000, polling: 100 });
  await page.waitForTimeout(1200);
}

/** On this branch, a claim the frame must hold; the code before is photographed as it is. */
function expectAfter(facts, claim, holds) {
  if (AFTER && !holds) throw new Error(`${claim}: ${JSON.stringify(facts)}`);
}

const focusSeen = (facts) => facts.focusVisibility === "visible" && facts.focusOpacity !== "0";

const SIZES = [["1366x641", DESK], ["820x1180", TABLET], ["390x844", PHONE]];
const FREEZE = ".phase-layout-freeze-action__button";

/** The day opened on the evening by a link and its preview left, so the bar is on the evening. `answer(n, phaseId)`: what the nth freeze gets. */
async function onTheEvening(page, answer) {
  const sent = [];
  await page.route(/\/events\/[^/]+\/phases\/[^/]+\/layout-snapshots$/u, async (route) => {
    const request = route.request();
    if (request.method() !== "POST") return route.fallback();
    const phaseId = new URL(request.url()).pathname.split("/").at(-2);
    sent.push(phaseId);
    const { delayMs = 0, status, json } = answer(sent.length, phaseId);
    await new Promise((wake) => { setTimeout(wake, delayMs); });
    return route.fulfill({ status, headers: { "access-control-allow-origin": "*" }, json });
  });
  await page.route(/\/calendar\/layout-timeline\?/u, async (route) => {
    const request = route.request();
    if (request.method() !== "GET" || new URL(request.url()).searchParams.get("anchorDate") !== NEXT_DAY) return route.fallback();
    return route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*" }, json: { data: timeline(NEXT_DAY, [nextDrinks, nextLunch]) } });
  });
  await rested(page);
  await page.locator("button.layout-exit-preview").click();
  await page.locator(FREEZE).waitFor({ state: "visible", timeout: 60000 });
  await page.waitForTimeout(800);
  return sent;
}
const nameOf = { [DRINKS]: "Drinks reception", [BREAKFAST]: "Wedding breakfast", [EVENING]: "Evening reception" };
const onBar = (facts) => facts.phase ?? facts.bar ?? "";

/** The bar opened if it is closed, or closed if it is open; null where it has no such button. */
async function turnTheBar(page) {
  const turn = page.getByRole("button", { name: /^(?:Expand|Collapse) room timeline$/u });
  if ((await turn.count()) === 0) return false;
  await turn.click();
  await page.waitForTimeout(900);
  return true;
}

await photograph(async (session) => {
  if (!AFTER) letTheOldRibbonRead(session);
  for (const [size, window] of SIZES) {
    const answers = { ...WEDDING_DAY, ...GRAPH_ROUTE };

    await session.open({ name: `freeze-of-several-${size}`, as: "staff", ...window, answers, path: onEvening }, async (shot) => {
      const { page } = shot;
      const sent = await onTheEvening(page, (n, phaseId) => ({ status: n === 1 ? 201 : 200, json: { data: frozenAs(n === 1 ? "created" : "already_current", phaseId) } }));
      const ready = await read(page);
      await page.locator(FREEZE).focus();
      await page.keyboard.press("Enter");
      await page.waitForTimeout(3000);
      const landed = await read(page);
      const facts = { ready, landed, froze: sent.map((id) => nameOf[id]) };
      expectAfter(facts, "the bar is still on the phase it froze, with its word and the keyboard", onBar(ready).includes("Evening reception") && onBar(landed).includes("Evening reception") && landed.freezeWord === "Frozen layout saved." && landed.focusIsFreeze);
      await shot.take(`freeze-of-several-landed-${size}`, { facts });

      const again = page.locator(FREEZE);
      if ((await again.count()) > 0) { await again.focus(); await page.keyboard.press("Enter"); }
      await page.waitForTimeout(3000);
      const second = { ...(await read(page)), froze: sent.map((id) => nameOf[id]) };
      expectAfter(second, "a second press is for that phase, and says that it is held already", second.froze.join() === "Evening reception,Evening reception" && second.freezeWord === "This frozen layout is already current." && onBar(second).includes("Evening reception"));
      await shot.take(`freeze-of-several-again-${size}`, { facts: second });
    });

    for (const [ending, given, words, role] of [
      ["saved", (phaseId) => ({ status: 201, json: { data: frozenAs("created", phaseId) } }), "Evening reception: Frozen layout saved.", "status"],
      ["lost", () => ({ status: 503, json: { error: "The service is unavailable.", code: "SERVICE_UNAVAILABLE" } }), "Evening reception: The freeze was not confirmed. Reload the planner to see whether it was saved.", "alert"],
    ]) {
      await session.open({ name: `freeze-${ending}-after-moving-${size}`, as: "staff", ...window, answers, path: onEvening }, async (shot) => {
        const { page } = shot;
        await onTheEvening(page, (_n, phaseId) => ({ delayMs: 2500, ...given(phaseId) }));
        await page.locator(FREEZE).click();
        await page.waitForTimeout(500);
        await page.getByRole("button", { name: "Next day" }).click();
        await page.waitForTimeout(3600);
        const said = await read(page);
        expectAfter(said, "the bar says how the freeze ended, whole, with its phase, over the day now open", said.news?.words === words && said.news.role === role && said.news.whole && (said.caption ?? "").includes("Morning coffee"));
        await shot.take(`freeze-${ending}-after-moving-${size}`, { facts: said });
        if (ending === "saved" || !(await turnTheBar(page))) return;
        const turned = await read(page);
        expectAfter(turned, "and still, whole, on the bar opened or closed", turned.news?.words === words && turned.news.whole);
        if (turned.phaseRow !== null) expectAfter(turned, "and the phase's own words are not cut by it", !turned.phaseRow.cut && turned.phaseRow.box[3] <= turned.news.box[1] + 1);
        await shot.take(`freeze-${ending}-after-moving-bar-turned-${size}`, { facts: turned });
      });
    }
  }
});
