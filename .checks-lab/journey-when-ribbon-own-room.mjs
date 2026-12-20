// The When ribbon as venue staff see it at 1366 by 641: as it normally looks (a confirmed and a provisional time, and a
// move that went through), an event booked only in another room, and a move refused because a colleague changed the
// booking meanwhile. The Diary here is a small store in memory: it answers each read with what it holds for the dates
// asked, and judges each move by the product's own rule for "changed since the person saw it".
import { photograph, roundsOfTen, GRAND_HALL, SALOON, PLAN, VENUE } from "./frames-lib.mjs";
const { FakeApi } = await import("./planner-lib.mjs");
const { bookingFieldsChangedSinceSeen } = await import("../packages/types/dist/index.js");

const EVENT = "00000000-0000-4000-8000-00000000a0e1";
const BOOKING = "00000000-0000-4000-8000-00000000a0b1";
const SECOND = "00000000-0000-4000-8000-00000000a0b2";
const MADE = "2026-12-01T09:00:00.000Z";
const at = (time, day = 16) => `2027-01-${String(day)}T${time}:00.000Z`;
const PHASES = [["arrival", "Arrival", 30], ["ceremony", "Ceremony", 45], ["dinner", "Dinner", 120], ["breakdown", "Breakdown", 45]];
const EVENING = { startsAt: at("17:00"), endsAt: at("22:00") };

const booking = (id, title, more = {}) => ({
  id, venueId: VENUE.id, spaceId: GRAND_HALL.id, eventId: EVENT, kind: "ink", status: "active", state: "ink", title, eventType: "dinner", ...EVENING,
  rank: null, jointFlag: false, decisionAt: null, ownerUserId: null, nextAction: null, nextActionDueAt: null, seriesId: null, notes: null, createdBy: null, enquiryId: null, createdAt: MADE, updatedAt: MADE, ...more,
});
const breakfast = booking("00000000-0000-4000-8000-00000000a0c1", "Craft breakfast", { eventId: null, startsAt: at("07:00"), endsAt: at("10:00") });
const dinner = (more) => booking(BOOKING, "Chamber dinner", more);

/** The Diary of the screen being photographed. */
let diary = null;
class Diary {
  reads = [];
  writes = [];
  /** While set, a read waits for it: the moment between a refusal and the read that follows it. */
  gate = null;
  constructor(bookings) { this.bookings = bookings.map((one) => ({ ...one })); }
  /** A colleague changes a booking on another screen. */
  colleague(id, change) { Object.assign(this.bookings.find((one) => one.id === id), change); }
  hold() { let open; this.gate = new Promise((wake) => { open = wake; }); return () => { this.gate = null; open(); }; }
  async read(from, to) {
    if (this.gate !== null) await this.gate;
    this.reads.push(`${from.slice(0, 10)} to ${to.slice(0, 10)}`);
    const entries = this.bookings.filter((one) => Date.parse(one.startsAt) < Date.parse(to) && Date.parse(one.endsAt) > Date.parse(from))
      .map(({ venueId: _v, notes: _n, createdBy: _c, enquiryId: _e, createdAt: _m, updatedAt: _u, ...one }) => ({ entryType: "booking", ...one }));
    return { status: 200, json: { data: {
      venueId: VENUE.id, range: { from, to },
      rooms: [{ id: GRAND_HALL.id, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 }, { id: SALOON.id, name: "Saloon", slug: "saloon", sortOrder: 1 }],
      entries, conflicts: { conflicts: [], checks: { inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" }, turnaround: { status: "checked", uncoveredPairCount: 0, detail: "All gaps covered." } } },
      turnaroundRules: [{ spaceId: null, eventType: null, name: "House default", minutes: 90, isActive: true }],
    } } };
  }
  write(id, body) {
    const { seen, ...patch } = body;
    const stored = this.bookings.find((one) => one.id === id);
    const fields = seen === undefined ? [] : bookingFieldsChangedSinceSeen(stored, seen, patch);
    this.writes.push({ booking: id.slice(-4), room: stored.spaceId === GRAND_HALL.id ? "Grand Hall" : "Saloon", saysItSaw: seen === undefined ? null : Object.keys(seen), refusedFor: fields });
    if (fields.length > 0) {
      return { status: 409, json: { error: "This booking was changed elsewhere after it was opened here, so nothing was saved.", code: "BOOKING_CHANGED_SINCE_SEEN", details: { fields, booking: { ...stored } } } };
    }
    Object.assign(stored, patch);
    return { status: 200, json: { data: { ...stored } } };
  }
}
const usual = FakeApi.prototype.answer;
FakeApi.prototype.answer = async function answer(route) {
  const request = route.request();
  const url = new URL(request.url());
  const moved = /^\/bookings\/([^/]+)$/u.exec(url.pathname);
  const reply = request.method() === "GET" && url.pathname === "/calendar" ? await diary.read(url.searchParams.get("from"), url.searchParams.get("to"))
    : request.method() === "PATCH" && moved !== null ? diary.write(moved[1], request.postDataJSON()) : null;
  if (reply === null) return usual.call(this, route);
  this.log.push({ at: Date.now() - this.startedAt, method: request.method(), path: url.pathname, status: reply.status });
  // A read the page has let go of meanwhile has nobody to answer.
  return route.fulfill({ status: reply.status, headers: { "access-control-allow-origin": "*" }, json: reply.json }).catch(() => undefined);
};

const ANSWERS = {
  [`GET /events/${EVENT}/phase-graph`]: { json: { data: {
    event: { id: EVENT, venueId: VENUE.id, createdBy: null, name: "Chamber dinner", eventType: "dinner", status: "in_planning", ...EVENING, guestCount: 80, clientName: null, notes: null, createdAt: MADE, updatedAt: MADE },
    phases: PHASES.map(([templateKey, name, durationMinutes], index) => ({
      id: `00000000-0000-4000-8000-00000000a1f${String(index)}`, eventId: EVENT, spaceId: null, templateKey, name, sortOrder: index, startsAt: null, durationMinutes,
      guestCount: null, opsTasksCount: 0, reviewGatesCount: 0, densityStatus: "not_checked", densityLabel: "Density not checked",
      staffConflictsStatus: "not_checked", staffConflictsLabel: "Staff conflicts not checked", notes: null, createdAt: MADE, updatedAt: MADE,
    })), scenarios: [], layoutVariants: [], configurationLinks: [], phaseLayoutSnapshots: [],
  } } },
};
const PRICE = { "POST /venues/*/pricing/estimate": { json: { data: { lineItems: [], subtotal: 0, modifiers: [], total: 0, currency: "GBP" } } } };

await photograph(async (session) => {
  const fresh = session.label === "after";
  const screen = (name, bookings, work, { priced = true } = {}) => {
    diary = new Diary(bookings);
    const mine = diary;
    return session.open({ name, viewport: [1366, 641], objects: roundsOfTen(8, PLAN), path: `/plan/${PLAN}?eventId=${EVENT}`, answers: { ...ANSWERS, ...(priced ? PRICE : {}) } }, async (shot) => {
      const { api, page } = shot;
      // The Diary's live channel has no stand-in: the planner goes on without it, as on a poor line, so its refusal is
      // taken off the list of things nobody was told about.
      const refuse = api.refuse.bind(api);
      const diaryLine = (what) => what.method === "SOCKET" && what.path.endsWith("/ws/diary");
      api.unknown = api.unknown.filter((one) => !diaryLine(one));
      api.refuse = (what) => { if (!diaryLine(what)) refuse(what); };
      await page.getByText("Booking time", { exact: true }).click();
      const ribbon = page.getByTestId("when-ribbon");
      const bar = ribbon.getByTestId("when-ribbon-ingot");
      const notice = ribbon.locator(".when-ribbon__notice");
      const quiet = async () => { await ribbon.getByText(/^(Loading|Refreshing|Saving) event times…$/u).waitFor({ state: "detached", timeout: 30000 }); };
      const take = async (state) => {
        await page.mouse.move(683, 20);
        const facts = await ribbon.evaluate((node) => {
          const words = (one) => (one === null ? null : one.innerText.replace(/\s+/gu, " ").trim());
          const line = node.querySelector(".when-ribbon__notice") ?? node.querySelector(".when-ribbon__note");
          const style = getComputedStyle(line);
          const range = document.createRange();
          range.selectNodeContents(line);
          const barNode = node.querySelector("[data-testid=when-ribbon-ingot]");
          const box = node.getBoundingClientRect();
          return {
            line: words(line), role: line.getAttribute("role"), colour: style.color, size: style.fontSize, lines: new Set([...range.getClientRects()].map((one) => Math.round(one.top))).size,
            bar: barNode === null ? null : barNode.getAttribute("aria-label").split(". ")[0], day: words(node.querySelector(".when-ribbon__day")),
            working: [...node.querySelectorAll("[role=status]")].map(words), buttons: [...node.querySelectorAll("button, a")].map((one) => `${words(one)}${one.disabled === true ? " (off)" : ""}`),
            ribbon: [Math.round(box.left), Math.round(box.top), Math.round(box.width), Math.round(box.height)],
          };
        });
        await shot.take(state, { panel: ribbon, facts: { ...facts, writes: mine.writes.splice(0), reads: mine.reads.splice(0) } });
        return facts;
      };
      const must = (what, right) => { if (!right && fresh) throw new Error(`not so: ${what}`); if (!right) session.say(`  ${name} | not so on the old code: ${what}`); };
      /** Pulls the bar by whole hours, as a person does, and answers the question a confirmed time asks. */
      const move = async (hours, meanwhile = () => undefined) => {
        const strip = await ribbon.getByTestId("when-ribbon-strip").boundingBox();
        const box = await bar.boundingBox();
        const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
        const travel = (hours * strip.width) / 24;
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + travel / 2, y, { steps: 6 });
        await page.mouse.move(x + travel, y, { steps: 6 });
        await page.mouse.up();
        await ribbon.getByTestId("when-ribbon-confirm").waitFor({ state: "visible", timeout: 30000 });
        meanwhile();
        await page.waitForTimeout(700); // the line takes no press of a pointer in its first half second
        await ribbon.getByRole("button", { name: "Move it", exact: true }).click();
        await notice.waitFor({ state: "visible", timeout: 30000 });
      };
      await quiet();
      await work({ page, ribbon, bar, notice, quiet, take, move, must, diary: mine });
    });
  };

  // 3. As it normally looks.
  await screen("normal-confirmed", [breakfast, dinner()], async ({ bar, take, move, quiet, must }) => {
    await bar.waitFor({ state: "visible", timeout: 30000 });
    await take("normal-confirmed");
    await move(1);
    await quiet();
    must("the move went through", (await take("normal-after-a-move")).line.startsWith("Moved to 18:00 – 23:00."));
  });
  await screen("normal-provisional", [breakfast, dinner({ kind: "hold", state: "hold", rank: 1 })], async ({ bar, take }) => {
    await bar.waitFor({ state: "visible", timeout: 30000 });
    await take("normal-provisional");
  });

  // 1. The event is booked in the Saloon only; the plan is the Grand Hall's.
  await screen("other-room-only", [breakfast, dinner({ spaceId: SALOON.id })], async ({ bar, take, must }) => {
    const { line } = await take("other-room-only");
    must("no bar, and the sentence", (await bar.count()) === 0 && line.startsWith("This event is booked in the Diary, but not in this room"));
  }, { priced: !fresh });

  // 2. A colleague moves the booking two hours earlier while this person is moving it an hour later.
  await screen("refused-moved", [breakfast, dinner()], async ({ bar, take, move, quiet, must, diary: store }) => {
    await bar.waitFor({ state: "visible", timeout: 30000 });
    let open;
    await move(1, () => { store.colleague(BOOKING, { startsAt: at("15:00"), endsAt: at("20:00") }); open = store.hold(); });
    must("refused", (await take("refused-moved-1-at-once")).line.startsWith("This booking has been moved since you last saw it"));
    open();
    await quiet();
    const told = await take("refused-moved-2-read-again");
    must("the bar is where the colleague put it, and the sentence stands", told.bar.includes("15:00 – 20:00") && told.line.startsWith("This booking has been moved"));
  });

  // The same, but the colleague moves it to the Saloon.
  await screen("refused-room", [breakfast, dinner()], async ({ bar, take, move, quiet, must, diary: store }) => {
    await bar.waitFor({ state: "visible", timeout: 30000 });
    let open;
    await move(1, () => { store.colleague(BOOKING, { spaceId: SALOON.id }); open = store.hold(); });
    must("refused", (await take("refused-room-1-at-once")).line.startsWith("This booking has been moved to another room"));
    open();
    await quiet();
    await take("refused-room-2-read-again");
  });

  // The longest sentence: the event has a second booking in this room, and the bar goes to that one.
  await screen("refused-other-booking", [breakfast, dinner(), booking(SECOND, "Chamber dinner", { startsAt: at("17:00", 17), endsAt: at("22:00", 17) })], async ({ bar, take, move, quiet, must, diary: store }) => {
    await bar.waitFor({ state: "visible", timeout: 30000 });
    await move(1, () => { store.colleague(BOOKING, { spaceId: SALOON.id }); });
    await quiet();
    must("it says the bar is another booking's", (await take("refused-other-booking")).line.includes("now shows another booking of this event"));
  });
});
