// The When ribbon as venue staff see it on the two days a year that are not 24 hours long (25 October 2026, 28 March
// 2027) and on an ordinary one, at 1366 by 641: the strip at rest, the bar held five hours along, and what letting it go
// sends. Last, a confirmed booking let go on an ordinary day, with its question up: where the bar then stands.
import { photograph, roundsOfTen, GRAND_HALL, PLAN, VENUE } from "./frames-lib.mjs";

const EVENT = "00000000-0000-4000-8000-00000000a0e1";
const BOOKING = "00000000-0000-4000-8000-00000000a0b1";
const OTHER = "00000000-0000-4000-8000-00000000a0c1";
const MADE = "2026-12-01T09:00:00.000Z";
const HOUR = 3_600_000;
const iso = (ms) => new Date(ms).toISOString();
const PHASES = [["arrival", "Arrival", 30], ["ceremony", "Ceremony", 45], ["dinner", "Dinner", 90], ["breakdown", "Breakdown", 45]];

const entry = (id, title, kind, startsAt, endsAt, eventId) => ({
  entryType: "booking", id, spaceId: GRAND_HALL.id, kind, status: "active", state: kind, title, eventType: "dinner", startsAt, endsAt,
  rank: kind === "hold" ? 1 : null, jointFlag: false, decisionAt: null, ownerUserId: null, nextAction: null, nextActionDueAt: null, eventId, seriesId: null,
});

/** What the planner reads for an event booked at these instants, with another booking in the room that day. */
function answersFor({ kind, startsAt, endsAt, other, sent }) {
  const phases = PHASES.map(([templateKey, name, durationMinutes], index) => ({
    id: `00000000-0000-4000-8000-00000000a1f${String(index)}`, eventId: EVENT, spaceId: null, templateKey, name, sortOrder: index, startsAt: null, durationMinutes,
    guestCount: null, opsTasksCount: 0, reviewGatesCount: 0, densityStatus: "not_checked", densityLabel: "Density not checked",
    staffConflictsStatus: "not_checked", staffConflictsLabel: "Staff conflicts not checked", notes: null, createdAt: MADE, updatedAt: MADE,
  }));
  const day = Date.parse(startsAt);
  return {
    [`GET /events/${EVENT}/phase-graph`]: { json: { data: {
      event: { id: EVENT, venueId: VENUE.id, createdBy: null, name: "Chamber dinner", eventType: "dinner", status: "in_planning", startsAt, endsAt, guestCount: 80, clientName: null, notes: null, createdAt: MADE, updatedAt: MADE },
      phases, scenarios: [], layoutVariants: [], configurationLinks: [], phaseLayoutSnapshots: [],
    } } },
    "GET /calendar": { json: { data: {
      venueId: VENUE.id, range: { from: iso(day - 168 * HOUR), to: iso(day + 168 * HOUR) },
      rooms: [{ id: GRAND_HALL.id, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 }],
      entries: [entry(BOOKING, "Chamber dinner", kind, startsAt, endsAt, EVENT), entry(OTHER, "Craft breakfast", "ink", other[0], other[1], null)],
      conflicts: { conflicts: [], checks: { inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" }, turnaround: { status: "checked", uncoveredPairCount: 0, detail: "All gaps covered." } } },
      turnaroundRules: [{ spaceId: null, eventType: null, name: "House default", minutes: 90, isActive: true }],
    } } },
    "POST /venues/*/pricing/estimate": { json: { data: { lineItems: [], subtotal: 0, modifiers: [], total: 0, currency: "GBP" } } },
    ...(sent === undefined ? {} : { "PATCH /bookings/*": { json: { data: {
      id: BOOKING, venueId: VENUE.id, spaceId: GRAND_HALL.id, eventId: EVENT, kind, status: "active", state: kind, title: "Chamber dinner", eventType: "dinner", startsAt: sent[0], endsAt: sent[1],
      rank: 1, jointFlag: false, decisionAt: null, ownerUserId: null, nextAction: null, nextActionDueAt: null, seriesId: null, notes: null, createdBy: null, enquiryId: null, createdAt: MADE, updatedAt: MADE,
    } } } }),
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
    labels: [...node.querySelectorAll(".when-ribbon__tick")].map((one) => `${one.textContent} ${String(span(one)[0])}`).join(", "),
    bar: span(node.querySelector("[data-testid=when-ribbon-ingot]")),
    barSays: node.querySelector(".when-ribbon__ingot-time").textContent,
    others: [...node.querySelectorAll("[data-testid=when-ribbon-ghost]")].map(span),
    shadow: [...node.querySelectorAll("[data-testid=when-ribbon-shadow]")].map(span),
  };
});

/** Opens "Booking time" and gives the ribbon, its strip and its bar. The Diary's live channel has no stand-in: the planner
 *  goes on without it, as on a poor line, so its refusal is taken off the list of things nobody was told about. */
async function ribbonOf(shot) {
  const { api, page } = shot;
  const refuse = api.refuse.bind(api);
  const diaryLine = (what) => what.method === "SOCKET" && what.path.endsWith("/ws/diary");
  api.unknown = api.unknown.filter((one) => !diaryLine(one));
  api.refuse = (what) => { if (!diaryLine(what)) refuse(what); };
  await page.getByText("Booking time", { exact: true }).click();
  const ribbon = page.getByTestId("when-ribbon");
  const strip = ribbon.getByTestId("when-ribbon-strip");
  const bar = ribbon.getByTestId("when-ribbon-ingot");
  await bar.waitFor({ state: "visible", timeout: 30000 });
  await ribbon.getByText("Refreshing event times…").waitFor({ state: "detached", timeout: 30000 });
  return { ribbon, strip, bar };
}

/** Takes the bar by its middle and pulls it along without letting go. */
async function pullBar(page, bar, travelPx) {
  const box = await bar.boundingBox();
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + travelPx / 2, y, { steps: 6 });
  await page.mouse.move(x + travelPx, y, { steps: 6 });
}

const EVERY_THIRD = "00:00 03:00 06:00 09:00 12:00 15:00 18:00 21:00";
const DAYS = [
  { name: "25-oct-2026", hours: 25, startsAt: "2026-10-25T19:00:00.000Z", endsAt: "2026-10-26T00:00:00.000Z", other: ["2026-10-25T08:00:00.000Z", "2026-10-25T11:00:00.000Z"] },
  { name: "28-mar-2027", hours: 23, startsAt: "2027-03-28T18:00:00.000Z", endsAt: "2027-03-28T23:00:00.000Z", other: ["2027-03-28T07:00:00.000Z", "2027-03-28T10:00:00.000Z"] },
  { name: "ordinary-16-jan-2027", hours: 24, startsAt: "2027-01-16T19:00:00.000Z", endsAt: "2027-01-17T00:00:00.000Z", other: ["2027-01-16T08:00:00.000Z", "2027-01-16T11:00:00.000Z"] },
];

await photograph(async (session) => {
  const objects = roundsOfTen(8, PLAN);
  const path = `/plan/${PLAN}?eventId=${EVENT}`;
  const mustBe = (what, got, wanted) => { if (session.label === "after" && JSON.stringify(got) !== JSON.stringify(wanted)) throw new Error(`${what}: ${JSON.stringify(got)}, not ${JSON.stringify(wanted)}`); };
  for (const day of DAYS) {
    const sent = [day.startsAt, day.endsAt].map((at) => iso(Date.parse(at) - 5 * HOUR));
    await session.open({ name: `ribbon-${day.name}`, as: "staff", viewport: [1366, 641], objects, path, answers: answersFor({ kind: "hold", ...day, sent }) }, async (shot) => {
      const { page } = shot;
      const { ribbon, strip, bar } = await ribbonOf(shot);
      await page.mouse.move(683, 20);
      const rest = await places(strip);
      await shot.take(`ribbon-${day.name}-rest`, { panel: ribbon, facts: { heading: await ribbon.locator(".when-ribbon__day").innerText(), ...rest } });
      mustBe("the labels", rest.labels.split(", ").map((one) => one.split(" ")[0]).join(" "), EVERY_THIRD);
      if (session.label === "after" && Math.abs(rest.bar[1] - rest.stripWidth) > 0.6) throw new Error(`the bar ends at ${String(rest.bar[1])} of ${String(rest.stripWidth)}`);
      // Five real hours to the left, by this day's own length.
      const travel = -5 * rest.stripWidth / day.hours;
      await pullBar(page, bar, travel);
      await shot.take(`ribbon-${day.name}-held`, { panel: ribbon, facts: { pulledPx: Math.round(travel * 10) / 10, ...await places(strip) } });
      const answered = page.waitForResponse((response) => response.request().method() === "PATCH" && response.url().includes("/bookings/"), { timeout: 20000 });
      await page.mouse.up();
      const body = (await answered).request().postDataJSON();
      const got = [body.startsAt, body.endsAt];
      session.say(`  ${day.name}: let go ${String(Math.round(travel * 10) / 10)} px along, the planner sends ${got.join(" to ")}; five real hours earlier is ${sent.join(" to ")}`);
      mustBe("the hours sent", got, sent);
    });
  }
  // Not this change's: a confirmed booking let go asks first. Recorded, never judged.
  const ordinary = { kind: "ink", startsAt: "2027-01-16T13:00:00.000Z", endsAt: "2027-01-16T17:00:00.000Z", other: ["2027-01-16T07:00:00.000Z", "2027-01-16T10:00:00.000Z"] };
  await session.open({ name: "ribbon-question", as: "staff", viewport: [1366, 641], objects, path, answers: answersFor(ordinary) }, async (shot) => {
    const { page } = shot;
    const { ribbon, strip, bar } = await ribbonOf(shot);
    const rest = await places(strip);
    const travel = 3 * rest.stripWidth / 24;
    await pullBar(page, bar, travel);
    const held = await places(strip);
    await page.mouse.up();
    await ribbon.getByTestId("when-ribbon-confirm").waitFor({ state: "visible", timeout: 20000 });
    await page.mouse.move(683, 20);
    const asked = await places(strip);
    await shot.take("ribbon-question", { panel: ribbon, facts: {
      stripWidth: rest.stripWidth, pulledPx: Math.round(travel * 10) / 10, atRest: rest.bar, inTheHand: held.bar, whileTheQuestionStands: asked.bar,
      question: (await ribbon.getByTestId("when-ribbon-confirm").innerText()).replace(/\s+/gu, " "),
    } });
  });
});
