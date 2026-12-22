// When the stage says that nothing is shown, is it empty? A frozen layout is on the stage; the slider goes to a time with
// no phase, or the next day is opened and its read is held. The stage is photographed every few hundred milliseconds until
// the frozen floor has gone from it, over and over, on this branch and on the code before, and the time each took is
// written down. If the floor is still there after fifteen seconds the window is made a pixel wider, which asks for a new
// drawing: floor that goes then was a drawing nobody asked for, floor that stays was still on the stage.
import { inflateSync } from "node:zlib";
import { photograph, GRAND_HALL, PLAN, VENUE } from "./frames-lib.mjs";
import { CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE, CanonicalLayoutSnapshotV0Schema, RoomLayoutTimelineResponseSchema } from "../packages/types/dist/index.js";
const { DEVICES } = await import("./planner-lib.mjs");

DEVICES["phone-390"] = { ...DEVICES.phone, viewport: { width: 390, height: 844 } };
const SIZES = [["1366x641", { viewport: [1366, 641] }], ["820x1180", { device: "tablet" }], ["390x844", { device: "phone-390" }]];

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
const ONE_PHASE_DAY = timeline(DAY, [
  phase(DRINKS, "Drinks reception", 0, `${DAY}T14:00:00.000Z`, `${DAY}T16:00:00.000Z`, keyframe("00000000-0000-4000-8000-00000000d101", frozen(4, false))),
]);
const link = (phaseId) => `/plan/${PLAN}?timelineScope=day&timelineDate=${DAY}&timelinePhaseId=${phaseId}`;
const AFTER = process.argv[process.argv.indexOf("--label") + 1] === "after";

/** What the screen says: the stage's caption, the panel beside it, the timeline's own line, focus, and the address. */
async function read(page) {
  return page.evaluate(() => {
    const text = (selector) => document.querySelector(selector)?.innerText.replace(/\s+/gu, " ").trim() ?? null;
    const exit = document.querySelector(".cockpit-preview-lock__exit");
    const box = exit?.getBoundingClientRect();
    const line = document.querySelector(".layout-compact-state");
    const focused = document.activeElement;
    return {
      caption: text("[data-testid=layout-timeline-preview-caption]"),
      working: document.querySelector("[data-testid=layout-timeline-preview-caption] [data-activity-indicator]") !== null,
      panel: text("[data-testid=cockpit-preview-lock]"),
      panelExit: box === undefined ? null : [Math.round(box.width), Math.round(box.height)],
      timeline: text(".layout-compact-state") ?? text(".layout-timeline__header"),
      timelineSays: line === null ? null : { role: line.getAttribute("role"), working: line.querySelector("[data-activity-indicator]") !== null },
      statuses: [...document.querySelectorAll("[role=status]")].map((one) => one.textContent?.replace(/\s+/gu, " ").trim() ?? "").filter((words) => words.length > 0),
      focus: focused === null || focused === document.body ? "nothing" : (focused.getAttribute("aria-label") ?? focused.textContent?.trim().slice(0, 40) ?? focused.tagName),
      cleared: document.documentElement.getAttribute("data-planner-chrome"),
      exitButtons: document.querySelectorAll("button.layout-exit-preview, button.cockpit-preview-lock__exit").length,
      address: location.search,
    };
  });
}

/** Waits for the stage's caption to have words where the code draws one (from this change's last round it is in
 *  place, empty and out of sight, with no preview), then for the words to rest. */
async function rested(page) {
  await page.waitForFunction(() => (document.querySelector("[data-testid=layout-timeline-preview-caption]")?.textContent ?? "").trim() !== "", null, { timeout: 20000, polling: 100 }).catch(() => undefined);
  await page.waitForTimeout(1200);
}

/** On this branch, a claim the frame must hold; the code before the change is photographed as it is. */
function expectAfter(facts, claim, holds) {
  if (AFTER && !holds) throw new Error(`${claim}: ${JSON.stringify(facts)}`);
}

/** Holds the next day's read until released, so the stage can be seen while it waits. */
async function holdNextDay(page) {
  let release = () => undefined;
  const held = new Promise((resolve) => { release = resolve; });
  await page.route(/\/calendar\/layout-timeline\?/u, async (route) => {
    const request = route.request();
    if (request.method() !== "GET" || new URL(request.url()).searchParams.get("anchorDate") !== NEXT_DAY) return route.fallback();
    await held;
    return route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*" }, json: { data: timeline(NEXT_DAY, []) } });
  });
  return release;
}


/** The share of a photographed region that is the frozen floor's tan. */
function floorIn(png) {
  let at = 8; let width = 0; let height = 0; let channels = 0; const parts = [];
  while (at < png.length) {
    const size = png.readUInt32BE(at); const kind = png.toString("latin1", at + 4, at + 8); const body = png.subarray(at + 8, at + 8 + size);
    if (kind === "IHDR") {
      width = body.readUInt32BE(0); height = body.readUInt32BE(4); channels = { 2: 3, 6: 4 }[body[9]];
      if (body[8] !== 8 || channels === undefined || body[12] !== 0) throw new Error("not a picture this reads");
    }
    if (kind === "IDAT") parts.push(body);
    at += 12 + size;
  }
  const raw = inflateSync(Buffer.concat(parts)); const stride = width * channels; let above = new Uint8Array(stride); let tan = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]; const row = new Uint8Array(stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? row[x - channels] : 0; const b = above[x]; const c = x >= channels ? above[x - channels] : 0;
      const p = a + b - c; const pa = Math.abs(p - a); const pb = Math.abs(p - b); const pc = Math.abs(p - c);
      const guess = [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][filter];
      row[x] = raw[y * (stride + 1) + 1 + x] + guess;
    }
    for (let x = 0; x < stride; x += channels) if (row[x] > 110 && row[x] - row[x + 2] > 35) tan++;
    above = row;
  }
  return tan / (width * height);
}
const region = async (page) => page.evaluate(() => {
  const mobile = document.querySelector("[data-testid=mobile-planner-topbar]")?.getBoundingClientRect();
  const left = document.querySelector(".reference-left-dock")?.getBoundingClientRect();
  const right = document.querySelector("[data-testid=cockpit-preview-lock]")?.getBoundingClientRect();
  const caption = document.querySelector("[data-testid=layout-timeline-preview-caption]").getBoundingClientRect();
  const desk = mobile === undefined;
  const x = Math.ceil(desk ? left.right + 6 : 4); const y = Math.ceil(desk ? 4 : mobile.bottom + 6);
  return { x, y, width: Math.floor((desk ? right.left : innerWidth) - 6 - x), height: Math.floor(caption.top - 6 - y) };
});
const share = async (page) => floorIn(await page.screenshot({ clip: await region(page), animations: "disabled", timeout: 60000 }));
/** Milliseconds until the stage has the floor on it, or has not. */
async function until(page, there, limit = 15000) {
  const from = Date.now();
  for (;;) {
    const now = await share(page);
    if (there ? now > 0.03 : now < 0.002) return { ms: Date.now() - from, share: Number(now.toFixed(4)) };
    if (Date.now() - from > limit) return { ms: null, share: Number(now.toFixed(4)) };
    await page.waitForTimeout(250);
  }
}
async function cleared(page) {
  const found = await until(page, false);
  if (found.ms !== null) return found;
  const { width, height } = page.viewportSize();
  await page.setViewportSize({ width: width + 1, height });
  const nudged = await until(page, false, 6000);
  await page.setViewportSize({ width, height });
  return { ...found, afterANudge: nudged };
}

await photograph(async (session) => {
  for (const [size, window] of SIZES.filter(([name]) => name !== "390x844")) {
    await session.open({ name: `stage-clears-gap-${size}`, as: "staff", ...window, answers, path: link(BREAKFAST) }, async (shot) => {
      const { page } = shot;
      await rested(page);
      const expand = page.getByRole("button", { name: "Expand room timeline" });
      if ((await expand.count()) > 0) await expand.click();
      const slider = page.getByRole("slider", { name: /scrub room layout/iu });
      const rounds = [];
      for (let round = 0; round < 10; round++) {
        const shown = await until(page, true);
        await page.waitForTimeout(round % 2 === 0 ? 1200 : 150);
        await slider.focus();
        await page.keyboard.press("Home");
        await page.waitForFunction(() => /nothing is scheduled|schedule gap/iu.test(document.querySelector("[data-testid=layout-timeline-preview-caption]")?.textContent ?? ""), null, { timeout: 10000 });
        const gone = await cleared(page);
        rounds.push({ shown: shown.ms, cleared: gone });
        if (gone.ms === null) await shot.take(`stage-not-cleared-gap-${size}-${String(round)}`);
        await page.locator(".layout-phase", { hasText: "Wedding breakfast" }).first().click();
      }
      const facts = { rounds };
      session.say(`stage-clears gap ${size}: ${rounds.map((one) => one.cleared.ms === null ? `NEVER(${JSON.stringify(one.cleared)})` : String(one.cleared.ms)).join(" ")} ms; shown again ${rounds.map((one) => String(one.shown)).join(" ")} ms`);
      expectAfter(facts, "the stage empties each time it says that nothing is shown", rounds.every((one) => one.shown !== null && one.cleared.ms !== null));
    });
    for (let round = 0; round < 5; round++) {
      await session.open({ name: `stage-clears-opening-${size}-${String(round)}`, as: "staff", ...window, answers, path: link(BREAKFAST) }, async (shot) => {
        const { page } = shot;
        await rested(page);
        const shown = await until(page, true);
        const release = await holdNextDay(page);
        await page.getByRole("button", { name: "Next day" }).click();
        await page.waitForFunction(() => /opening|loading/iu.test(document.querySelector("[data-testid=layout-timeline-preview-caption]")?.textContent ?? ""), null, { timeout: 10000 });
        const gone = await cleared(page);
        session.say(`stage-clears opening ${size} ${String(round)}: ${gone.ms === null ? `NEVER(${JSON.stringify(gone)})` : String(gone.ms)} ms; shown first ${String(shown.ms)} ms`);
        if (gone.ms === null) await shot.take(`stage-not-cleared-opening-${size}-${String(round)}`);
        release();
        expectAfter({ shown, gone }, "the stage empties when another day is being read", shown.ms !== null && gone.ms !== null);
      });
    }
  }
});
