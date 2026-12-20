// A link to a phase of the room's timeline, as venue staff open it: a phase the day does not hold, a phase that is
// there (with the editing-paused panel and its way out), and the stage while the next day's timeline is read.
// At 1366 by 641 and 390 by 844. Taken on the code before the change too, so nothing new is waited for.
import { photograph, GRAND_HALL, PLAN, VENUE } from "./frames-lib.mjs";
import { CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE, CanonicalLayoutSnapshotV0Schema, RoomLayoutTimelineResponseSchema } from "../packages/types/dist/index.js";
const { DEVICES } = await import("./planner-lib.mjs");

DEVICES["phone-390"] = { ...DEVICES.phone, viewport: { width: 390, height: 844 } };
const SIZES = [["1366x641", { viewport: [1366, 641] }], ["390x844", { device: "phone-390" }]];

// A Saturday in February: London is on GMT, so the house's day runs 04:00Z to 04:00Z.
const DAY = "2027-02-13";
const NEXT_DAY = "2027-02-14";
const dayRange = (date) => ({ from: `${date}T04:00:00.000Z`, to: `${new Date(Date.parse(`${date}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10)}T04:00:00.000Z` });
const EVENT = "00000000-0000-4000-8000-00000000e101";
const STAFF = "00000000-0000-4000-8000-00000000b001";
const DRINKS = "00000000-0000-4000-8000-00000000f101";
const BREAKFAST = "00000000-0000-4000-8000-00000000f102";
const EVENING = "00000000-0000-4000-8000-00000000f103";
// Removed from the event since the link was copied.
const GONE = "00000000-0000-4000-8000-00000000f199";
const ROUND = "aec69e97-d577-5931-ba13-8258dbdd9050";
const CHAIR = "7f1fb7a2-5210-57b1-9108-11255c059520";

const half = { x: Number(GRAND_HALL.widthM) / 2, y: Number(GRAND_HALL.lengthM) / 2 };
function frozen(tables, withChairs) {
  const objects = [];
  const add = (asset, x, z, rotationY) => objects.push({
    objectId: `00000000-0000-4000-8000-${String(objects.length + 1).padStart(12, "0")}`,
    assetDefinition: asset === ROUND
      ? { assetDefinitionId: asset, category: "table", widthM: 1.83, depthM: 1.83, heightM: 0.76, seatCount: 10, collisionType: "cylinder" }
      : { assetDefinitionId: asset, category: "chair", widthM: 0.45, depthM: 0.45, heightM: 0.9, seatCount: 1, collisionType: "box" },
    position: { x, y: 0, z }, rotation: { x: 0, y: rotationY, z: 0 }, scale: 1, sortOrder: objects.length, groupId: null, metadata: null,
  });
  for (let index = 0; index < tables; index++) {
    const x = -7.2 + (index % 4) * 4.8;
    const z = -3.2 + Math.floor(index / 4) * 3.2;
    add(ROUND, x, z, 0);
    if (withChairs) for (let seat = 0; seat < 10; seat++) {
      const angle = seat * (Math.PI * 2 / 10) - Math.PI / 2;
      add(CHAIR, x + Math.cos(angle) * 1.21, z + Math.sin(angle) * 1.21, Math.PI / 2 - angle);
    }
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
// Seats as the API counts them: the chairs, or with none, the tables' own seats.
function seated(payload) {
  const chairs = payload.objects.filter((one) => one.assetDefinition.category === "chair").length;
  const tableSeats = payload.objects.filter((one) => one.assetDefinition.category === "table").reduce((sum, one) => sum + (one.assetDefinition.seatCount ?? 0), 0);
  return chairs > 0 ? { value: chairs, basis: "chair_objects" } : { value: tableSeats, basis: "table_seat_counts" };
}
const phase = (id, name, sortOrder, startsAt, endsAt, frame) => ({
  id, kind: "phase", eventId: EVENT, eventName: "Mackenzie-Ross wedding", eventType: "wedding", eventStatus: "in_planning",
  eventGuestCount: 120, phaseId: id, phaseName: name, templateKey: null, sortOrder, startsAt, endsAt, guestCount: 120,
  opsTasksCount: 0, reviewGatesCount: 0, densityStatus: "not_checked", densityLabel: "Density not yet checked",
  staffConflictsStatus: "not_checked", staffConflictsLabel: "Staffing not yet checked", keyframe: frame,
  figures: {
    guests: frame.state === "available" ? { value: 120, source: "frozen_snapshot" } : { value: 120, source: "phase" },
    seatedCapacity: frame.state === "available"
      ? { state: "available", ...seated(frame.payload), source: "frozen_snapshot" }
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
const WEDDING_DAY = timeline(DAY, [
  phase(DRINKS, "Drinks reception", 0, `${DAY}T14:00:00.000Z`, `${DAY}T16:00:00.000Z`, keyframe("00000000-0000-4000-8000-00000000d101", frozen(4, false))),
  phase(BREAKFAST, "Wedding breakfast", 1, `${DAY}T17:00:00.000Z`, `${DAY}T21:30:00.000Z`, keyframe("00000000-0000-4000-8000-00000000d102", frozen(8, true))),
  phase(EVENING, "Evening reception", 2, `${DAY}T21:30:00.000Z`, `${NEXT_DAY}T01:00:00.000Z`, { state: "missing", reason: "no_snapshot", message: "No saved layout for this phase." }),
]);
const answers = { "GET /calendar/layout-timeline": { json: { data: WEDDING_DAY } } };
const link = (phaseId) => `/plan/${PLAN}?timelineScope=day&timelineDate=${DAY}&timelinePhaseId=${phaseId}`;

/** What the screen says: the stage's caption, the panel beside it, the timeline's own line, and the address. */
async function read(page) {
  return page.evaluate(() => {
    const text = (selector) => document.querySelector(selector)?.innerText.replace(/\s+/gu, " ").trim() ?? null;
    const exit = document.querySelector(".cockpit-preview-lock__exit");
    const box = exit?.getBoundingClientRect();
    return {
      caption: text("[data-testid=layout-timeline-preview-caption]"),
      working: document.querySelector("[data-testid=layout-timeline-preview-caption] [data-activity-indicator]") !== null,
      panel: text("[data-testid=cockpit-preview-lock]"),
      panelExit: box === undefined ? null : [Math.round(box.width), Math.round(box.height)],
      timeline: text(".layout-compact-state") ?? text(".layout-timeline__header"),
      exitButtons: document.querySelectorAll("button.layout-exit-preview, button.cockpit-preview-lock__exit").length,
      address: location.search,
    };
  });
}

/** Waits for the stage's caption, which shows whenever a phase preview holds the stage, then for the words to rest. */
async function captionShown(page) {
  await page.getByTestId("layout-timeline-preview-caption").waitFor({ state: "visible", timeout: 60000 });
  await page.waitForTimeout(1200);
}

await photograph(async (session) => {
  for (const [size, window] of SIZES) {
    // A link to a phase the day no longer holds.
    await session.open({ name: `not-there-${size}`, as: "staff", ...window, answers, path: link(GONE) }, async (shot) => {
      const { page } = shot;
      await captionShown(page);
      const facts = await read(page);
      if (!facts.address.includes(GONE)) facts.addressLost = true;
      await shot.take(`not-there-${size}`, { facts });
    });

    // A link to a phase that is there; then the next day while it is read; then the way out by Escape (desk only).
    await session.open({ name: `phase-${size}`, as: "staff", ...window, answers, path: link(BREAKFAST) }, async (shot) => {
      const { page } = shot;
      await captionShown(page);
      const panel = page.getByTestId("cockpit-preview-lock");
      await shot.take(`phase-shown-${size}`, { panel: (await panel.count()) > 0 ? panel : null, facts: await read(page) });

      let release = () => undefined;
      const held = new Promise((resolve) => { release = resolve; });
      await page.route(/\/calendar\/layout-timeline\?/u, async (route) => {
        const request = route.request();
        if (request.method() !== "GET" || new URL(request.url()).searchParams.get("anchorDate") !== NEXT_DAY) return route.fallback();
        await held;
        return route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*" }, json: { data: timeline(NEXT_DAY, []) } });
      });
      await page.getByRole("button", { name: "Next day" }).click();
      await page.waitForTimeout(1500);
      const opening = await read(page);
      await shot.take(`opening-${size}`, { facts: opening });
      release();
      await page.waitForFunction(() => !/opening|loading/iu.test(document.querySelector("[data-testid=layout-timeline-preview-caption]")?.textContent ?? ""), null, { timeout: 30000 });

      if (size === "1366x641") {
        await page.keyboard.press("Escape");
        await page.waitForTimeout(1200);
        await shot.take(`after-escape-${size}`, { facts: await read(page) });
      }
    });
  }
});
