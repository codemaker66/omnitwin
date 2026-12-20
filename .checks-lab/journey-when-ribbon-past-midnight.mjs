// The When ribbon on a night that runs past midnight, Saturday 16 to Sunday 17 January 2027, with another booking in the
// Grand Hall at 00:30 on the Sunday: as venue staff at 1366 by 641 (the strip at rest, a provisional evening typed as 7pm to
// 2am and what it is told, a confirmed one refused, one that asks with the turnaround, one pulled over midnight), an ordinary
// day, and a client's ribbon of the same night, also with the next day not read. Last, the planner at 390 by 844.
import { photograph, roundsOfTen, GRAND_HALL, PLAN, VENUE } from "./frames-lib.mjs";

const EVENT = "00000000-0000-4000-8000-00000000a0e1";
const BOOKING = "00000000-0000-4000-8000-00000000a0b1";
const MADE = "2026-12-01T09:00:00.000Z";
const HOUR = 3_600_000;
const iso = (ms) => new Date(ms).toISOString();
const at = (day, time) => `2027-01-${day}T${time}:00.000Z`;
const PHASES = [["arrival", "Arrival", 30], ["ceremony", "Ceremony", 45], ["dinner", "Dinner", 90], ["breakdown", "Breakdown", 45]];

const EVENING = [at(16, "18:00"), at(16, "23:00")];
const SEVEN_TO_TWO = [at(16, "19:00"), at(17, "02:00")];
const BREAKFAST = { title: "Craft breakfast", from: at(16, "08:00"), to: at(16, "11:00") };
const LATE = { title: "Ceilidh after-party", from: at(17, "00:30"), to: at(17, "03:30") };
const MARKET = { title: "Farmers' market set-up", from: at(17, "03:00"), to: at(17, "09:00") };

const entry = (id, title, kind, startsAt, endsAt, eventId) => ({
  entryType: "booking", id, spaceId: GRAND_HALL.id, kind, status: "active", state: kind, title, eventType: "dinner", startsAt, endsAt,
  rank: kind === "hold" ? 1 : null, jointFlag: false, decisionAt: null, ownerUserId: null, nextAction: null, nextActionDueAt: null, eventId, seriesId: null,
});

const calendar = (kind, span, others) => ({ data: {
  venueId: VENUE.id, range: { from: iso(Date.parse(EVENING[0]) - 168 * HOUR), to: iso(Date.parse(EVENING[0]) + 168 * HOUR) },
  rooms: [{ id: GRAND_HALL.id, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 }],
  entries: [entry(BOOKING, "Chamber dinner", kind, span[0], span[1], EVENT), ...others.map((one, index) => entry(`00000000-0000-4000-8000-00000000a0c${String(index)}`, one.title, "ink", one.from, one.to, null))],
  conflicts: { conflicts: [], checks: { inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" }, turnaround: { status: "checked", uncoveredPairCount: 0, detail: "All gaps covered." } } },
  turnaroundRules: [{ spaceId: null, eventType: null, name: "House default", minutes: 90, isActive: true }],
} });

const phaseGraph = (span) => ({ [`GET /events/${EVENT}/phase-graph`]: { json: { data: {
  event: { id: EVENT, venueId: VENUE.id, createdBy: null, name: "Chamber dinner", eventType: "dinner", status: "in_planning", startsAt: span[0], endsAt: span[1], guestCount: 80, clientName: null, notes: null, createdAt: MADE, updatedAt: MADE },
  phases: PHASES.map(([templateKey, name, durationMinutes], index) => ({
    id: `00000000-0000-4000-8000-00000000a1f${String(index)}`, eventId: EVENT, spaceId: null, templateKey, name, sortOrder: index, startsAt: null, durationMinutes,
    guestCount: null, opsTasksCount: 0, reviewGatesCount: 0, densityStatus: "not_checked", densityLabel: "Density not checked",
    staffConflictsStatus: "not_checked", staffConflictsLabel: "Staff conflicts not checked", notes: null, createdAt: MADE, updatedAt: MADE,
  })), scenarios: [], layoutVariants: [], configurationLinks: [], phaseLayoutSnapshots: [],
} } } });

/** What staff's planner reads. With `movedTo`, the Diary takes one move of the booking and then shows it there. */
function forStaff({ kind = "hold", span = EVENING, others = [], movedTo = null, priced = true }) {
  return {
    ...phaseGraph(span),
    "GET /calendar": { json: calendar(kind, span, others), ...(movedTo === null ? {} : { times: 1 }) },
    ...(movedTo === null ? {} : {
      "GET /calenda*": { json: calendar(kind, movedTo, others) },
      "PATCH /bookings/*": { json: { data: {
        id: BOOKING, venueId: VENUE.id, spaceId: GRAND_HALL.id, eventId: EVENT, kind, status: "active", state: kind, title: "Chamber dinner", eventType: "dinner", startsAt: movedTo[0], endsAt: movedTo[1],
        rank: 1, jointFlag: false, decisionAt: null, ownerUserId: null, nextAction: null, nextActionDueAt: null, seriesId: null, notes: null, createdBy: null, enquiryId: null, createdAt: MADE, updatedAt: MADE,
      } } },
    }),
    ...(priced ? { "POST /venues/*/pricing/estimate": { json: { data: { lineItems: [], subtotal: 0, modifiers: [], total: 0, currency: "GBP" } } } } : {}),
  };
}

/** What a client's planner reads of the same night: their own slot by name, everyone else's as a busy time. The stand-in
 *  answers every venue day alike; a booking two days both hold is shown once. `unread`: the third day asked for fails. */
function forClient({ others, unread = false }) {
  const space = { id: GRAND_HALL.id, name: "Grand Hall" };
  const room = { data: {
    eventId: EVENT, space, day: "2027-01-16", timezone: "Europe/London", range: { startsAt: at(16, "04:00"), endsAt: at(17, "04:00") }, turnaroundMinutes: 90,
    spans: [...others.map((one) => ({ kind: "busy", startsAt: one.from, endsAt: one.to })), { kind: "yours", bookingId: BOOKING, title: "Chamber dinner", startsAt: EVENING[0], endsAt: EVENING[1] }],
  } };
  return {
    "GET /events/*/client-schedule": { json: { data: {
      event: { id: EVENT, venueId: VENUE.id, name: "Chamber dinner", eventType: "dinner", status: "in_planning", startsAt: EVENING[0], endsAt: EVENING[1], guestCount: 80 },
      venue: { id: VENUE.id, name: "Trades Hall", timezone: "Europe/London" }, scheduleState: "working", phases: [],
      layouts: [{ id: PLAN, name: "Wedding dinner", space }],
      slots: [{ bookingId: BOOKING, kind: "hold", title: "Chamber dinner", space, startsAt: EVENING[0], endsAt: EVENING[1] }],
    } } },
    [`GET /events/${EVENT}/room-day`]: { json: room, ...(unread ? { times: 2 } : {}) },
    ...(unread ? { "GET /events/*/room-day": { status: 503 } } : {}),
  };
}

/** Where everything on the strip stands, in pixels from the strip's inner left edge, as the browser drew it. */
const places = (strip) => strip.evaluate((node) => {
  const box = node.getBoundingClientRect();
  const inner = box.left + node.clientLeft;
  const round = (value) => Math.round(value * 10) / 10;
  const span = (one) => { const b = one.getBoundingClientRect(); return [round(b.left - inner), round(b.right - inner)]; };
  return {
    stripWidth: node.clientWidth,
    labels: [...node.querySelectorAll(".when-ribbon__tick")].map((one) => [one.textContent || "(line)", span(one)[0]]).sort((a, b) => a[1] - b[1]).map((one) => one.join(" ")).join(", "),
    bar: span(node.querySelector("[data-testid=when-ribbon-ingot]")),
    barSays: node.querySelector(".when-ribbon__ingot-time").textContent,
    others: [...node.querySelectorAll("[data-testid=when-ribbon-ghost]")].map((one) => [one.textContent, ...span(one)]),
    turnaround: [...node.querySelectorAll("[data-testid=when-ribbon-buffer]")].map(span),
    shadow: [...node.querySelectorAll("[data-testid=when-ribbon-shadow]")].map(span),
  };
});

/** The Diary's live channel has no stand-in: the planner goes on without it, as on a poor line, so its refusal is taken off
 *  the list of things nobody was told about. */
function withoutTheLiveLine(shot) {
  const { api } = shot;
  const refuse = api.refuse.bind(api);
  const diaryLine = (what) => what.method === "SOCKET" && what.path.endsWith("/ws/diary");
  api.unknown = api.unknown.filter((one) => !diaryLine(one));
  api.refuse = (what) => { if (!diaryLine(what)) refuse(what); };
}

/** Opens "Booking time" (a client's "Your time") and gives the ribbon, its strip and its bar. */
async function ribbonOf(shot, summary = "Booking time") {
  const { page } = shot;
  withoutTheLiveLine(shot);
  await page.getByText(summary, { exact: true }).click();
  const ribbon = page.getByTestId("when-ribbon");
  const strip = ribbon.getByTestId("when-ribbon-strip");
  const bar = ribbon.getByTestId("when-ribbon-ingot");
  await bar.waitFor({ state: "visible", timeout: 30000 });
  await ribbon.getByText("Refreshing event times…").waitFor({ state: "detached", timeout: 30000 });
  return { ribbon, strip, bar };
}

async function type(ribbon, text) {
  const field = ribbon.getByTestId("when-ribbon-entry");
  await field.fill(text);
  await field.press("Enter");
}

/** Takes the bar by its middle and pulls it along without letting go. */
async function pullBar(page, bar, travelPx) {
  const box = await bar.boundingBox();
  const [x, y] = [box.x + Math.min(box.width, 120) / 2, box.y + box.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + travelPx / 2, y, { steps: 6 });
  await page.mouse.move(x + travelPx, y, { steps: 6 });
}

const says = async (ribbon) => ((await ribbon.getByTestId("when-ribbon-say").count()) === 0 ? "" : (await ribbon.getByTestId("when-ribbon-say").innerText()).replace(/\s+/gu, " "));

await photograph(async (session) => {
  const objects = roundsOfTen(8, PLAN);
  const path = `/plan/${PLAN}?eventId=${EVENT}`;
  const after = session.label === "after";
  const must = (what, right) => { if (after && !right) throw new Error(`not so: ${what}`); };
  const screen = { viewport: [1366, 641], objects, path };
  const near = (got, wanted) => Math.abs(got - wanted) < 0.7;
  const take = async (shot, name, ribbon, strip, more = {}) => {
    await shot.page.mouse.move(683, 20);
    const facts = { heading: await ribbon.locator(".when-ribbon__day").innerText(), ...await places(strip), says: await says(ribbon), ...more };
    await shot.take(name, { panel: ribbon, facts });
    return facts;
  };

  await session.open({ ...screen, name: "night-provisional", answers: forStaff({ others: [LATE], movedTo: SEVEN_TO_TWO }) }, async (shot) => {
    const { ribbon, strip } = await ribbonOf(shot);
    const rest = await take(shot, "night-at-rest", ribbon, strip);
    const hour = rest.stripWidth / 28;
    must("the 00:30 booking is on the strip", rest.others.length === 1 && near(rest.others[0][1], 24.5 * hour) && near(rest.others[0][2], 27.5 * hour));
    await type(ribbon, "7pm-2am");
    await ribbon.getByText("Moved to 19:00 – 02:00.", { exact: false }).waitFor({ state: "visible", timeout: 20000 });
    await ribbon.getByText("Refreshing event times…").waitFor({ state: "detached", timeout: 30000 });
    const moved = await take(shot, "night-typed-7pm-to-2am", ribbon, strip);
    must("the bar stands whole on the strip", near(moved.bar[0], 19 * hour) && near(moved.bar[1], 26 * hour));
    must("the warning is given", moved.says.includes("Lands under \"Ceilidh after-party\""));
  });

  // A wide window, where the strip has room for the label of 03:00. No price is asked for a bar that crosses midnight.
  await session.open({ ...screen, viewport: [1920, 953], name: "night-wide", answers: forStaff({ span: SEVEN_TO_TWO, others: [LATE], priced: false }) }, async (shot) => {
    const { ribbon, strip } = await ribbonOf(shot);
    const rest = await take(shot, "night-at-1920", ribbon, strip);
    must("03:00 is labelled after midnight too", rest.labels.split("03:00").length === 3);
  });

  await session.open({ ...screen, name: "night-confirmed", answers: forStaff({ kind: "ink", others: [LATE] }) }, async (shot) => {
    const { ribbon, strip } = await ribbonOf(shot);
    await type(ribbon, "7pm-2am");
    await ribbon.getByTestId("when-ribbon-say").waitFor({ state: "visible", timeout: 20000 });
    const refused = await take(shot, "night-confirmed-typed-7pm-to-2am", ribbon, strip);
    must("a confirmed one is refused as booked", refused.says === "That time is already booked in this room. Try another.");
  });

  await session.open({ ...screen, name: "night-question", answers: forStaff({ kind: "ink", others: [BREAKFAST, MARKET] }) }, async (shot) => {
    const { ribbon, strip } = await ribbonOf(shot);
    await type(ribbon, "7pm-2am");
    await ribbon.getByTestId("when-ribbon-confirm").waitFor({ state: "visible", timeout: 20000 });
    const asked = await take(shot, "night-question-with-turnaround", ribbon, strip);
    must("the question carries the turnaround", asked.says.includes("turnaround guideline (90 minutes)"));
  });

  await session.open({ ...screen, name: "night-pulled", answers: forStaff({ kind: "ink" }) }, async (shot) => {
    const { page } = shot;
    const { ribbon, strip, bar } = await ribbonOf(shot);
    const rest = await places(strip);
    const travel = 3 * rest.stripWidth / 24;
    await pullBar(page, bar, travel);
    const held = await places(strip);
    await shot.take("night-pulled-held", { panel: ribbon, facts: { pulledPx: Math.round(travel * 10) / 10, atRest: rest.bar, ...held } });
    await page.mouse.up();
    await ribbon.getByTestId("when-ribbon-confirm").waitFor({ state: "visible", timeout: 20000 });
    const asked = await take(shot, "night-pulled-question", ribbon, strip);
    const hour = asked.stripWidth / 28;
    must("the bar stands where it was let go", near(asked.bar[0], 21 * hour) && near(asked.bar[1], 26 * hour));
    await page.waitForTimeout(700);
    await ribbon.getByRole("button", { name: "Leave it" }).click();
    await page.waitForTimeout(1500);
    const left = await places(strip);
    session.say(`  after "Leave it" the bar stands at ${left.bar.join(" to ")}, where it began at ${rest.bar.join(" to ")}`);
    must("the bar is back", near(left.bar[0], rest.bar[0]) && near(left.bar[1], rest.bar[1]));
  });

  await session.open({ ...screen, name: "ordinary", answers: forStaff({ kind: "ink", others: [{ title: "Friday party", from: at(15, "19:00"), to: at(16, "00:00") }, BREAKFAST, { title: "Sunday lunch", from: at(17, "11:00"), to: at(17, "15:00") }] }) }, async (shot) => {
    const { page } = shot;
    const { ribbon, strip, bar } = await ribbonOf(shot);
    await take(shot, "ordinary-at-rest", ribbon, strip);
    const { stripWidth } = await places(strip);
    await pullBar(page, bar, -2 * stripWidth / 24);
    await shot.take("ordinary-held", { panel: ribbon, facts: await places(strip) });
  });

  await session.open({ ...screen, as: "client", name: "client-night", answers: forClient({ others: [LATE] }) }, async (shot) => {
    const { ribbon, strip } = await ribbonOf(shot, "Your time");
    const rest = await take(shot, "client-night-at-rest", ribbon, strip);
    must("the client sees a booked time and no name", rest.others.length === 1 && rest.others[0][0] === "Booked" && !(await ribbon.innerHTML()).includes("Ceilidh"));
    await type(ribbon, "7pm-2am");
    await ribbon.getByTestId("when-ribbon-say").waitFor({ state: "visible", timeout: 20000 });
    const refused = await take(shot, "client-night-typed-7pm-to-2am", ribbon, strip);
    must("the client's time is refused as booked", refused.says === "That time is already booked in this room. Try another.");
  });

  if (after) {
    await session.open({ ...screen, as: "client", name: "client-unread", answers: forClient({ others: [BREAKFAST], unread: true }) }, async (shot) => {
      const { ribbon, strip } = await ribbonOf(shot, "Your time");
      const rest = await take(shot, "client-next-day-not-read", ribbon, strip);
      must("the hours not known are said", rest.says.includes("from 04:00 on Sun 17 Jan could not be read"));
      await type(ribbon, "7pm-5am");
      await ribbon.getByTestId("when-ribbon-confirm").waitFor({ state: "visible", timeout: 20000 });
      const asked = await take(shot, "client-next-day-not-read-asking", ribbon, strip);
      must("the question says so too", asked.says.includes("Propose 19:00 – 05:00 to the office?") && asked.says.includes("could not be read"));
    });
  }

  // A phone has no right-hand chrome and no ribbon: what stands there instead.
  await session.open({ name: "phone-390", as: "staff", viewport: [390, 844], objects, path, answers: phaseGraph(EVENING) }, async (shot) => {
    const { page } = shot;
    withoutTheLiveLine(shot);
    await shot.take("phone-390", { facts: { ribbons: await page.getByTestId("when-ribbon").count(), bookingTime: await page.getByText("Booking time", { exact: true }).count() } });
  });
});
