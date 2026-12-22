// The When ribbon's own room and what the person saw, as venue staff see it at 1366 by 641: a drag refused because a
// colleague moved the booking; a typed time kept while a move was out, then not sent because the bar changed; an event
// booked only in another room; a provisional booking moved and confirmed by a colleague meanwhile (a drag, then the
// confirmation); a booking released by a colleague while it is moved, with and without a time typed meanwhile, the
// bar then on the event's other booking; an ordinary drag with its Undo; and a move made from the keys, whose question
// takes them, refused because a colleague moved the booking. Last, the planner at 390 by 844. The Diary here is a small store in
// memory: it answers each read with what it holds for the dates asked, and judges each write by the product's own rule
// for "changed since the person saw it". Every request body it is sent, and every word the ribbon's live regions are
// given, is written beside the frame.
import { photograph, roundsOfTen, GRAND_HALL, SALOON, PLAN, VENUE } from "./frames-lib.mjs";
const { FakeApi } = await import("./planner-lib.mjs");
const { bookingFieldsChangedSinceSeen } = await import("../packages/types/dist/index.js");

const EVENT = "00000000-0000-4000-8000-00000000a0e1";
const BOOKING = "00000000-0000-4000-8000-00000000a0b1";
const MADE = "2026-12-01T09:00:00.000Z";
const at = (time, day = 16) => `2027-01-${String(day)}T${time}:00.000Z`;
const PHASES = [["arrival", "Arrival", 30], ["ceremony", "Ceremony", 45], ["dinner", "Dinner", 120], ["breakdown", "Breakdown", 45]];
const EVENING = { startsAt: at("17:00"), endsAt: at("22:00") };
const COLLEAGUE = { startsAt: at("15:00"), endsAt: at("20:00") };
const CONFIRMED = { kind: "ink", state: "ink", rank: null };

const booking = (id, title, more = {}) => ({
  id, venueId: VENUE.id, spaceId: GRAND_HALL.id, eventId: EVENT, kind: "ink", status: "active", state: "ink", title, eventType: "dinner", ...EVENING,
  rank: null, jointFlag: false, decisionAt: null, ownerUserId: null, nextAction: null, nextActionDueAt: null, seriesId: null, notes: null, createdBy: null, enquiryId: null, createdAt: MADE, updatedAt: MADE, ...more,
});
const breakfast = booking("00000000-0000-4000-8000-00000000a0c1", "Craft breakfast", { eventId: null, startsAt: at("07:00"), endsAt: at("10:00") });
const dinner = (more) => booking(BOOKING, "Chamber dinner", more);
/** The event's other booking in the Grand Hall: the same title and hours, the next day. */
const SECOND = "00000000-0000-4000-8000-00000000a0b2";
const nextDay = () => booking(SECOND, "Chamber dinner", { startsAt: at("17:00", 17), endsAt: at("22:00", 17) });
const RELEASED = { status: "released", state: "released" };
const provisional = { kind: "hold", state: "hold", rank: 1 };
const gate = () => { let open; const shut = new Promise((wake) => { open = wake; }); return { shut, open }; };

/** The Diary of the screen being photographed. */
let diary = null;
class Diary {
  reads = [];
  writes = [];
  /** While set, a read waits for it: the moment between a refusal and the read that follows it. */
  readGate = null;
  /** While set, a write waits for it before it is judged: the moment a write is out. */
  writeGate = null;
  waiting = 0;
  constructor(bookings) { this.bookings = bookings.map((one) => ({ ...one })); }
  /** A colleague changes a booking on another screen. */
  colleague(id, change) { Object.assign(this.bookings.find((one) => one.id === id), change, { updatedAt: "2026-12-02T09:00:00.000Z" }); }
  holdReads() { const { shut, open } = gate(); this.readGate = shut; return () => { this.readGate = null; open(); }; }
  holdWrites() { const { shut, open } = gate(); this.writeGate = shut; return () => { this.writeGate = null; open(); }; }
  async read(from, to) {
    if (this.readGate !== null) await this.readGate;
    this.reads.push(`${from.slice(0, 10)} to ${to.slice(0, 10)}`);
    // Only live bookings are on the calendar: a released one is gone from it.
    const entries = this.bookings.filter((one) => one.status === "active" && Date.parse(one.startsAt) < Date.parse(to) && Date.parse(one.endsAt) > Date.parse(from))
      .map(({ venueId: _v, notes: _n, createdBy: _c, enquiryId: _e, createdAt: _m, updatedAt: _u, ...one }) => ({ entryType: "booking", ...one }));
    return { status: 200, json: { data: {
      venueId: VENUE.id, range: { from, to },
      rooms: [{ id: GRAND_HALL.id, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 }, { id: SALOON.id, name: "Saloon", slug: "saloon", sortOrder: 1 }],
      entries, conflicts: { conflicts: [], checks: { inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" }, turnaround: { status: "checked", uncoveredPairCount: 0, detail: "All gaps covered." } } },
      turnaroundRules: [{ spaceId: null, eventType: null, name: "House default", minutes: 90, isActive: true }],
    } } };
  }
  /** A move or an Undo (PATCH), or a step to another standing (POST .../transition). */
  async write(kind, id, body) {
    this.waiting += 1;
    if (this.writeGate !== null) await this.writeGate;
    this.waiting -= 1;
    const stored = this.bookings.find((one) => one.id === id);
    const { seen, ...patch } = body;
    // As the API judges it: a move by the fields it sets; a step by the hold details it gives (never by its new standing).
    const setting = kind === "transition" ? (body.hold ?? {}) : patch;
    const fields = seen === undefined || seen === null ? [] : bookingFieldsChangedSinceSeen(stored, seen, setting);
    const said = { request: `${kind === "transition" ? "POST" : "PATCH"} /bookings/…${id.slice(-4)}${kind === "transition" ? "/transition" : ""}`, body };
    // As the API does for a move: a booking no longer active is refused before what was seen is judged.
    if (kind === "move" && stored.status !== "active") {
      this.writes.push({ ...said, answer: "409 BOOKING_NOT_ACTIVE" });
      return { status: 409, json: { error: `This booking has exited the diary (${stored.status}) — exited bookings are records, not editable plans.`, code: "BOOKING_NOT_ACTIVE" } };
    }
    if (fields.length === 0 && stored.status !== "active") {
      this.writes.push({ ...said, answer: "409 BOOKING_STATE_CHANGED" });
      return { status: 409, json: { error: "This booking has changed state since it was opened.", code: "BOOKING_STATE_CHANGED" } };
    }
    if (fields.length > 0) {
      this.writes.push({ ...said, answer: `409 BOOKING_CHANGED_SINCE_SEEN ${fields.join(",")}` });
      return { status: 409, json: { error: "This booking was changed elsewhere after it was opened here, so nothing was saved.", code: "BOOKING_CHANGED_SINCE_SEEN", details: { fields, booking: { ...stored } } } };
    }
    if (kind === "transition") Object.assign(stored, body.toState === "ink" ? CONFIRMED : { state: body.toState });
    else Object.assign(stored, patch);
    this.writes.push({ ...said, answer: "200" });
    return { status: 200, json: { data: { ...stored } } };
  }
}
const usual = FakeApi.prototype.answer;
FakeApi.prototype.answer = async function answer(route) {
  const request = route.request();
  const url = new URL(request.url());
  const method = request.method();
  const moved = /^\/bookings\/([^/]+)$/u.exec(url.pathname);
  const stepped = /^\/bookings\/([^/]+)\/transition$/u.exec(url.pathname);
  const reply = method === "GET" && url.pathname === "/calendar" ? await diary.read(url.searchParams.get("from"), url.searchParams.get("to"))
    : method === "PATCH" && moved !== null ? await diary.write("move", moved[1], request.postDataJSON())
      : method === "POST" && stepped !== null ? await diary.write("transition", stepped[1], request.postDataJSON()) : null;
  if (reply === null) return usual.call(this, route);
  this.log.push({ at: Date.now() - this.startedAt, method, path: url.pathname, status: reply.status });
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

/** In the page: every change of what the ribbon's live regions hold (the polite line, the alert or status sentence, the
 *  working status), in order. */
const WATCH = () => {
  const ribbon = document.querySelector("[data-testid=when-ribbon]");
  const heard = [];
  let last = "";
  const now = () => {
    const words = (one) => one.textContent.replace(/\s+/gu, " ").trim();
    const parts = [];
    const polite = ribbon.querySelector(".when-ribbon__sr");
    if (polite !== null && words(polite) !== "") parts.push(`polite: ${words(polite)}`);
    for (const one of ribbon.querySelectorAll("[role=alert], [role=status], [role=alertdialog]")) if (words(one) !== "") parts.push(`${one.getAttribute("role")}: ${words(one)}`);
    const said = parts.join(" | ");
    if (said !== last) { heard.push(said === "" ? "(nothing)" : said); last = said; }
  };
  new MutationObserver(now).observe(ribbon, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ["role"] });
  now();
  window.__heard = heard;
};

await photograph(async (session) => {
  const fresh = session.label === "after";
  const screen = (name, bookings, work, { priced = true } = {}) => {
    diary = new Diary(bookings);
    const mine = diary;
    return session.open({ name, viewport: [1366, 641], objects: roundsOfTen(8, PLAN), path: `/plan/${PLAN}?eventId=${EVENT}`, answers: { ...ANSWERS, ...(priced ? PRICE : {}) } }, async (shot) => {
      const { api, page } = shot;
      // The Diary's live channel has no stand-in: the planner goes on without it, as on a poor line, and sends its writes
      // by REST. Its refusal is taken off the list of things nobody was told about.
      const refuse = api.refuse.bind(api);
      const diaryLine = (what) => what.method === "SOCKET" && what.path.endsWith("/ws/diary");
      api.unknown = api.unknown.filter((one) => !diaryLine(one));
      api.refuse = (what) => { if (!diaryLine(what)) refuse(what); };
      await page.getByText("Booking time", { exact: true }).click();
      const ribbon = page.getByTestId("when-ribbon");
      await ribbon.waitFor({ state: "visible", timeout: 30000 });
      await page.evaluate(WATCH);
      const bar = ribbon.getByTestId("when-ribbon-ingot");
      const notice = ribbon.locator(".when-ribbon__notice");
      const field = ribbon.getByTestId("when-ribbon-entry");
      const quiet = async () => { await ribbon.getByText(/^(Loading|Refreshing|Saving) event times…$/u).waitFor({ state: "detached", timeout: 30000 }); };
      const take = async (state) => {
        await page.mouse.move(683, 20);
        const facts = await ribbon.evaluate((node) => {
          const words = (one) => (one === null ? null : one.innerText.replace(/\s+/gu, " ").trim());
          const line = node.querySelector(".when-ribbon__confirm") ?? node.querySelector(".when-ribbon__notice") ?? node.querySelector(".when-ribbon__note");
          const style = getComputedStyle(line);
          const range = document.createRange();
          range.selectNodeContents(line);
          const barNode = node.querySelector("[data-testid=when-ribbon-ingot]");
          const strip = node.querySelector("[data-testid=when-ribbon-strip]");
          // Where the bar is drawn, read off the strip's 24 hours from midnight.
          const clock = (x) => { const minutes = Math.round(x / 5) * 5; return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`; };
          let drawn = null;
          if (barNode !== null && strip !== null) {
            const s = strip.getBoundingClientRect();
            const b = barNode.getBoundingClientRect();
            const inner = s.left + strip.clientLeft;
            drawn = `${clock(((b.left - inner) / strip.clientWidth) * 1440)} – ${clock(((b.right - inner) / strip.clientWidth) * 1440)}`;
          }
          const input = node.querySelector("[data-testid=when-ribbon-entry]");
          const box = node.getBoundingClientRect();
          return {
            line: words(line), role: line.getAttribute("role"), colour: style.color, size: style.fontSize, lines: new Set([...range.getClientRects()].map((one) => Math.round(one.top))).size,
            bar: barNode === null ? null : barNode.getAttribute("aria-label").split(". ")[0], barDrawn: drawn, day: words(node.querySelector(".when-ribbon__day")),
            field: input === null ? null : input.value,
            typed: words(node.querySelector("[data-testid=when-ribbon-typed]")),
            note: words(node.querySelector("[role=note]")),
            polite: words(node.querySelector(".when-ribbon__sr")),
            question: node.querySelector("[role=alertdialog]")?.getAttribute("aria-label") ?? null,
            barLeft: barNode === null ? null : Math.round(barNode.getBoundingClientRect().left),
            held: node.innerText.includes("Refreshing event times…"),
            all: words(node),
            focus: document.activeElement === null || document.activeElement === document.body ? "page" : `${document.activeElement.tagName.toLowerCase()} ${(document.activeElement.getAttribute("aria-label") ?? words(document.activeElement) ?? "").slice(0, 60)}`.trim(),
            buttons: [...node.querySelectorAll("button, a")].map((one) => `${words(one)}${one.disabled === true ? " (off)" : ""}`),
            ribbon: [Math.round(box.left), Math.round(box.top), Math.round(box.width), Math.round(box.height)],
          };
        });
        const heard = await page.evaluate(() => window.__heard.splice(0));
        await shot.take(state, { panel: ribbon, facts: { ...facts, heard, writes: mine.writes.splice(0), reads: mine.reads.splice(0) } });
        return facts;
      };
      const must = (what, right) => { if (!right && fresh) throw new Error(`not so: ${what}`); if (!right) session.say(`  ${name} | not so on the old code: ${what}`); };
      /** On the old code a state the fix brings may never come: wait for it there without failing the screen. */
      const until = async (locator, timeout = 30000) => {
        try { await locator.waitFor({ state: "visible", timeout: fresh ? timeout : 8000 }); return true; } catch (error) { if (fresh) throw error; return false; }
      };
      /** Pulls the bar by whole hours, as a person does, and lets go. */
      const pull = async (hours) => {
        const strip = await ribbon.getByTestId("when-ribbon-strip").boundingBox();
        const box = await bar.boundingBox();
        const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
        const travel = (hours * strip.width) / 24;
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + travel / 2, y, { steps: 6 });
        await page.mouse.move(x + travel, y, { steps: 6 });
        await page.mouse.up();
      };
      /** Answers "Move it" on the line's question; the line takes no press of a pointer in its first half second. */
      const moveIt = async (meanwhile = () => undefined) => {
        await ribbon.getByTestId("when-ribbon-confirm").waitFor({ state: "visible", timeout: 30000 });
        meanwhile();
        await page.waitForTimeout(700);
        await ribbon.getByRole("button", { name: "Move it", exact: true }).click();
      };
      /** Waits for the sentence a refusal brings. On the old code, where none comes, takes a frame of what is there. */
      const refusal = async (state, open = []) => {
        if (await until(notice)) return true;
        for (const one of open) one();
        await page.waitForTimeout(1500);
        await take(`${state}-no-refusal`);
        return false;
      };
      const writesOut = async (count) => { for (let n = 0; n < 300 && mine.waiting < count; n += 1) await page.waitForTimeout(100); return mine.waiting >= count; };
      await quiet();
      await work({ page, ribbon, bar, notice, field, quiet, take, pull, moveIt, until, refusal, writesOut, must, diary: mine });
    });
  };

  // (5) An ordinary drag of a confirmed time, and its Undo: the same on the code before and after, but for what each write says.
  await screen("ordinary", [breakfast, dinner()], async ({ page, ribbon, bar, notice, take, pull, moveIt, quiet, must }) => {
    await bar.waitFor({ state: "visible", timeout: 30000 });
    await take("ordinary-1-at-rest");
    await pull(1);
    await ribbon.getByTestId("when-ribbon-confirm").waitFor({ state: "visible", timeout: 30000 });
    const asked = await take("ordinary-2-asks");
    must("the bar stands under the hours the question asks about", asked.barDrawn === "18:00 – 23:00" && asked.all.includes("Move the confirmed booking to 18:00 – 23:00?"));
    await moveIt();
    await notice.waitFor({ state: "visible", timeout: 30000 });
    await quiet();
    must("the move went through", (await take("ordinary-3-moved")).line.startsWith("Moved to 18:00 – 23:00."));
    await page.waitForTimeout(700);
    await ribbon.getByRole("button", { name: "Undo", exact: true }).click();
    if (await ribbon.getByTestId("when-ribbon-confirm").isVisible()) await moveIt();
    await quiet();
    await page.waitForTimeout(600);
    must("Undo put it back", (await take("ordinary-4-undone")).bar.includes("17:00 – 22:00"));
  });

  // (1) A colleague moves the booking two hours earlier while this person is moving it an hour later.
  await screen("refused-moved", [breakfast, dinner()], async ({ page, bar, take, pull, moveIt, quiet, must, until, refusal, diary: store }) => {
    await bar.waitFor({ state: "visible", timeout: 30000 });
    let open = () => undefined;
    await pull(1);
    await moveIt(() => { store.colleague(BOOKING, COLLEAGUE); open = store.holdReads(); });
    if (!(await refusal("refused-moved", [() => { open(); }]))) return;
    await page.waitForTimeout(600);
    const refused = await take("refused-moved-1-at-once");
    must("refused", refused.line.startsWith("This booking has been moved since you last saw it"));
    must("until the Diary is read the bar is held where the person saw the booking, not at the hours asked for", refused.held && refused.barDrawn === "17:00 – 22:00" && refused.bar.includes("17:00 – 22:00"));
    open();
    await quiet();
    await until(bar);
    const told = await take("refused-moved-2-read-again");
    must("the bar is where the colleague put it, and the sentence stands", told.bar.includes("15:00 – 20:00") && told.line.startsWith("This booking has been moved"));
  });

  // (2) A time typed and Entered while a move is out is kept; the move is refused, the bar goes to the colleague's time,
  // and the typed time is not sent. Then Set, and "Leave it".
  await screen("kept-typed", [breakfast, dinner()], async ({ page, ribbon, bar, field, take, pull, moveIt, quiet, must, until, refusal, writesOut, diary: store }) => {
    await bar.waitFor({ state: "visible", timeout: 30000 });
    const openWrites = store.holdWrites();
    await pull(1);
    await moveIt();
    must("the move is out", await writesOut(1));
    await field.click();
    await page.keyboard.type("8pm-11pm");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(400);
    must("the time is said to wait", (await take("kept-typed-1-entered-while-out")).typed === "The time you typed is not sent yet: it waits for the Diary to answer.");
    store.colleague(BOOKING, COLLEAGUE);
    const openReads = store.holdReads();
    openWrites();
    if (!(await refusal("kept-typed", [openReads]))) return;
    await page.waitForTimeout(400);
    await take("kept-typed-2-refused");
    openReads();
    await quiet();
    await until(ribbon.getByText("The time you typed was not sent", { exact: false }));
    await page.waitForTimeout(600);
    const told = await take("kept-typed-3-not-sent");
    must("not sent, the bar at the colleague's time, the time still in the field", told.typed === "The time you typed was not sent, because the booking has since moved to 15:00 – 20:00. Press Set to send it." && told.bar.includes("15:00 – 20:00") && told.field === "8pm-11pm");
    must("the refusal gives only what happened", told.line === "This booking has been moved since you last saw it, so nothing was changed.");
    if (told.field === "") return;
    await ribbon.getByRole("button", { name: "Set", exact: true }).click();
    if (!(await until(ribbon.getByTestId("when-ribbon-confirm")))) return;
    await take("kept-typed-4-set-asks");
    await page.waitForTimeout(700);
    await ribbon.getByRole("button", { name: "Leave it", exact: true }).click();
    await page.waitForTimeout(600);
    const left = await take("kept-typed-5-left");
    must("nothing left to send, and nothing says to press Set", left.field === "" && left.typed === null && !left.all.includes("Press Set"));
  });

  // (3) The event is booked in the Saloon only; the plan is the Grand Hall's.
  await screen("other-room-only", [breakfast, dinner({ spaceId: SALOON.id })], async ({ bar, take, must }) => {
    const { line } = await take("other-room-only");
    must("no bar, and the sentence that says where", (await bar.count()) === 0 && line.startsWith("This event is booked in another room: Saloon, Sat 16 Jan"));
  }, { priced: !fresh });

  // (4a) A provisional booking: this person drags it an hour later; meanwhile a colleague moves it and confirms it.
  await screen("moved-confirmed-drag", [breakfast, dinner(provisional)], async ({ bar, take, pull, quiet, must, until, refusal, writesOut, diary: store }) => {
    await bar.waitFor({ state: "visible", timeout: 30000 });
    await take("moved-confirmed-drag-0-provisional");
    const openWrites = store.holdWrites();
    await pull(1);
    must("the move is out", await writesOut(1));
    store.colleague(BOOKING, { ...COLLEAGUE, ...CONFIRMED });
    const openReads = store.holdReads();
    openWrites();
    if (!(await refusal("moved-confirmed-drag", [openReads]))) return;
    must("refused as moved and confirmed", (await take("moved-confirmed-drag-1-at-once")).line.startsWith("This booking has been moved and confirmed since you last saw it"));
    openReads();
    await quiet();
    await until(bar);
    const told = await take("moved-confirmed-drag-2-read-again");
    must("the bar at the colleague's time", told.bar.includes("15:00 – 20:00"));
  });

  // (4b) The same booking: this person asks to confirm it; meanwhile a colleague moves it and confirms it.
  await screen("moved-confirmed-confirm", [breakfast, dinner(provisional)], async ({ page, ribbon, bar, take, quiet, must, until, refusal, diary: store }) => {
    await bar.waitFor({ state: "visible", timeout: 30000 });
    await ribbon.getByTestId("when-ribbon-confirm-hold").click();
    await ribbon.getByTestId("when-ribbon-confirm-time").waitFor({ state: "visible", timeout: 30000 });
    await take("moved-confirmed-confirm-1-asks");
    store.colleague(BOOKING, { ...COLLEAGUE, ...CONFIRMED });
    const openReads = store.holdReads();
    await page.waitForTimeout(700);
    await ribbon.getByRole("button", { name: "Confirm it", exact: true }).click();
    if (!(await refusal("moved-confirmed-confirm", [openReads]))) return;
    must("nothing more to confirm", (await take("moved-confirmed-confirm-2-at-once")).line.startsWith("This booking has been moved and confirmed since you last saw it, so there is nothing more to confirm"));
    openReads();
    await quiet();
    await until(bar);
    await page.waitForTimeout(600);
    await take("moved-confirmed-confirm-3-read-again");
  });

  // A colleague moves the booking to the Saloon while this person moves it here: the refusal stays beside the note that
  // takes the bar's place.
  await screen("refused-room", [breakfast, dinner()], async ({ page, bar, take, pull, moveIt, quiet, must, refusal, diary: store }) => {
    await bar.waitFor({ state: "visible", timeout: 30000 });
    let open = () => undefined;
    await pull(1);
    await moveIt(() => { store.colleague(BOOKING, { spaceId: SALOON.id }); open = store.holdReads(); });
    if (!(await refusal("refused-room", [() => { open(); }]))) return;
    must("refused", (await take("refused-room-1-at-once")).line.startsWith("This booking has been moved to another room"));
    open();
    await quiet();
    await page.waitForTimeout(1500);
    await take("refused-room-2-read-again");
  });

  // And a colleague releases a provisional booking while this person confirms it: nothing of the event is left here.
  await screen("refused-released", [breakfast, dinner(provisional)], async ({ page, ribbon, bar, take, quiet, must, refusal, diary: store }) => {
    await bar.waitFor({ state: "visible", timeout: 30000 });
    await ribbon.getByTestId("when-ribbon-confirm-hold").click();
    await ribbon.getByTestId("when-ribbon-confirm-time").waitFor({ state: "visible", timeout: 30000 });
    store.colleague(BOOKING, { status: "released", state: "released" });
    const openReads = store.holdReads();
    await page.waitForTimeout(700);
    await ribbon.getByRole("button", { name: "Confirm it", exact: true }).click();
    if (!(await refusal("refused-released", [openReads]))) return;
    must("refused as released", (await take("refused-released-1-at-once")).line === "This booking has left the Diary since you last saw it, so it was not confirmed.");
    openReads();
    await quiet();
    await page.waitForTimeout(1500);
    const told = await take("refused-released-2-read-again");
    must("the sentence stays beside the note, which says the plan has no booking now", told.line === "This booking has left the Diary since you last saw it, so it was not confirmed." && (told.note ?? "").startsWith("This plan has no booking in the Diary now"));
  });

  // A colleague releases the booking while this person moves it; the event has another booking here the next day.
  await screen("released-move", [breakfast, dinner(), nextDay()], async ({ page, ribbon, bar, take, pull, moveIt, quiet, must, until, refusal, diary: store }) => {
    await bar.waitFor({ state: "visible", timeout: 30000 });
    let open = () => undefined;
    await pull(1);
    await moveIt(() => { store.colleague(BOOKING, RELEASED); open = store.holdReads(); });
    if (!(await refusal("released-move", [() => { open(); }]))) return;
    await page.waitForTimeout(400);
    must("refused as released, the bar held", (await take("released-move-1-at-once")).line === "This booking has left the Diary since you last saw it, so nothing was changed." && (await ribbon.getByText("Refreshing event times…").count()) === 1);
    open();
    await quiet();
    await until(ribbon.getByText("another booking of this event", { exact: false }));
    await page.waitForTimeout(600);
    const told = await take("released-move-2-read-again");
    must("the other booking named, with its day and hours", told.day === "Sun 17 Jan" && told.line === "The booking you asked to move has left the Diary since you last saw it, so nothing was changed. The ribbon now shows another booking of this event in this room: Sun 17 Jan, 17:00 – 22:00. Check it is the one you mean before you change it.");
  });

  // The same, with a time typed and Entered while the move is out.
  await screen("released-kept-typed", [breakfast, dinner(), nextDay()], async ({ page, ribbon, bar, field, take, pull, moveIt, quiet, must, until, refusal, writesOut, diary: store }) => {
    await bar.waitFor({ state: "visible", timeout: 30000 });
    const openWrites = store.holdWrites();
    await pull(1);
    await moveIt();
    must("the move is out", await writesOut(1));
    await field.click();
    await page.keyboard.type("8pm-11pm");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(400);
    store.colleague(BOOKING, RELEASED);
    const openReads = store.holdReads();
    openWrites();
    if (!(await refusal("released-kept-typed", [openReads]))) return;
    await page.waitForTimeout(400);
    await take("released-kept-typed-1-refused");
    openReads();
    await quiet();
    await until(ribbon.getByText("The time you typed was not sent", { exact: false }));
    await page.waitForTimeout(600);
    const told = await take("released-kept-typed-2-other");
    must("what happened, then the other booking named for the typed time, and nothing invites Set", told.line === "The booking you asked to move has left the Diary since you last saw it, so nothing was changed."
      && told.typed === "The time you typed was not sent, because the ribbon now shows another booking of this event in this room: Sun 17 Jan, 17:00 – 22:00. Check it is the one you mean before you press Set."
      && !told.all.includes("Press Set to send it") && told.field === "8pm-11pm");
  });

  // A confirmed booking moved an hour later from the keys. Its question takes the keys on "Move it" and is named with
  // its words; the polite line is given nothing. A colleague moves the booking meanwhile: the move is refused, the keys
  // go back to the bar, and the polite line still holds nothing.
  await screen("refused-from-keys", [breakfast, dinner()], async ({ page, ribbon, bar, take, quiet, must, until, refusal, diary: store }) => {
    await bar.waitFor({ state: "visible", timeout: 30000 });
    await bar.focus();
    for (let step = 0; step < 4; step += 1) await page.keyboard.press("ArrowRight");
    await page.waitForTimeout(300);
    await take("refused-from-keys-0-proposed");
    await page.keyboard.press("Enter");
    await ribbon.getByTestId("when-ribbon-confirm").waitFor({ state: "visible", timeout: 30000 });
    await page.waitForTimeout(700);
    const asked = await take("refused-from-keys-1-asks");
    must("the question has the keys on \"Move it\", is named with its words, and the polite line holds nothing", asked.focus === "button Move it" && asked.question === "Move the confirmed booking to 18:00 – 23:00?" && (asked.polite ?? "") === "");
    store.colleague(BOOKING, COLLEAGUE);
    const open = store.holdReads();
    await page.keyboard.press("Enter");
    if (!(await refusal("refused-from-keys", [open]))) return;
    await page.waitForTimeout(600);
    const refused = await take("refused-from-keys-2-at-once");
    must("refused, the keys back on the bar where the person saw the booking, and nothing in the polite line", refused.line.startsWith("This booking has been moved since you last saw it")
      && refused.focus.includes("Chamber dinner, 17:00 – 22:00") && refused.question === null && (refused.polite ?? "") === "");
    open();
    await quiet();
    await until(bar);
    await page.waitForTimeout(600);
    const told = await take("refused-from-keys-3-read-again");
    must("the bar is where the colleague put it, and the sentence stands", told.bar.includes("15:00 – 20:00") && told.line.startsWith("This booking has been moved"));
  });

  // A phone: does the ribbon show at 390 by 844?
  diary = new Diary([breakfast, dinner()]);
  await session.open({ name: "phone-390", viewport: [390, 844], objects: roundsOfTen(8, PLAN), path: `/plan/${PLAN}?eventId=${EVENT}`, answers: ANSWERS }, async (shot) => {
    const { api, page } = shot;
    const refuse = api.refuse.bind(api);
    const diaryLine = (what) => what.method === "SOCKET" && what.path.endsWith("/ws/diary");
    api.unknown = api.unknown.filter((one) => !diaryLine(one));
    api.refuse = (what) => { if (!diaryLine(what)) refuse(what); };
    await shot.take("phone-390", { facts: { ribbons: await page.getByTestId("when-ribbon").count(), bookingTime: await page.getByText("Booking time", { exact: true }).count() } });
  });
});
