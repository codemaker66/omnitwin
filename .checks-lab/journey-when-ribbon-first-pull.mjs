// The When ribbon's first pull on a freshly opened planner, made again and again on one side: does the question about the
// move come, and when it does not, where did the press land and what had the ribbon drawn by then? Measuring only.
//
// Each plain pull is the questions journey's first screen up to its question, call for call: open the "Booking time" fold,
// wait for the bar to be visible and for no "Refreshing event times…", read the bar's box, press its middle, pull it three
// hours in two runs of six steps, let go, and wait thirty seconds for the question. A recorder put in the page before the
// fold is opened adds no call between the opening and the press: it keeps what the bar's style said with the fold shut,
// every change made to that style after, the strip's size as laid out, and every press, release and capture with where it
// landed and what the bar's box was at that moment.
//
// Then two made pulls: the bar's box read in the same task as the fold opens, before the ribbon can have measured the strip
// it is now shown in, and pressed once the ribbon has drawn itself again; and, as the control, the box read once the bar
// has stood still for twelve painted frames.
import { photograph, roundsOfTen, GRAND_HALL, PLAN, VENUE } from "./frames-lib.mjs";

const PULLS = Number(process.env.PULLS ?? "6");
const EVENT = "00000000-0000-4000-8000-00000000a0e1";
const BOOKING = "00000000-0000-4000-8000-00000000a0b1";
const MADE = "2026-12-01T09:00:00.000Z";
const HOUR = 3_600_000;
const iso = (ms) => new Date(ms).toISOString();
const at = (time) => `2027-01-16T${time}:00.000Z`;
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

/** What staff's planner reads, as on the questions journey's first screen up to its question (the Diary's answers to a
 *  move are left out: nothing here is moved). */
const forStaff = () => ({
  [`GET /events/${EVENT}/phase-graph`]: { json: { data: {
    event: { id: EVENT, venueId: VENUE.id, createdBy: null, name: "Chamber dinner", eventType: "dinner", status: "in_planning", startsAt: AFTERNOON[0], endsAt: AFTERNOON[1], guestCount: 80, clientName: null, notes: null, createdAt: MADE, updatedAt: MADE },
    phases: PHASES.map(([templateKey, name, durationMinutes], index) => ({
      id: `00000000-0000-4000-8000-00000000a1f${String(index)}`, eventId: EVENT, spaceId: null, templateKey, name, sortOrder: index, startsAt: null, durationMinutes,
      guestCount: null, opsTasksCount: 0, reviewGatesCount: 0, densityStatus: "not_checked", densityLabel: "Density not checked",
      staffConflictsStatus: "not_checked", staffConflictsLabel: "Staff conflicts not checked", notes: null, createdAt: MADE, updatedAt: MADE,
    })), scenarios: [], layoutVariants: [], configurationLinks: [], phaseLayoutSnapshots: [],
  } } },
  "GET /calendar": { json: calendar("ink", AFTERNOON) },
  "POST /venues/*/pricing/estimate": { json: { data: { lineItems: [], subtotal: 0, modifiers: [], total: 0, currency: "GBP" } } },
});

const round = (value) => Math.round(value * 10) / 10;

/** In the page, before the fold is opened: keeps what the bar and the pointer did, and adds no call of its own later. */
const RECORD = () => {
  const ribbon = document.querySelector("[data-testid=when-ribbon]");
  const details = ribbon.closest("details");
  const strip = () => ribbon.querySelector("[data-testid=when-ribbon-strip]");
  const bar = () => ribbon.querySelector("[data-testid=when-ribbon-ingot]");
  const r = (value) => Math.round(value * 10) / 10;
  const box = (element) => { const b = element.getBoundingClientRect(); return { x: r(b.left), y: r(b.top), w: r(b.width), h: r(b.height) }; };
  const describe = (element) => {
    if (!(element instanceof Element)) return String(element);
    const id = element.getAttribute("data-testid");
    const kind = typeof element.className === "string" && element.className.trim() !== "" ? `.${element.className.trim().split(/\s+/u).slice(0, 2).join(".")}` : "";
    return `${element.tagName.toLowerCase()}${id === null ? "" : `[${id}]`}${kind}`;
  };
  const first = bar();
  const rec = {
    shut: { open: details?.open ?? null, styleLeft: first?.style.left ?? null, styleWidth: first?.style.width ?? null, stripWidth: strip()?.clientWidth ?? null },
    toggleAt: null, sizes: [], styles: [], events: [], moves: 0, firstMove: null, lastMove: null,
  };
  details?.addEventListener("toggle", () => { rec.toggleAt ??= r(performance.now()); });
  new MutationObserver((list) => {
    for (const one of list) {
      const node = one.target;
      if (node instanceof HTMLElement && node.dataset.testid === "when-ribbon-ingot" && rec.styles.length < 400) {
        rec.styles.push({ ms: r(performance.now()), left: node.style.left, width: node.style.width, transform: node.style.transform, sameNode: node === first });
      }
    }
  }).observe(ribbon, { subtree: true, attributes: true, attributeFilter: ["style"] });
  const laid = strip();
  if (laid !== null) new ResizeObserver((entries) => { for (const one of entries) rec.sizes.push({ ms: r(performance.now()), width: r(one.contentRect.width) }); }).observe(laid);
  const seen = (event) => {
    const b = bar();
    return {
      type: event.type, ms: r(performance.now()), x: r(event.clientX), y: r(event.clientY), buttons: event.buttons, target: describe(event.target),
      onBar: b !== null && event.target instanceof Node && b.contains(event.target), bar: b === null ? null : box(b), barStyleLeft: b?.style.left ?? null,
      status: ribbon.querySelector("[role=status]")?.textContent?.trim().slice(0, 60) ?? null,
    };
  };
  for (const type of ["pointerdown", "pointerup", "pointercancel", "gotpointercapture", "lostpointercapture", "click"]) {
    window.addEventListener(type, (event) => {
      const one = seen(event);
      rec.events.push(one);
      if (type === "pointerdown") setTimeout(() => { one.prevented = event.defaultPrevented; }, 0);
    }, true);
  }
  // A press the ribbon takes for a drag is stopped where React hears it; one heard here, last of all, was taken by nobody.
  window.addEventListener("pointerdown", () => {
    const last = rec.events.filter((one) => one.type === "pointerdown").pop();
    if (last !== undefined) last.reachedWindow = true;
  }, false);
  window.addEventListener("pointermove", (event) => {
    rec.moves += 1;
    const one = { ms: r(performance.now()), x: r(event.clientX), buttons: event.buttons, target: describe(event.target) };
    rec.firstMove ??= one;
    rec.lastMove = one;
  }, true);
  window.__lost = rec;
};

/** The questions journey's frame watcher, unchanged: where the bar is in every frame, and the live region's words. */
const WATCH = () => {
  const ribbon = document.querySelector("[data-testid=when-ribbon]");
  const seen = { frames: [], words: [], on: true };
  const probe = document.createElement("div");
  probe.style.cssText = "position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;pointer-events:none";
  document.body.append(probe);
  const watcher = new ResizeObserver(() => {
    const strip = ribbon.querySelector("[data-testid=when-ribbon-strip]");
    const bar = ribbon.querySelector("[data-testid=when-ribbon-ingot]");
    if (strip === null || bar === null) return;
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
  const line = ribbon.querySelector(".when-ribbon__sr");
  new MutationObserver(() => { seen.words.push(line.textContent); }).observe(line, { childList: true, characterData: true, subtree: true });
  window.__ribbon = seen;
};

/** The questions journey's: where the bar stands now, from the strip's inner left edge. */
const standing = (strip) => strip.evaluate((node) => {
  const bar = node.querySelector("[data-testid=when-ribbon-ingot]");
  const inner = node.getBoundingClientRect().left + node.clientLeft;
  const box = bar.getBoundingClientRect();
  const short = (value) => Math.round(value * 10) / 10;
  return { left: short(box.left - inner), right: short(box.right - inner), styleLeft: short(Number.parseFloat(bar.style.left)), offset: bar.style.transform === "" ? 0 : short(Number.parseFloat(bar.style.transform.slice(11))), says: node.querySelector(".when-ribbon__ingot-time").textContent, stripWidth: node.clientWidth };
});
const now = (page) => page.evaluate(() => performance.now());
const atRest = (page) => page.waitForFunction(() => {
  const last = window.__ribbon.frames.slice(-12);
  return last.length === 12 && last.every((one) => Math.abs(one.left - last[0].left) < 0.01 && Math.abs(one.right - last[0].right) < 0.01);
}, null, { timeout: 60000 });

/** The Diary's live channel has no stand-in, as on the questions journey: its refusal is not counted. */
function quietDiaryLine(api) {
  const refuse = api.refuse.bind(api);
  const diaryLine = (what) => what.method === "SOCKET" && what.path.endsWith("/ws/diary");
  api.unknown = api.unknown.filter((one) => !diaryLine(one));
  api.refuse = (what) => { if (!diaryLine(what)) refuse(what); };
}

/** Presses at (x, y), pulls `travelPx` in two runs of six steps as the questions journey does, and lets go. */
async function pullFrom(page, strip, x, y, travelPx) {
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + travelPx / 2, y, { steps: 6 });
  await page.mouse.move(x + travelPx, y, { steps: 6 });
  const held = await standing(strip);
  await now(page);
  await page.mouse.up();
  return held;
}

/** What the recorder saw, measured from the opening of the fold. */
function account(rec, mark, box) {
  // The fold opens with the click on its summary: every time below is counted from that click.
  const click = rec.events.find((one) => one.type === "click" && one.ms >= mark - 1 && one.target.startsWith("summary"));
  const opened = click?.ms ?? mark;
  const since = (ms) => round(ms - opened);
  const after = rec.events.filter((one) => one.ms >= opened - 1);
  const press = after.find((one) => one.type === "pointerdown" && !one.target.startsWith("summary")) ?? null;
  const pressAt = press === null ? Infinity : press.ms;
  const release = after.find((one) => one.type === "pointerup" && one.ms > pressAt) ?? null;
  const releaseAt = release === null ? Infinity : release.ms;
  const lefts = [];
  for (const one of rec.styles.filter((s) => s.ms >= opened - 1 && s.ms <= pressAt)) {
    if (lefts.length === 0 || lefts[lefts.length - 1].left !== one.left || lefts[lefts.length - 1].width !== one.width) lefts.push({ at: since(one.ms), left: one.left, width: one.width, sameNode: one.sameNode });
  }
  const capture = after.filter((one) => one.ms >= pressAt && one.ms <= releaseAt + 50 && /pointercapture|pointercancel/u.test(one.type)).map((one) => `${one.type}@+${String(since(one.ms))}`);
  const usedBox = box === null ? null : { x: round(box.x), w: round(box.width) };
  return {
    clickSeen: click !== undefined,
    shut: rec.shut,
    toggled: rec.toggleAt === null ? null : since(rec.toggleAt),
    sizesAfterOpening: rec.sizes.filter((one) => one.ms >= opened - 1).slice(0, 6).map((one) => `${String(one.width)}@+${String(since(one.ms))}`),
    barStyleUntilPress: lefts.slice(0, 6),
    boxRead: usedBox,
    press: press === null ? null : {
      at: since(press.ms), x: press.x, onBar: press.onBar, target: press.target, barThen: press.bar, barStyleLeft: press.barStyleLeft,
      prevented: press.prevented ?? null, heardByNobody: press.reachedWindow === true, status: press.status,
      boxReadWasStale: usedBox !== null && press.bar !== null && (Math.abs(usedBox.x - press.bar.x) > 1 || Math.abs(usedBox.w - press.bar.w) > 1),
    },
    capture,
    moves: rec.moves,
    lastMove: rec.lastMove,
    release: release === null ? null : { at: since(release.ms), target: release.target, onBar: release.onBar },
  };
}

await photograph(async (session) => {
  const objects = roundsOfTen(8, PLAN);
  const path = `/plan/${PLAN}?eventId=${EVENT}`;
  const screen = { viewport: [1366, 641], objects, path };
  const tally = { pulls: 0, asked: 0, missed: 0, staleReads: 0, offBar: 0 };
  const say = (line) => session.say(line);

  for (let turn = 1; turn <= PULLS; turn += 1) {
    await session.open({ ...screen, name: `first-pull-${String(turn)}`, answers: forStaff() }, async (shot) => {
      const { api, page } = shot;
      quietDiaryLine(api);
      await page.evaluate(RECORD);
      const opened = await now(page);
      // From here on, the questions journey's own calls, in its order.
      await page.getByText("Booking time", { exact: true }).click();
      const ribbon = page.getByTestId("when-ribbon");
      const strip = ribbon.getByTestId("when-ribbon-strip");
      const bar = ribbon.getByTestId("when-ribbon-ingot");
      const question = ribbon.getByTestId("when-ribbon-confirm");
      await bar.waitFor({ state: "visible", timeout: 30000 });
      await ribbon.getByText("Refreshing event times…").waitFor({ state: "detached", timeout: 30000 });
      await page.evaluate(WATCH);
      const rest = await standing(strip);
      const hour = rest.stripWidth / 24;
      const box = await bar.boundingBox();
      const held = await pullFrom(page, strip, box.x + box.width / 2, box.y + box.height / 2, 3 * hour);
      const came = await question.waitFor({ state: "visible", timeout: 30000 }).then(() => true, () => false);
      const rec = await page.evaluate(() => window.__lost);
      const seen = account(rec, opened, box);
      const stands = await standing(strip);
      tally.pulls += 1;
      if (came) tally.asked += 1; else tally.missed += 1;
      if (seen.press?.boxReadWasStale === true) tally.staleReads += 1;
      if (seen.press !== null && !seen.press.onBar) tally.offBar += 1;
      say(`  first-pull-${String(turn)} | ${came ? "the question came" : "NO QUESTION CAME"}: ${JSON.stringify({ rest: rest.left, inTheHand: held.left, standsNow: stands.left, says: stands.says, ...seen })}`);
      if (!came) {
        await shot.take(`no-question-${String(turn)}`, { panel: ribbon, facts: { stands } });
        throw new Error(`no question came after the first pull (press ${seen.press === null ? "not seen" : seen.press.onBar ? "on the bar" : `off the bar, on ${seen.press.target}`})`);
      }
    });
  }

  // Made: the box read in the very task that opens the fold, pressed once the ribbon has drawn itself again.
  await session.open({ ...screen, name: "box-read-as-the-fold-opens", answers: forStaff() }, async (shot) => {
    const { api, page } = shot;
    quietDiaryLine(api);
    await page.evaluate(RECORD);
    const early = await page.evaluate(() => {
      const ribbon = document.querySelector("[data-testid=when-ribbon]");
      const opened = performance.now();
      ribbon.closest("details").querySelector("summary").click();
      const strip = ribbon.querySelector("[data-testid=when-ribbon-strip]");
      const b = ribbon.querySelector("[data-testid=when-ribbon-ingot]").getBoundingClientRect();
      return { opened, x: b.left, y: b.top, width: b.width, height: b.height, stripWidth: strip.clientWidth };
    });
    const ribbon = page.getByTestId("when-ribbon");
    const strip = ribbon.getByTestId("when-ribbon-strip");
    const question = ribbon.getByTestId("when-ribbon-confirm");
    // The ribbon draws the bar again at the strip's own width; the press waits for that, and a little more.
    await page.waitForFunction((since) => window.__lost.styles.some((one) => one.ms > since), early.opened, { timeout: 5000 }).catch(() => undefined);
    await page.waitForTimeout(400);
    await page.evaluate(WATCH);
    const rest = await standing(strip);
    await pullFrom(page, strip, early.x + early.width / 2, early.y + early.height / 2, 3 * (rest.stripWidth / 24));
    const came = await question.waitFor({ state: "visible", timeout: 10000 }).then(() => true, () => false);
    const seen = account(await page.evaluate(() => window.__lost), early.opened, early);
    say(`  box-read-as-the-fold-opens | ${came ? "the question came" : "no question came"}: ${JSON.stringify({ boxAsTheFoldOpened: { x: round(early.x), w: round(early.width), stripWidth: early.stripWidth }, rest: rest.left, restWidth: round(rest.right - rest.left), stripWidth: rest.stripWidth, ...seen })}`);
  });

  // The control: the box read once the bar has stood still for twelve painted frames.
  await session.open({ ...screen, name: "box-read-once-still", answers: forStaff() }, async (shot) => {
    const { api, page } = shot;
    quietDiaryLine(api);
    await page.evaluate(RECORD);
    const opened = await now(page);
    await page.getByText("Booking time", { exact: true }).click();
    const ribbon = page.getByTestId("when-ribbon");
    const strip = ribbon.getByTestId("when-ribbon-strip");
    const bar = ribbon.getByTestId("when-ribbon-ingot");
    const question = ribbon.getByTestId("when-ribbon-confirm");
    await bar.waitFor({ state: "visible", timeout: 30000 });
    await ribbon.getByText("Refreshing event times…").waitFor({ state: "detached", timeout: 30000 });
    await page.evaluate(WATCH);
    await atRest(page);
    const rest = await standing(strip);
    const box = await bar.boundingBox();
    await pullFrom(page, strip, box.x + box.width / 2, box.y + box.height / 2, 3 * (rest.stripWidth / 24));
    const came = await question.waitFor({ state: "visible", timeout: 30000 }).then(() => true, () => false);
    const seen = account(await page.evaluate(() => window.__lost), opened, box);
    say(`  box-read-once-still | ${came ? "the question came" : "NO QUESTION CAME"}: ${JSON.stringify({ rest: rest.left, ...seen })}`);
    await page.mouse.move(683, 20);
    await shot.take("control-question", { panel: ribbon, facts: { came, bar: await standing(strip) } });
    if (!came) throw new Error("no question came after a pull whose box was read once the bar stood still");
  });

  say(`${session.label}: plain first pulls ${String(tally.pulls)}, questions ${String(tally.asked)}, missed ${String(tally.missed)}; box read before the bar was drawn where it was pressed: ${String(tally.staleReads)}; pressed off the bar: ${String(tally.offBar)}`);
});
