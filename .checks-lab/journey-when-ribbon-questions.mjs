// The When ribbon's question about a move, at 1366 by 641 on an ordinary day: where the bar really stands, in pixels, in every
// frame the browser paints, from the moment it is let go until the question is answered and the bar is at rest (as venue
// staff and as a client, with the spring and with less motion asked for), and when the hand takes it again while it settles,
// or while an hour is held from the keys (what is drawn, asked and sent); what a screen reader is given (the live region's
// words, the control the keys go to and the question it stands in, from the browser's accessibility tree; no screen reader is
// run) when the question is opened by Undo from the keys, by a typed time, and when the line that asks for Doors is asked
// again from the keys while it stands; and where the keys are after Escape is pressed in the time field while a question
// stands. On every screen, how long the bar takes to stand still after its fold opens, against a stated bound.
import { photograph, roundsOfTen, GRAND_HALL, PLAN, VENUE } from "./frames-lib.mjs";

const EVENT = "00000000-0000-4000-8000-00000000a0e1";
const BOOKING = "00000000-0000-4000-8000-00000000a0b1";
const MADE = "2026-12-01T09:00:00.000Z";
const HOUR = 3_600_000;
const iso = (ms) => new Date(ms).toISOString();
const at = (time) => `2027-01-16T${time}:00.000Z`;
const later = (span, hours) => span.map((one) => iso(Date.parse(one) + hours * HOUR));
const PHASES = [["arrival", "Arrival", 30], ["ceremony", "Ceremony", 45], ["dinner", "Dinner", 90], ["breakdown", "Breakdown", 45]];
const AFTERNOON = [at("13:00"), at("17:00")];
const BREAKFAST = { title: "Craft breakfast", from: at("07:00"), to: at("10:00") };

const entry = (id, title, kind, startsAt, endsAt, eventId) => ({
  entryType: "booking", id, spaceId: GRAND_HALL.id, kind, status: "active", state: kind, title, eventType: "dinner", startsAt, endsAt,
  rank: kind === "hold" ? 1 : null, jointFlag: false, decisionAt: null, ownerUserId: null, nextAction: null, nextActionDueAt: null, eventId, seriesId: null,
});
const calendar = (kind, span) => ({ data: {
  venueId: VENUE.id, range: { from: iso(Date.parse(AFTERNOON[0]) - 168 * HOUR), to: iso(Date.parse(AFTERNOON[0]) + 168 * HOUR) },
  rooms: [{ id: GRAND_HALL.id, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 }],
  entries: [entry(BOOKING, "Chamber dinner", kind, span[0], span[1], EVENT), entry("00000000-0000-4000-8000-00000000a0c1", BREAKFAST.title, "ink", BREAKFAST.from, BREAKFAST.to, null)],
  conflicts: { conflicts: [], checks: { inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" }, turnaround: { status: "checked", uncoveredPairCount: 0, detail: "All gaps covered." } } },
  turnaroundRules: [{ spaceId: null, eventType: null, name: "House default", minutes: 90, isActive: true }],
} });

/** What staff's planner reads. With `moved`, the Diary takes one move of the booking, and then shows it there as `thenKind`. */
function forStaff({ kind = "ink", moved = null, thenKind = kind }) {
  return {
    [`GET /events/${EVENT}/phase-graph`]: { json: { data: {
      event: { id: EVENT, venueId: VENUE.id, createdBy: null, name: "Chamber dinner", eventType: "dinner", status: "in_planning", startsAt: AFTERNOON[0], endsAt: AFTERNOON[1], guestCount: 80, clientName: null, notes: null, createdAt: MADE, updatedAt: MADE },
      phases: PHASES.map(([templateKey, name, durationMinutes], index) => ({
        id: `00000000-0000-4000-8000-00000000a1f${String(index)}`, eventId: EVENT, spaceId: null, templateKey, name, sortOrder: index, startsAt: null, durationMinutes,
        guestCount: null, opsTasksCount: 0, reviewGatesCount: 0, densityStatus: "not_checked", densityLabel: "Density not checked",
        staffConflictsStatus: "not_checked", staffConflictsLabel: "Staff conflicts not checked", notes: null, createdAt: MADE, updatedAt: MADE,
      })), scenarios: [], layoutVariants: [], configurationLinks: [], phaseLayoutSnapshots: [],
    } } },
    "GET /calendar": { json: calendar(kind, AFTERNOON), ...(moved === null ? {} : { times: 1 }) },
    ...(moved === null ? {} : {
      "GET /calenda*": { json: calendar(thenKind, moved) },
      "PATCH /bookings/*": { json: { data: {
        id: BOOKING, venueId: VENUE.id, spaceId: GRAND_HALL.id, eventId: EVENT, kind, status: "active", state: kind, title: "Chamber dinner", eventType: "dinner", startsAt: moved[0], endsAt: moved[1],
        rank: 1, jointFlag: false, decisionAt: null, ownerUserId: null, nextAction: null, nextActionDueAt: null, seriesId: null, notes: null, createdBy: null, enquiryId: null, createdAt: MADE, updatedAt: MADE,
      } } },
    }),
    "POST /venues/*/pricing/estimate": { json: { data: { lineItems: [], subtotal: 0, modifiers: [], total: 0, currency: "GBP" } } },
  };
}

/** What a client's planner reads: their own slot by name, everyone else's as a busy time. */
function forClient() {
  const space = { id: GRAND_HALL.id, name: "Grand Hall" };
  return {
    "GET /events/*/client-schedule": { json: { data: {
      event: { id: EVENT, venueId: VENUE.id, name: "Chamber dinner", eventType: "dinner", status: "in_planning", startsAt: AFTERNOON[0], endsAt: AFTERNOON[1], guestCount: 80 },
      venue: { id: VENUE.id, name: "Trades Hall", timezone: "Europe/London" }, scheduleState: "working", phases: [],
      layouts: [{ id: PLAN, name: "Wedding dinner", space }],
      slots: [{ bookingId: BOOKING, kind: "hold", title: "Chamber dinner", space, startsAt: AFTERNOON[0], endsAt: AFTERNOON[1] }],
    } } },
    [`GET /events/${EVENT}/room-day`]: { json: { data: {
      eventId: EVENT, space, day: "2027-01-16", timezone: "Europe/London", range: { startsAt: at("04:00"), endsAt: "2027-01-17T04:00:00.000Z" }, turnaroundMinutes: 90,
      spans: [{ kind: "busy", startsAt: BREAKFAST.from, endsAt: BREAKFAST.to }, { kind: "yours", bookingId: BOOKING, title: "Chamber dinner", startsAt: AFTERNOON[0], endsAt: AFTERNOON[1] }],
    } } },
  };
}

const round = (value) => Math.round(value * 10) / 10;

/** In the page, before the fold is opened: notes where the bar is in every frame, as it is about to be painted (a size
 *  observer reports after the frame's own scripts and layout, so a frame that is only passing is seen too; a frame with no
 *  bar drawn is noted with no place), when the fold's summary is clicked, every control the keys go to, and what each press
 *  of the pointer landed on, so that the instrument can tell its own miss from the ribbon's. */
const WATCH = () => {
  const seen = { frames: [], words: [], keys: [], on: true, opened: null, pressed: null };
  const probe = document.createElement("div");
  probe.style.cssText = "position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;pointer-events:none";
  document.body.append(probe);
  const watcher = new ResizeObserver(() => {
    const ribbon = document.querySelector("[data-testid=when-ribbon]");
    const strip = ribbon?.querySelector("[data-testid=when-ribbon-strip]") ?? null;
    const bar = ribbon?.querySelector("[data-testid=when-ribbon-ingot]") ?? null;
    if (strip === null || bar === null) { seen.frames.push({ ms: performance.now(), left: null, right: null, asked: false }); return; }
    const inner = strip.getBoundingClientRect().left + strip.clientLeft;
    const box = bar.getBoundingClientRect();
    seen.frames.push({ ms: performance.now(), left: box.left - inner, right: box.right - inner, asked: ribbon.querySelector("[data-testid=when-ribbon-confirm]") !== null });
  });
  watcher.observe(probe);
  const turn = () => {
    if (!seen.on) { watcher.disconnect(); probe.remove(); return; }
    probe.style.width = probe.style.width === "1px" ? "2px" : "1px";
    requestAnimationFrame(turn);
  };
  requestAnimationFrame(turn);
  document.addEventListener("click", (event) => { if (seen.opened === null && event.target instanceof Element && event.target.closest("summary") !== null) seen.opened = event.timeStamp; }, true);
  const nameOf = (node) => (node.getAttribute("data-testid") === "when-ribbon-ingot" ? "the bar" : (node.getAttribute("aria-label") ?? node.textContent ?? node.tagName).trim().slice(0, 60));
  document.addEventListener("focusin", (event) => { if (event.target instanceof Element) seen.keys.push(nameOf(event.target)); }, true);
  window.addEventListener("pointerdown", (event) => { seen.pressed = event.target; }, true);
  window.__ribbon = seen;
};
/** Once the ribbon is drawn: every word its live region is given. */
const LISTEN = () => {
  const line = document.querySelector("[data-testid=when-ribbon] .when-ribbon__sr");
  new MutationObserver(() => { window.__ribbon.words.push(line.textContent); }).observe(line, { childList: true, characterData: true, subtree: true });
};

/** How long the bar may take, from the click that opens its fold, to stand where it then stays. Measured before this bound
 *  was set: the bar drawn again at the opened strip's width 4.0 to 19.2 ms after the click on ordinary runners (48 first pulls,
 *  both sides), within 84 ms with the page's processor slowed six times, and the slowest runner seen held its first frame
 *  after the click back about 270 ms; and, once the bound stood, 18.5 to 228.9 ms on 78 openings, each with one move. Half a
 *  second is above all of those, and below the three quarters of a second an ordinary drop of the bar takes, so a settle that
 *  became a movement of its own, or a second redrawing, fails it. */
const SETTLE_BOUND_MS = 500;
/** How long after the click the bar is watched before its settle is judged: twice the bound, and then until it has stood
 *  still for twelve more frames. A movement seen in that time after the bound fails the screen. One later than that is not
 *  seen by this measurement; a press that then misses the bar is still said to be the instrument's miss (see pull). */
const SETTLE_WATCH_MS = 2 * SETTLE_BOUND_MS;

async function ribbonOf(shot, summary = "Booking time") {
  const { api, page } = shot;
  // The Diary's live channel has no stand-in: the planner goes on without it, as on a poor line, so its refusal is taken off
  // the list of things nobody was told about.
  const refuse = api.refuse.bind(api);
  const diaryLine = (what) => what.method === "SOCKET" && what.path.endsWith("/ws/diary");
  api.unknown = api.unknown.filter((one) => !diaryLine(one));
  api.refuse = (what) => { if (!diaryLine(what)) refuse(what); };
  await page.evaluate(WATCH);
  await page.getByText(summary, { exact: true }).click();
  const ribbon = page.getByTestId("when-ribbon");
  const strip = ribbon.getByTestId("when-ribbon-strip");
  const bar = ribbon.getByTestId("when-ribbon-ingot");
  await bar.waitFor({ state: "visible", timeout: 30000 });
  await ribbon.getByText("Refreshing event times…").waitFor({ state: "detached", timeout: 30000 });
  await page.evaluate(LISTEN);
  // The fold is a <details>: shut, it is as narrow as its summary, and the ribbon inside has measured its strip at that
  // width (76 px). For a few milliseconds after the fold opens the bar is still drawn at that scale (34 px wide, far left),
  // and visible, until the strip's real width is reported and the bar is drawn again. A box read in that moment is pressed
  // where no bar stands (the first screen of run 50686705585). Nothing is read or pressed until the bar has
  // stood still for twelve painted frames.
  await atRest(page);
  // And how long that took is measured and bounded, so that this wait cannot hide a settle that became slower: the bar is
  // watched until twice the bound has passed since the click, and then until it has stood still again.
  await page.waitForFunction((watch) => window.__ribbon.opened !== null && performance.now() - window.__ribbon.opened >= watch, SETTLE_WATCH_MS, { timeout: 30000 });
  await atRest(page);
  const opened = await page.evaluate(() => {
    const { frames, opened: at } = window.__ribbon;
    const after = frames.filter((one) => at !== null && one.ms >= at);
    const drawn = after.filter((one) => one.left !== null);
    let settled = drawn[0] ?? null;
    let moves = 0;
    after.forEach((one, index) => {
      const was = after[index - 1];
      if (index === 0 || one.left === null) return;
      if (was.left === null || Math.abs(one.left - was.left) >= 0.01 || Math.abs(one.right - was.right) >= 0.01) { settled = one; moves += 1; }
    });
    const short = (value) => Math.round(value * 10) / 10;
    const before = frames.filter((one) => at !== null && one.ms < at).at(-1) ?? null;
    return {
      clicked: at !== null, framesBefore: frames.filter((one) => at !== null && one.ms < at).length, beforeLeft: before?.left === null || before === null ? null : short(before.left),
      firstFrameMs: after[0] === undefined ? null : short(after[0].ms - at), firstLeft: drawn[0] === undefined ? null : short(drawn[0].left), firstWidth: drawn[0] === undefined ? null : short(drawn[0].right - drawn[0].left),
      settledMs: settled === null ? null : short(settled.ms - at), moves, restLeft: drawn.at(-1) === undefined ? null : short(drawn.at(-1).left), framesWatched: after.length, watchedMs: after.at(-1) === undefined ? null : short(after.at(-1).ms - at),
    };
  });
  return { page, ribbon, strip, bar, question: ribbon.getByTestId("when-ribbon-confirm"), opened };
}

/** Where the bar stands now: its left and right edges from the strip's inner left edge, and the two parts its left is made of. */
const standing = (strip) => strip.evaluate((node) => {
  const bar = node.querySelector("[data-testid=when-ribbon-ingot]");
  const inner = node.getBoundingClientRect().left + node.clientLeft;
  const box = bar.getBoundingClientRect();
  const short = (value) => Math.round(value * 10) / 10;
  return { left: short(box.left - inner), right: short(box.right - inner), styleLeft: short(Number.parseFloat(bar.style.left)), offset: bar.style.transform === "" ? 0 : short(Number.parseFloat(bar.style.transform.slice(11))), says: node.querySelector(".when-ribbon__ingot-time").textContent, stripWidth: node.clientWidth };
});

/** Takes one end of the bar, or its middle, pulls it along and does not let go. */
async function pull(page, handle, travelPx) {
  const box = await handle.boundingBox();
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  // A press that did not land on what it meant to take is the instrument's miss, and is said to be: never "no question".
  const took = await handle.evaluate((node) => window.__ribbon.pressed instanceof Node && node.contains(window.__ribbon.pressed));
  if (!took) {
    const on = await page.evaluate(() => { const at = window.__ribbon.pressed; return at instanceof Element ? `${at.tagName.toLowerCase()}.${String(at.className).trim().split(/\s+/u).join(".")}` : String(at); });
    throw new Error(`INSTRUMENT: the press at ${String(Math.round(x))}, ${String(Math.round(y))} landed on ${on}, not on what it meant to take`);
  }
  await page.mouse.move(x + travelPx / 2, y, { steps: 6 });
  await page.mouse.move(x + travelPx, y, { steps: 6 });
}

/** Waits until the bar has been drawn, and not moved, for twelve frames. */
const atRest = (page) => page.waitForFunction(() => {
  const last = window.__ribbon.frames.slice(-12);
  return last.length === 12 && last.every((one) => one.left !== null && Math.abs(one.left - last[0].left) < 0.01 && Math.abs(one.right - last[0].right) < 0.01);
}, null, { timeout: 60000 });

/** The path of the bar's left edge over the frames painted since `from`: how far it strayed outside the stretch between its
 *  first and last place, and its longest step between two frames painted one after the other, with the time between them. */
async function pathSince(page, from, until = Infinity) {
  const frames = await page.evaluate(({ since, to }) => window.__ribbon.frames.filter((one) => one.ms >= since && one.ms <= to && one.left !== null), { since: from, to: until });
  if (frames.length < 2) return { frames: frames.length };
  const lefts = frames.map((one) => one.left);
  const [first, last] = [lefts[0], lefts[lefts.length - 1]];
  let longest = { px: 0, ms: 0 };
  frames.forEach((one, index) => { if (index > 0 && Math.abs(one.left - lefts[index - 1]) > Math.abs(longest.px)) longest = { px: one.left - lefts[index - 1], ms: one.ms - frames[index - 1].ms, from: lefts[index - 1] }; });
  return {
    frames: frames.length, first: round(first), last: round(last), leftmost: round(Math.min(...lefts)), rightmost: round(Math.max(...lefts)),
    longestStep: `${String(round(longest.px))} px in ${String(Math.round(longest.ms))} ms${longest.from === undefined ? "" : ` from ${String(round(longest.from))}`}`,
    path: frames.filter((one, index) => index === 0 || Math.abs(one.left - lefts[index - 1]) > 0.05).slice(0, 40).map((one) => `${String(Math.round(one.ms - from))}:${String(round(one.left))}${one.asked ? "?" : ""}`).join(" "),
  };
}
const now = (page) => page.evaluate(() => performance.now());

/** What a screen reader is given, as the browser's own accessibility tree has it: the control that has the keys, the name of
 *  the alert dialog it stands in, every control the keys went to since the last reading, and every word the live region was
 *  given since then. No screen reader is run. */
async function given(page) {
  const session = await page.context().newCDPSession(page);
  const { result } = await session.send("Runtime.evaluate", { expression: "document.activeElement" });
  const { nodes } = await session.send("Accessibility.getPartialAXTree", { objectId: result.objectId, fetchRelatives: false });
  const { nodes: around } = await session.send("Accessibility.getPartialAXTree", { objectId: result.objectId, fetchRelatives: true });
  await session.detach();
  const focused = nodes[0];
  const byId = new Map(around.map((node) => [node.nodeId, node]));
  let question = null;
  const start = around.find((node) => node.nodeId === focused?.nodeId) ?? around.find((node) => focused?.backendDOMNodeId !== undefined && node.backendDOMNodeId === focused.backendDOMNodeId);
  for (let at = start; at !== undefined; at = byId.get(at.parentId)) {
    if (at.role?.value === "alertdialog") { question = String(at.name?.value ?? ""); break; }
  }
  const { words, keys } = await page.evaluate(() => ({ words: window.__ribbon.words.splice(0), keys: window.__ribbon.keys.splice(0) }));
  return { focusOn: focused?.role?.value === undefined ? "nothing" : `${focused.role.value} "${String(focused.name?.value ?? "").slice(0, 60)}"`, inQuestion: question, keysWent: keys, liveRegion: words };
}
/** The live region was given no words: at most it was emptied. */
const noWords = (words) => words.every((one) => one === "");

await photograph(async (session) => {
  const objects = roundsOfTen(8, PLAN);
  const path = `/plan/${PLAN}?eventId=${EVENT}`;
  const screen = { viewport: [1366, 641], objects, path };
  const open = (more, work, summary) => session.open({ ...screen, ...more }, async (shot) => {
    const wrong = [];
    // Every line is printed whatever it says; what is not as it should be fails the screen at its end.
    const must = (what, right) => { if (!right) wrong.push(what); };
    const say = (what, facts) => { session.say(`  ${more.name} | ${what}: ${JSON.stringify(facts)}`); };
    const r = await ribbonOf(shot, summary);
    // On every side, not only after: a settle past the bound fails the screen, whichever code was built.
    say(`opened: the bar stood still (bound ${String(SETTLE_BOUND_MS)} ms)`, r.opened);
    if (!r.opened.clicked || r.opened.settledMs === null || r.opened.settledMs > SETTLE_BOUND_MS) {
      throw new Error(`SETTLE: the bar stood still ${String(r.opened.settledMs)} ms after its fold was opened, past the bound of ${String(SETTLE_BOUND_MS)} ms`);
    }
    await work(shot, r, must, say);
    for (const one of wrong) session.say(`  ${more.name} | NOT SO: ${one}`);
    if (wrong.length > 0 && session.label === "after") throw new Error(`${String(wrong.length)} things are not so: ${wrong.join("; ")}`.slice(0, 500));
  });
  const near = (got, wanted, within = 0.7) => Math.abs(got - wanted) <= within;

  /** Pulls the bar by `hours`, lets it go, and says where it stands and how it got there once the question is up. */
  const askByHand = async (r, must, say, what, hours, askedHours = hours) => {
    const { page, strip, bar, question } = r;
    const rest = await standing(strip);
    const hour = rest.stripWidth / 24;
    await pull(page, bar, hours * hour);
    const held = await standing(strip);
    const from = await now(page);
    await page.mouse.up();
    // Should no question come, where the bar stands and what the live region said are printed before the screen fails.
    await question.waitFor({ state: "visible", timeout: 30000 }).catch(async (error) => {
      say(`${what}: no question came`, { atRest: rest.left, inTheHand: held.left, now: await standing(strip), words: await page.evaluate(() => window.__ribbon.words.slice(-6)), path: await pathSince(page, from) });
      throw error;
    });
    await atRest(page);
    const asked = await standing(strip);
    const way = await pathSince(page, from);
    const wanted = round(rest.left + askedHours * hour);
    say(what, { atRest: rest.left, pulledPx: round(hours * hour), inTheHand: held.left, askedHoursStandAt: wanted, whileAsked: asked.left, madeOf: `${String(asked.styleLeft)} + ${String(asked.offset)}`, says: asked.says, ...way });
    must(`${what}: the bar stands where the asked hours are`, near(asked.left, wanted) && near(asked.right - asked.left, rest.right - rest.left));
    const low = Math.min(held.left, wanted) - 12;
    const high = Math.max(held.left, wanted) + 12;
    must(`${what}: between the hand and the asked place the bar never leaves their neighbourhood`, way.leftmost >= low && way.rightmost <= high);
    return { rest, hour, asked, wanted };
  };
  const answer = async (r, must, say, what, button, from, to) => {
    const { page, ribbon, strip } = r;
    await page.waitForTimeout(700); // the line takes no press of a pointer in its first half second
    const began = await now(page);
    await ribbon.getByRole("button", { name: button, exact: true }).click();
    await r.question.waitFor({ state: "detached", timeout: 20000 });
    await page.mouse.move(683, 20);
    await page.waitForTimeout(300);
    await atRest(page);
    const way = await pathSince(page, began);
    const stands = await standing(strip);
    say(what, { from: round(from), shouldEndAt: round(to), standsAt: stands.left, madeOf: `${String(stands.styleLeft)} + ${String(stands.offset)}`, says: stands.says, ...way });
    must(`${what}: the bar ends where it should`, near(stands.left, to) && stands.offset === 0);
    must(`${what}: the bar starts from where it stood and takes no path outside`, near(way.first, from, 1.5) && way.leftmost >= Math.min(from, to) - 14 && way.rightmost <= Math.max(from, to) + 14);
  };

  const moved = later(AFTERNOON, 3);
  await open({ name: "pulled-by-staff", answers: forStaff({ moved }) }, async (shot, r, must, say) => {
    const first = await askByHand(r, must, say, "pulled 3 hours along", 3);
    await shot.page.mouse.move(683, 20);
    await shot.take("question-open", { panel: r.ribbon, facts: { rest: first.rest.left, bar: await standing(r.strip), question: (await r.question.innerText()).replace(/\s+/gu, " ") } });
    await answer(r, must, say, "\"Leave it\"", "Leave it", first.asked.left, first.rest.left);
    await shot.take("after-leave-it", { panel: r.ribbon, facts: await standing(r.strip) });
    const second = await askByHand(r, must, say, "the same pull again", 3);
    must("the same pull twice stands at the same place", near(first.asked.left, second.asked.left, 0.2));
    await answer(r, must, say, "\"Move it\"", "Move it", second.asked.left, second.wanted);
    await r.ribbon.getByText("Moved to 16:00 – 20:00.", { exact: false }).waitFor({ state: "visible", timeout: 20000 });
    await r.ribbon.getByText("Refreshing event times…").waitFor({ state: "detached", timeout: 30000 });
    await atRest(r.page);
    const told = await standing(r.strip);
    say("once the Diary has answered", told);
    must("the bar stays there once the Diary has answered", near(told.left, second.wanted) && told.offset === 0);
    await shot.take("after-move-it", { panel: r.ribbon, facts: told });
  });

  await open({ name: "bounced-off-a-wall", answers: forStaff({}) }, async (shot, r, must, say) => {
    // The breakfast ends at 10:00: pulled five hours back, the bar stops three hours back, against it.
    const bounced = await askByHand(r, must, say, "pulled 5 hours back, stopped at 10:00", -5, -3);
    await shot.page.mouse.move(683, 20);
    await shot.take("question-at-the-wall", { panel: r.ribbon, facts: await standing(r.strip) });
    await answer(r, must, say, "\"Leave it\" at the wall", "Leave it", bounced.asked.left, bounced.rest.left);
  });

  await open({ name: "less-motion", answers: forStaff({}) }, async (shot, r, must, say) => {
    await shot.page.emulateMedia({ reducedMotion: "reduce" });
    const asked = await askByHand(r, must, say, "pulled 3 hours along with less motion", 3);
    await answer(r, must, say, "\"Leave it\" with less motion", "Leave it", asked.asked.left, asked.rest.left);
    await askByHand(r, must, say, "the same pull again with less motion", 3);
  });

  await open({ name: "pulled-by-a-client", as: "client", answers: forClient() }, async (shot, r, must, say) => {
    const asked = await askByHand(r, must, say, "a client pulls 2 hours along", 2);
    await shot.page.mouse.move(683, 20);
    await shot.take("question-of-a-client", { panel: r.ribbon, facts: { bar: await standing(r.strip), question: (await r.question.innerText()).replace(/\s+/gu, " ") } });
    await answer(r, must, say, "a client's \"Leave it\"", "Leave it", asked.asked.left, asked.rest.left);
  }, "Your time");

  await open({ name: "an-end-pulled", answers: forStaff({}) }, async (_shot, r, must, say) => {
    const { page, ribbon, strip, question } = r;
    const rest = await standing(strip);
    const hour = rest.stripWidth / 24;
    for (const [end, hours] of [["start", -1], ["end", 2]]) {
      await pull(page, ribbon.getByTestId(`when-ribbon-handle-${end}`), hours * hour);
      await page.mouse.up();
      await question.waitFor({ state: "visible", timeout: 20000 });
      await page.mouse.move(683, 20);
      const asked = await standing(strip);
      say(`its ${end} pulled ${String(hours)} hours`, { rest, asked });
      must(`its ${end} pulled: both edges stand at the asked hours`, near(asked.left, rest.left + (end === "start" ? hours * hour : 0)) && near(asked.right, rest.right + (end === "end" ? hours * hour : 0)) && asked.offset === 0);
      await page.waitForTimeout(700);
      await ribbon.getByRole("button", { name: "Leave it", exact: true }).click();
      await question.waitFor({ state: "detached", timeout: 20000 });
      await page.mouse.move(683, 20);
      await atRest(page);
      const left = await standing(strip);
      must(`its ${end} pulled, then "Leave it": both edges are back`, near(left.left, rest.left) && near(left.right, rest.right) && left.offset === 0);
    }
  });

  await open({ name: "a-window-made-narrower", answers: forStaff({}) }, async (shot, r, must, say) => {
    const { page, strip } = r;
    await askByHand(r, must, say, "pulled 3 hours along, the window then to be made narrower", 3);
    await page.setViewportSize({ width: 1280, height: 641 });
    await page.waitForTimeout(500);
    await atRest(page);
    const stands = await standing(strip);
    const wanted = round(16 * stands.stripWidth / 24);
    say("the window made 1280 wide with the question open", { ...stands, askedHoursStandAt: wanted });
    must("the bar stands at the asked hours on the new scale", near(stands.left, wanted) && stands.offset === 0);
    await shot.page.setViewportSize({ width: 1366, height: 641 });
  });

  // No question: a provisional booking let go is moved at once.
  await open({ name: "a-drop-that-asks-nothing", answers: forStaff({ kind: "hold", moved }) }, async (_shot, r, must, say) => {
    const { page, ribbon, strip, bar } = r;
    const rest = await standing(strip);
    const hour = rest.stripWidth / 24;
    await pull(page, bar, 3 * hour);
    const held = await standing(strip);
    const from = await now(page);
    await page.mouse.up();
    await ribbon.getByText("Moved to 16:00 – 20:00.", { exact: false }).waitFor({ state: "visible", timeout: 30000 });
    await atRest(page);
    const stands = await standing(strip);
    const way = await pathSince(page, from);
    say("a provisional booking pulled 3 hours along and let go", { atRest: rest.left, inTheHand: held.left, standsAt: stands.left, ...way });
    must("it stands at its new hours", near(stands.left, rest.left + 3 * hour) && stands.offset === 0);
    must("it went there from the hand, never by way of where it began", way.leftmost >= held.left - 12);
  });

  // The bar taken again by the hand while it settles: pulled two hours and a little under half a quarter more, let go, and
  // pressed again two frames later where the hand is, then pulled half an hour on. It must be taken where it stands, follow
  // the hand from there, and land, or ask, at two hours and a half (15:30): what the person aimed at.
  const AIMED = later(AFTERNOON, 2.5);
  const takeAgain = async (shot, r, must, say, what) => {
    const { page, strip, bar } = r;
    const sent = [];
    page.on("request", (request) => {
      if (request.method() === "PATCH" && new URL(request.url()).pathname.startsWith("/bookings/")) {
        const body = request.postDataJSON();
        sent.push({ startsAt: body?.startsAt ?? null, endsAt: body?.endsAt ?? null });
      }
    });
    const rest = await standing(strip);
    const hour = rest.stripWidth / 24;
    const quarter = hour / 4;
    const pullPx = 2 * hour + 0.45 * quarter;
    const box = await bar.boundingBox();
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await pull(page, bar, pullPx);
    const held = await standing(strip);
    const from = await now(page);
    await page.mouse.up();
    await page.evaluate(() => new Promise((wake) => { requestAnimationFrame(() => { requestAnimationFrame(wake); }); }));
    // Pressed again where the bar is drawn now, as a person would: under the hand, unless the bar has left it.
    const now2 = await bar.boundingBox();
    const [x2, y2] = [now2.x + now2.width / 2, now2.y + now2.height / 2];
    await page.mouse.move(x2, y2);
    const caught = await standing(strip);
    const pressedAt = await now(page);
    await page.mouse.down();
    // The press must land on the bar while it is still settling; otherwise nothing is measured, and it is the instrument's miss.
    const took = await bar.evaluate((node) => window.__ribbon.pressed instanceof Node && node.contains(window.__ribbon.pressed));
    const settling = await page.evaluate(({ since, at }) => {
      const frames = window.__ribbon.frames.filter((one) => one.left !== null && one.ms >= since && one.ms <= at);
      const [a, b] = frames.slice(-2);
      return { frames: frames.length, moving: a !== undefined && b !== undefined && Math.abs(a.left - b.left) >= 0.01, asked: frames.at(-1)?.asked ?? false };
    }, { since: from, at: pressedAt });
    if (!took || !settling.moving || settling.asked || sent.length > 0) {
      throw new Error(`INSTRUMENT: the second press did not take the bar while it settled (took ${String(took)}, ${JSON.stringify(settling)}, sent ${String(sent.length)}); nothing is measured`);
    }
    await page.evaluate(() => new Promise((wake) => { requestAnimationFrame(() => { requestAnimationFrame(wake); }); }));
    const atPress = await standing(strip);
    await page.mouse.move(x2 + 2 * quarter, y2, { steps: 6 });
    const moved = await standing(strip);
    await page.mouse.up();
    const wanted = round(rest.left + 2.5 * hour);
    say(`${what}: taken again`, { atRest: rest.left, letGoAt: held.left, handLetGoAtX: round(x + pullPx), pressedAgainAtX: round(x2), caughtAt: caught.left, settlingAtThePress: settling, twoFramesAfterThePress: atPress.left, madeOf: `${String(atPress.styleLeft)} + ${String(atPress.offset)}`, afterHalfAnHourMore: moved.left, aimedAt: wanted });
    // The spring may carry it a fraction of a pixel between the reading and the press: measured, it moved 0.0 px.
    must(`${what}: at the second press the bar stays where it stood (it moved ${String(round(atPress.left - caught.left))} px)`, Math.abs(atPress.left - caught.left) <= 1.5);
    must(`${what}: it follows the hand from there`, near(moved.left, atPress.left + 2 * quarter, 1.5));
    return { rest, hour, from, held, wanted, sent, firstLanding: round(rest.left + 2 * hour), moved };
  };
  /** Until the ribbon has sent a move: the moment it did. */
  const untilSent = async (page, sent) => {
    for (let waited = 0; sent.length === 0; waited += 100) {
      if (waited > 30000) throw new Error("no move was sent within 30 s");
      await page.waitForTimeout(100);
    }
    return now(page);
  };
  // Every frame from the first let-go until `until` (the moment the move is told, before the calendar is read again), and
  // where the last of them drew the bar. The bounds are the evidence's, with a pixel and a half to spare: the bar never goes
  // back past the hours its first drop was landing on, nor on past where the hand had it, and no step between two painted
  // frames is longer than the hand's own steps here (2.6 px) and the spring's (under 3.5 px) allow.
  const pathMust = async (r, must, say, what, taken, to, until = Infinity) => {
    const way = await pathSince(r.page, taken.from, until);
    const last = way.last;
    say(`${what}: every frame from the first let-go`, way);
    must(`${what}: it ends where the hand aimed it (${String(last)})`, near(last, to));
    must(`${what}: in no frame is it drawn back past its first landing (${String(taken.firstLanding)}), or on past the hand (${String(taken.moved.left)})`, way.leftmost >= taken.firstLanding - 1.5 && way.rightmost <= Math.max(taken.moved.left, to) + 1.5);
    must(`${what}: in no frame does it jump (${String(way.longestStep)})`, Math.abs(Number.parseFloat(String(way.longestStep))) < 5);
  };

  await open({ name: "taken-again-provisional", answers: forStaff({ kind: "hold", moved: AIMED }) }, async (shot, r, must, say) => {
    const taken = await takeAgain(shot, r, must, say, "a provisional booking");
    // Judged by what is sent and by every frame until then: the stand-in answers every side's move with 15:30, so what
    // the ribbon says after the answer is not evidence on the sides that send another time.
    const sentAt = await untilSent(r.page, taken.sent);
    await pathMust(r, must, say, "a provisional booking", taken, taken.wanted, sentAt);
    await r.page.waitForTimeout(500);
    const notice = (await r.ribbon.locator(".when-ribbon__notice").allInnerTexts()).join(" | ").replace(/\s+/gu, " ");
    say("a provisional booking: sent", { sent: taken.sent, notice });
    must("a provisional booking: one move is sent, to 15:30 – 19:30", JSON.stringify(taken.sent) === JSON.stringify([{ startsAt: AIMED[0], endsAt: AIMED[1] }]));
    await shot.page.mouse.move(683, 20);
    await shot.take("taken-again-provisional", { panel: r.ribbon, facts: { sent: taken.sent, bar: await standing(r.strip) } });
  });

  await open({ name: "taken-again-confirmed", answers: forStaff({ moved: AIMED }) }, async (shot, r, must, say) => {
    const taken = await takeAgain(shot, r, must, say, "a confirmed booking");
    await r.question.waitFor({ state: "visible", timeout: 30000 });
    const asked = (await r.question.innerText()).replace(/\s+/gu, " ");
    await atRest(r.page);
    await pathMust(r, must, say, "a confirmed booking", taken, taken.wanted);
    const stands = await standing(r.strip);
    must("a confirmed booking: while it asks, the bar stands at the asked hours, with no offset", near(stands.left, taken.wanted) && stands.offset === 0);
    say("a confirmed booking: asked", { asked, sentBeforeTheAnswer: [...taken.sent] });
    must("a confirmed booking: it asks about 15:30 – 19:30, and sends nothing before the answer", asked.includes("Move the confirmed booking to 15:30 – 19:30?") && taken.sent.length === 0);
    await shot.page.mouse.move(683, 20);
    await shot.take("taken-again-confirmed", { panel: r.ribbon, facts: { asked, bar: await standing(r.strip) } });
    await shot.page.waitForTimeout(700); // the line takes no press of a pointer in its first half second
    await r.ribbon.getByRole("button", { name: "Move it", exact: true }).click();
    await untilSent(shot.page, taken.sent);
    await shot.page.waitForTimeout(500);
    say("a confirmed booking: sent on \"Move it\"", taken.sent);
    must("a confirmed booking: \"Move it\" sends one move, to 15:30 – 19:30", JSON.stringify(taken.sent) === JSON.stringify([{ startsAt: AIMED[0], endsAt: AIMED[1] }]));
  });

  // An hour held from the keys, and then the bar taken by the hand where it is drawn: two hours on with the arrows (eight
  // quarter hours, 15:00), pressed where the bar is drawn, and pulled half an hour on. It must be taken where it is drawn,
  // follow the hand from there, and land, or ask, at 15:30: what the person aimed at.
  const holdThenTake = async (shot, r, must, say, what) => {
    const { page, strip, bar } = r;
    const sent = [];
    page.on("request", (request) => {
      if (request.method() === "PATCH" && new URL(request.url()).pathname.startsWith("/bookings/")) {
        const body = request.postDataJSON();
        sent.push({ startsAt: body?.startsAt ?? null, endsAt: body?.endsAt ?? null });
      }
    });
    const rest = await standing(strip);
    const hour = rest.stripWidth / 24;
    const quarter = hour / 4;
    await bar.focus();
    for (let step = 0; step < 8; step += 1) await page.keyboard.press("ArrowRight");
    await atRest(page);
    const held = await standing(strip);
    const words = await given(page);
    say(`${what}: two hours held from the keys`, { atRest: rest.left, held: held.left, says: held.says, liveRegion: words.liveRegion.slice(-1) });
    must(`${what}: the hold is drawn two hours on`, near(held.left, rest.left + 2 * hour) && held.offset === 0);
    const box = await bar.boundingBox();
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await page.mouse.move(x, y);
    const from = await now(page);
    await page.mouse.down();
    const took = await bar.evaluate((node) => window.__ribbon.pressed instanceof Node && node.contains(window.__ribbon.pressed));
    if (!took) throw new Error("INSTRUMENT: the press did not land on the bar held from the keys; nothing is measured");
    await page.evaluate(() => new Promise((wake) => { requestAnimationFrame(() => { requestAnimationFrame(wake); }); }));
    const atPress = await standing(strip);
    await page.mouse.move(x + 2 * quarter, y, { steps: 6 });
    const moved = await standing(strip);
    await page.mouse.up();
    const wanted = round(rest.left + 2.5 * hour);
    say(`${what}: taken by the hand`, { held: held.left, twoFramesAfterThePress: atPress.left, madeOf: `${String(atPress.styleLeft)} + ${String(atPress.offset)}`, afterHalfAnHourMore: moved.left, aimedAt: wanted });
    must(`${what}: at the press the bar stays where it is drawn (it moved ${String(round(atPress.left - held.left))} px)`, Math.abs(atPress.left - held.left) <= 1.5);
    must(`${what}: it follows the hand from there`, near(moved.left, held.left + 2 * quarter, 1.5));
    return { rest, hour, from, held, wanted, sent, firstLanding: held.left, moved };
  };

  await open({ name: "held-then-taken-provisional", answers: forStaff({ kind: "hold", moved: AIMED }) }, async (shot, r, must, say) => {
    const taken = await holdThenTake(shot, r, must, say, "a provisional booking");
    const sentAt = await untilSent(r.page, taken.sent);
    await pathMust(r, must, say, "a provisional booking held from the keys", taken, taken.wanted, sentAt);
    await r.page.waitForTimeout(500);
    say("a provisional booking held from the keys: sent", { sent: taken.sent });
    must("a provisional booking held from the keys: one move is sent, to 15:30 – 19:30", JSON.stringify(taken.sent) === JSON.stringify([{ startsAt: AIMED[0], endsAt: AIMED[1] }]));
    await shot.page.mouse.move(683, 20);
    await shot.take("held-then-taken-provisional", { panel: r.ribbon, facts: { sent: taken.sent, bar: await standing(r.strip) } });
  });

  await open({ name: "held-then-taken-confirmed", answers: forStaff({ moved: AIMED }) }, async (shot, r, must, say) => {
    const taken = await holdThenTake(shot, r, must, say, "a confirmed booking");
    await r.question.waitFor({ state: "visible", timeout: 30000 });
    const asked = (await r.question.innerText()).replace(/\s+/gu, " ");
    await atRest(r.page);
    await pathMust(r, must, say, "a confirmed booking held from the keys", taken, taken.wanted);
    const stands = await standing(r.strip);
    say("a confirmed booking held from the keys: asked", { asked, sentBeforeTheAnswer: [...taken.sent], bar: stands });
    must("a confirmed booking held from the keys: it asks about 15:30 – 19:30, standing there, and sends nothing before the answer", asked.includes("Move the confirmed booking to 15:30 – 19:30?") && near(stands.left, taken.wanted) && stands.offset === 0 && taken.sent.length === 0);
    await shot.page.mouse.move(683, 20);
    await shot.take("held-then-taken-confirmed", { panel: r.ribbon, facts: { asked, bar: stands } });
    await shot.page.waitForTimeout(700); // the line takes no press of a pointer in its first half second
    await r.ribbon.getByRole("button", { name: "Move it", exact: true }).click();
    await untilSent(shot.page, taken.sent);
    await shot.page.waitForTimeout(500);
    say("a confirmed booking held from the keys: sent on \"Move it\"", taken.sent);
    must("a confirmed booking held from the keys: \"Move it\" sends one move, to 15:30 – 19:30", JSON.stringify(taken.sent) === JSON.stringify([{ startsAt: AIMED[0], endsAt: AIMED[1] }]));
  });

  // The line that asks for Doors, opened from Live's marker by the keys, and asked again from the marker while it stands
  // (Tab back to the marker, and Enter again, with the same draft): the keys must go into it again, and once it has gone
  // nothing of it may be given again.
  const DOORS_FIRST = "Set Doors first. Live ends the guests' arrival, which starts at Doors.";
  const doorsAskedAgain = async (r, must, say) => {
    const { page, ribbon } = r;
    const live = ribbon.getByTestId("when-ribbon-grip-live");
    const onLive = () => live.evaluate((node) => node === document.activeElement);
    await live.focus();
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("Enter");
    await ribbon.getByTestId("when-ribbon-doors").waitFor({ state: "visible", timeout: 20000 });
    await page.waitForTimeout(300);
    const first = await given(page);
    say("Live a quarter earlier, and Enter", first);
    must("the line takes the keys on \"Leave it\", named", first.focusOn === "button \"Leave it\"" && first.inQuestion === DOORS_FIRST);
    let tabs = 0;
    for (; tabs < 16 && !(await onLive()); tabs += 1) await page.keyboard.press("Tab");
    say("Tab back to Live's marker", { tabs, ...await given(page) });
    if (!(await onLive())) throw new Error("INSTRUMENT: Tab did not reach Live's marker");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(300);
    const again = await given(page);
    say("Enter again on Live's marker, the line standing", again);
    must("asked again, the line takes the keys again on \"Leave it\", and the live region is given no words", again.focusOn === "button \"Leave it\"" && again.inQuestion === DOORS_FIRST && JSON.stringify(again.keysWent) === JSON.stringify(["Leave it"]) && noWords(again.liveRegion));
    return { live, onLive };
  };

  await open({ name: "doors-asked-again-then-escape", answers: forStaff({}) }, async (shot, r, must, say) => {
    const { page, ribbon } = r;
    await doorsAskedAgain(r, must, say);
    await page.keyboard.press("Escape");
    await ribbon.getByTestId("when-ribbon-doors").waitFor({ state: "detached", timeout: 20000 });
    await page.waitForTimeout(300);
    const after = await given(page);
    say("Escape", after);
    must("once the line has gone nothing of it is given", after.liveRegion.every((one) => !one.includes(DOORS_FIRST)));
    await shot.take("doors-asked-again-then-escape", { panel: ribbon, facts: { ...after } });
  });

  await open({ name: "doors-asked-again-then-an-arrow", answers: forStaff({}) }, async (shot, r, must, say) => {
    const { page, ribbon } = r;
    const { onLive } = await doorsAskedAgain(r, must, say);
    let tabs = 0;
    for (; tabs < 16 && !(await onLive()); tabs += 1) await page.keyboard.press("Tab");
    say("to Live's marker", { tabs, ...await given(page) });
    if (!(await onLive())) throw new Error("INSTRUMENT: Tab did not reach Live's marker");
    await page.keyboard.press("ArrowRight");
    await ribbon.getByTestId("when-ribbon-doors").waitFor({ state: "detached", timeout: 20000 });
    await page.waitForTimeout(300);
    const after = await given(page);
    say("ArrowRight on Live's marker", after);
    must("the arrow gives Live's new time alone", after.liveRegion.length >= 1 && /^Live [0-9]{2}:[0-9]{2}$/u.test(after.liveRegion.at(-1) ?? "") && after.liveRegion.every((one) => !one.includes(DOORS_FIRST)));
    await shot.take("doors-asked-again-then-an-arrow", { panel: ribbon, facts: { ...after } });
    await page.keyboard.press("Escape");
  });

  await open({ name: "undo-from-the-keys", answers: forStaff({ kind: "hold", moved: later(AFTERNOON, 1), thenKind: "ink" }) }, async (shot, r, must, say) => {
    const { page, ribbon, strip, bar, question } = r;
    await bar.focus();
    for (let step = 0; step < 4; step += 1) await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Enter");
    // The Diary takes the move; the read after it shows a colleague has confirmed the time meanwhile.
    await ribbon.getByText("Moved to 14:00 – 18:00.", { exact: false }).waitFor({ state: "visible", timeout: 20000 });
    await ribbon.getByText("Refreshing event times…").waitFor({ state: "detached", timeout: 30000 });
    const undo = ribbon.getByRole("button", { name: "Undo", exact: true });
    for (let step = 0; step < 12 && !(await undo.evaluate((node) => node === document.activeElement)); step += 1) await page.keyboard.press("Shift+Tab");
    say("before Undo", await given(page));
    await page.keyboard.press("Enter");
    await question.waitFor({ state: "visible", timeout: 20000 });
    await page.waitForTimeout(300); // anything the live region is given after the question opens is read too
    const asked = await given(page);
    say("Undo pressed with Enter", { ...asked, bar: await standing(strip) });
    must("the keys are on \"Move it\", in the question named with its words", asked.focusOn === "button \"Move it\"" && asked.inQuestion === "Move the confirmed booking to 13:00 – 17:00?");
    must("the keys go straight from Undo to \"Move it\", never by way of the bar", JSON.stringify(asked.keysWent) === JSON.stringify(["Move it"]));
    must("the question is given once: the live region is given no words over the focus that names it", noWords(asked.liveRegion));
    await shot.take("undo-asks", { panel: ribbon, facts: { ...asked } });
    if (asked.focusOn !== "button \"Move it\"") return; // the keys are not in the question: nothing to walk through
    await page.keyboard.press("Tab");
    say("Tab", await given(page));
    await page.keyboard.press("Enter");
    await question.waitFor({ state: "detached", timeout: 20000 });
    say("Enter on \"Leave it\"", await given(page));
    // The same Undo again: the keys must go into it again.
    for (let step = 0; step < 12 && !(await undo.evaluate((node) => node === document.activeElement)); step += 1) await page.keyboard.press("Shift+Tab");
    say("back on Undo", await given(page));
    await page.keyboard.press("Enter");
    await question.waitFor({ state: "visible", timeout: 20000 });
    await page.waitForTimeout(300);
    const again = await given(page);
    say("the same Undo again", again);
    must("asked again, the keys go into it again, named again, and the live region is given no words", again.focusOn === "button \"Move it\"" && again.inQuestion === "Move the confirmed booking to 13:00 – 17:00?" && JSON.stringify(again.keysWent) === JSON.stringify(["Move it"]) && noWords(again.liveRegion));
    await page.keyboard.press("Escape");
    await question.waitFor({ state: "detached", timeout: 20000 });
    say("Escape", await given(page));
  });

  await open({ name: "a-typed-time", answers: forStaff({}) }, async (shot, r, must, say) => {
    const { page, ribbon, strip, question } = r;
    const field = ribbon.getByTestId("when-ribbon-entry");
    await field.click();
    await page.keyboard.type("6pm-10pm");
    say("6pm-10pm typed", await given(page));
    await page.keyboard.press("Enter");
    await question.waitFor({ state: "visible", timeout: 20000 });
    await page.waitForTimeout(300);
    const asked = await given(page);
    say("Enter", { ...asked, bar: await standing(strip) });
    must("the question is said once, by the live region, with its choices", JSON.stringify(asked.liveRegion) === JSON.stringify(["Move the confirmed booking to 18:00 – 22:00? Move it, or Leave it."]));
    must("the keys stay in the time field, in no question", asked.focusOn === "textbox \"Type a time\"" && asked.inQuestion === null && asked.keysWent.length === 0);
    await shot.take("typed-asks", { panel: ribbon, facts: { ...asked } });
    await page.keyboard.press("Shift+Tab");
    const back = await given(page);
    say("Shift+Tab", back);
    must("\"Leave it\" is one Shift+Tab back", back.focusOn === "button \"Leave it\"");
    await page.keyboard.press("Enter");
    await question.waitFor({ state: "detached", timeout: 20000 });
    say("Enter on \"Leave it\"", { ...await given(page), bar: await standing(strip) });
    // Typed again, and sent with "Set" from the keys.
    await field.click();
    await page.keyboard.type("6pm-10pm");
    await page.keyboard.press("Tab");
    say("Tab to \"Set\"", await given(page));
    await page.keyboard.press("Enter");
    await question.waitFor({ state: "visible", timeout: 20000 });
    await page.waitForTimeout(300);
    const set = await given(page);
    say("Enter on \"Set\"", set);
    must("from \"Set\" the question takes the keys, straight, in the question named with its words", set.focusOn === "button \"Move it\"" && set.inQuestion === "Move the confirmed booking to 18:00 – 22:00?" && JSON.stringify(set.keysWent) === JSON.stringify(["Move it"]));
    must("from \"Set\" the live region is given no words over the focus that names it", noWords(set.liveRegion));
  });

  // Escape pressed in the time field while a question stands: answered no, and the keys stay in the field, so the arrows
  // pressed next are the field's and move no booking.
  await open({ name: "escape-in-the-field", answers: forStaff({}) }, async (shot, r, must, say) => {
    const { page, ribbon, strip, question } = r;
    const field = ribbon.getByTestId("when-ribbon-entry");
    const rest = await standing(strip);
    await field.click();
    await page.keyboard.type("6pm-10pm");
    await page.keyboard.press("Enter");
    await question.waitFor({ state: "visible", timeout: 20000 });
    say("6pm-10pm typed, and Enter", await given(page));
    await page.keyboard.press("Escape");
    await question.waitFor({ state: "detached", timeout: 20000 });
    const after = await given(page);
    say("Escape in the field", { ...after, bar: await standing(strip) });
    must("Escape answers no and the keys stay in the time field", after.focusOn === "textbox \"Type a time\"");
    await shot.take("escape-in-the-field", { panel: ribbon, facts: { ...after } });
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowLeft");
    const arrows = await given(page);
    const stands = await standing(strip);
    say("ArrowLeft twice", { ...arrows, bar: stands });
    must("the arrows stay in the field and move no booking", arrows.focusOn === "textbox \"Type a time\"" && stands.says === rest.says && near(stands.left, rest.left));
    await shot.take("escape-in-the-field-then-arrows", { panel: ribbon, facts: { focusOn: arrows.focusOn, says: stands.says, left: stands.left } });
  });

  // The same over a question the mouse opened: the bar pulled three hours while the keys are in the time field.
  await open({ name: "escape-in-the-field-over-a-pull", answers: forStaff({}) }, async (shot, r, must, say) => {
    const { page, ribbon, strip, bar, question } = r;
    const field = ribbon.getByTestId("when-ribbon-entry");
    const rest = await standing(strip);
    await field.click();
    await pull(page, bar, 3 * (rest.stripWidth / 24));
    await page.mouse.up();
    await question.waitFor({ state: "visible", timeout: 30000 });
    await atRest(page);
    const asked = await given(page);
    say("the bar pulled 3 hours by the mouse, the keys in the time field before", { ...asked, bar: await standing(strip) });
    await page.mouse.move(683, 20);
    await page.keyboard.press("Escape");
    await question.waitFor({ state: "detached", timeout: 20000 });
    await page.waitForTimeout(300); // frames painted since Escape, so the bar is seen setting off
    await atRest(page);
    const after = await given(page);
    const stands = await standing(strip);
    say("Escape", { ...after, bar: stands });
    must("the bar is home", near(stands.left, rest.left) && stands.offset === 0);
    // Where the mouse left the keys, Escape leaves them: in the field if they stayed there, on the bar if the press took them.
    if (asked.focusOn === "textbox \"Type a time\"") must("Escape in the field leaves the keys there", after.focusOn === "textbox \"Type a time\"");
    await shot.take("escape-in-the-field-over-a-pull", { panel: ribbon, facts: { keysWhileAsked: asked.focusOn, keysAfterEscape: after.focusOn, left: stands.left } });
  });
});
