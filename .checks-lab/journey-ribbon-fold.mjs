// The When ribbon in the planner's own fold ("Booking time"), as venue staff use it at 1366 by 641: nothing of the Diary
// read before the fold is first opened; a time typed and not pressed, through folding and opening; and a time pressed
// while a change is being saved, the fold closed while the Diary answers. The Diary here is a small store in memory.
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
  gate = null;
  /** While set, a write waits for it: the moment a change is being saved. */
  writeGate = null;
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
  holdWrites() { let open; this.writeGate = new Promise((wake) => { open = wake; }); return () => { this.writeGate = null; open(); }; }
  async write(id, body) {
    const { seen, ...patch } = body;
    const stored = this.bookings.find((one) => one.id === id);
    const fields = seen === undefined ? [] : bookingFieldsChangedSinceSeen(stored, seen, patch);
    this.writes.push(`${(patch.startsAt ?? "").slice(11, 16)} to ${(patch.endsAt ?? "").slice(11, 16)}${fields.length > 0 ? " refused" : ""}`);
    if (this.writeGate !== null) await this.writeGate;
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
    : request.method() === "PATCH" && moved !== null ? await diary.write(moved[1], request.postDataJSON()) : null;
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
      await page.waitForTimeout(2500);
      const readFolded = mine.reads.length;
      const turn = async () => { await page.getByText("Booking time", { exact: true }).click(); await page.waitForTimeout(700); };
      await turn();
      const ribbon = page.getByTestId("when-ribbon");
      const bar = ribbon.getByTestId("when-ribbon-ingot");
      const quiet = async () => { await ribbon.getByText(/^(Loading|Refreshing|Saving) event times…$/u).waitFor({ state: "detached", timeout: 30000 }); };
      const facts = () => page.evaluate(() => {
        const words = (one) => one?.innerText.replace(/\s+/gu, " ").trim() ?? null;
        const node = document.querySelector("[data-testid=when-ribbon]");
        return {
          open: node?.closest("details")?.open ?? document.querySelector("details.reference-when-ribbon")?.open ?? null,
          bar: node?.querySelector("[data-testid=when-ribbon-ingot]")?.getAttribute("aria-label")?.split(". ")[0] ?? null,
          field: node?.querySelector("[data-testid=when-ribbon-entry]")?.value ?? null, typedSaid: words(node?.querySelector("[data-testid=when-ribbon-typed]") ?? null),
          notice: words(node?.querySelector(".when-ribbon__notice") ?? null),
        };
      });
      const take = async (state) => {
        await page.mouse.move(683, 20);
        const seen = { ...(await facts()), writes: [...mine.writes], readFolded };
        await shot.take(state, { facts: seen });
        return seen;
      };
      const must = (what, right) => { if (!right && fresh) throw new Error(`not so: ${what}`); if (!right) session.say(`  ${name} | not so on the old code: ${what}`); };
      await quiet();
      await work({ page, ribbon, bar, quiet, take, must, turn, diary: mine, readFolded });
    });
  };

  const provisional = () => dinner({ kind: "hold", state: "hold", rank: 1 });

  await screen("ribbon-fold-typed", [breakfast, provisional()], async ({ page, ribbon, bar, take, must, turn, readFolded, diary: store }) => {
    await bar.waitFor({ state: "visible", timeout: 30000 });
    must("nothing of the Diary was read before the fold was opened", readFolded === 0);
    const field = ribbon.getByTestId("when-ribbon-entry");
    await field.click();
    await field.fill("20:00-23:00");
    await turn();
    must("folded, the time is not sent", store.writes.length === 0 && (await take("ribbon-fold-typed-folded")).open === false);
    await turn();
    const back = await take("ribbon-fold-typed-opened-again");
    must("opened again, the time is still typed and not sent", back.open === true && back.field === "20:00-23:00" && back.writes.length === 0);
    await field.focus();
    await page.keyboard.press("Enter");
    await page.waitForTimeout(2500);
    must("sent once, when pressed", (await take("ribbon-fold-typed-sent")).writes.join() === "20:00 to 23:00");
  });

  await screen("ribbon-fold-waiting", [breakfast, provisional()], async ({ page, ribbon, bar, quiet, take, must, turn, diary: store }) => {
    await bar.waitFor({ state: "visible", timeout: 30000 });
    const land = store.holdWrites();
    await bar.focus();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(600);
    const field = ribbon.getByTestId("when-ribbon-entry");
    await field.click();
    await field.fill("20:00-23:00");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(600);
    const waiting = await take("ribbon-fold-waiting-open");
    must("the time waits, and says so", waiting.typedSaid === "The time you typed is not sent yet: it waits for the Diary to answer." && waiting.writes.length === 1);
    await turn();
    must("folded, it still waits", store.writes.length === 1);
    land();
    await page.waitForTimeout(3000);
    await turn();
    await quiet();
    const gone = await take("ribbon-fold-waiting-answered");
    must("it went once, when the Diary had answered", gone.writes.length === 2 && gone.writes[1] === "20:00 to 23:00" && gone.typedSaid === null && (gone.bar ?? "").includes("20:00 – 23:00"));
  });
});
