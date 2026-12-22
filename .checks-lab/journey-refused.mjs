// The first piece put down on a new, empty plan, and a send that does not go through straight after it, as the plan's
// owner meets them: at a 1366 laptop's window with a mouse, and on a 390 by 844 phone with a finger.
//   1. The room is empty, so there is no review panel. A table is taken from the catalogue and put down: the panel
//      appears folded over the room at work, not open.
//   2. Opened, and Submit pressed: the API refuses the send, because the review had moved on elsewhere.
//   3. The same first table, but its save meets a newer layout from another tab. Submit says so and points to the save
//      notice, which is on screen beside it.
//   4. That notice put away: Submit says so without pointing to it. In 3 and 4 the stand-in has no answer for a submit,
//      so a send that went out all the same would fail the run.
//   5. The same first table, but the layout has been sent from another tab, so the lock refuses its save.
//   6. The same, saved, but the API's limit stops the send: read again, the layout is found sent from another tab.
import { photograph, PLAN } from "./frames-lib.mjs";
const { DEVICES } = await import("./planner-lib.mjs");

DEVICES["phone-390"] = { ...DEVICES.phone, viewport: { width: 390, height: 844 } };
const SIZES = [["desk", { viewport: [1366, 641] }], ["phone", { device: "phone-390" }]];

const REFUSED = "This layout has already gone to the venue, so it was not sent again. Check where it stands above.";
const LOCKED = "This layout has already gone to the venue and is locked, so it was not sent again. Your latest changes are not saved.";
/** The planner's own log of what was done, which it sends after a save: taken, with nothing to say about it. */
const LOG_TAKEN = { "POST /configurations/*/actions": { optional: true, json: { data: { accepted: 0, duplicates: 0 } } } };
/** The API's refusal of a save of a layout the venue has. */
const HELD = { status: 409, json: { error: "Configuration is locked for editing in state 'submitted'. Withdraw the submission to edit, or request an admin override.", code: "CONFIG_LOCKED", reviewStatus: "submitted" } };
const ELSEWHERE = "The layout has not gone to the venue: it was changed elsewhere. Use the save notice first, then send it again.";
const NOTICE_AWAY = "The layout has not gone to the venue: it was changed elsewhere, and cannot be sent until that is settled.";
const FLOOR = [[0.5, 0.56], [0.5, 0.5], [0.42, 0.58], [0.58, 0.58], [0.5, 0.64], [0.4, 0.5], [0.6, 0.5], [0.5, 0.44], [0.36, 0.62]];

const gates = (currentStatus, availableTransitions) => ({ json: { data: { configurationId: PLAN, currentStatus, availableTransitions, internalDemoReviewEligible: false } } });
const HISTORY = { "GET /configurations/*/review/history": { json: { data: { configurationId: PLAN, entries: [] } } } };
/** The route's own refusal of a send from a state the layout has left. */
const CANNOT_SUBMIT = { status: 409, delayMs: 800, json: { error: "Cannot submit from state 'submitted'", code: "INVALID_TRANSITION", currentStatus: "submitted" } };

const pause = (ms) => new Promise((wake) => { setTimeout(wake, ms); });
const words = async (locator) => ((await locator.count()) > 0 ? (await locator.first().innerText()).replace(/\s+/gu, " ").trim() : null);
const same = (what, seen, wanted) => { if (JSON.stringify(seen) !== JSON.stringify(wanted)) throw new Error(`${what} reads ${JSON.stringify(seen)}, not ${JSON.stringify(wanted)}`); };

/** Whether the room itself, and nothing drawn over it, is under a finger's width about the point. */
const ON_THE_ROOM = ({ x, y }) => [-14, 0, 14].every((dx) => [-14, 0, 14].every((dy) => {
  const top = document.elementFromPoint(x + dx, y + dy);
  return top !== null && top.tagName === "CANVAS" && top.width * top.height > 60000;
}));

/** Takes the 6ft round table from the catalogue and puts one down, with no chairs, on a clear part of the floor. */
async function putDownATable(shot, phone) {
  const { page } = shot;
  const press = async (locator) => { if (phone) await locator.tap(); else await locator.click(); };
  if (phone) {
    await press(page.getByTestId("planner-toolbar").getByRole("button", { name: "Add", exact: true }));
    await press(page.getByRole("region", { name: "Furniture catalogue" }).getByText("6ft Round Table", { exact: true }));
    await page.getByTestId("mobile-planner-sheet").waitFor({ state: "visible", timeout: 15000 });
  } else {
    await press(page.getByTestId("reference-scene-outliner").getByRole("button", { name: "Add furniture", exact: true }));
    const catalogue = page.getByTestId("furniture-panel");
    await catalogue.waitFor({ state: "visible", timeout: 15000 });
    await page.waitForTimeout(1500);
    await press(catalogue.getByTestId("catalogue-item-round-table-6ft"));
  }
  await page.waitForTimeout(800);
  const { width, height } = page.viewportSize();
  const question = page.getByRole("dialog").filter({ has: page.getByRole("button", { name: "Table only", exact: true }) });
  const tried = [];
  for (const [across, down] of FLOOR) {
    const point = { x: Math.round(width * across), y: Math.round(height * down) };
    if (!(await page.evaluate(ON_THE_ROOM, point))) { tried.push(`${String(point.x)},${String(point.y)} covered`); continue; }
    if (phone) await page.touchscreen.tap(point.x, point.y);
    else await page.mouse.click(point.x, point.y);
    const asked = await question.waitFor({ state: "visible", timeout: 5000 }).then(() => true, () => false);
    if (!asked) { tried.push(`${String(point.x)},${String(point.y)} nothing set down`); continue; }
    // The question takes no answer from a press inside the double tap that may have opened it.
    await page.waitForTimeout(900);
    await press(question.getByRole("button", { name: "Table only", exact: true }));
    await question.waitFor({ state: "hidden", timeout: 10000 });
    return point;
  }
  throw new Error(`no table could be put down: ${tried.join("; ")}`);
}

await photograph(async (session) => {
  for (const [size, window] of SIZES) {
    const phone = size === "phone";
    const review = (page) => {
      const panel = page.getByTestId("submit-for-review-panel");
      return { panel, summary: panel.locator(".submit-review__summary"), submit: panel.getByTestId("submit-for-review-button"), alert: panel.locator("[role='alert']") };
    };
    const facts = async (r) => ({
      label: await r.summary.getAttribute("aria-label"), expanded: await r.summary.getAttribute("aria-expanded"),
      alert: await words(r.alert), buttons: await r.panel.locator(".submit-review__body button").allInnerTexts(),
    });
    const until = async (what, holds, ms = 30000) => {
      const began = Date.now();
      while (!(await holds())) { if (Date.now() - began > ms) throw new Error(`not within ${String(ms / 1000)} s: ${what}`); await pause(150); }
    };

    await session.open({
      name: `first-piece-${size}`, as: "client", ...window, objects: [], plan: { reviewStatus: "draft" },
      answers: {
        "GET /configurations/*/review/available-transitions": { ...gates("draft", ["submitted"]), times: 1 },
        // The same route, written another way so that it is a second answer: the layout as read again after the refusal.
        "GET /configurations/*/review/*-transitions": gates("submitted", ["withdrawn"]),
        ...HISTORY, ...LOG_TAKEN,
        "POST /configurations/*/review/submit": CANNOT_SUBMIT,
      },
    }, async (shot) => {
      const r = review(shot.page);
      same("the review panels on an empty floor", await r.panel.count(), 0);
      const at = await putDownATable(shot, phone);
      await r.panel.waitFor({ state: "visible", timeout: 20000 });
      const folded = await facts(r);
      same("the panel as the first piece is put down", folded.expanded, "false");
      await shot.take(`first-piece-${size}-folded`, { panel: r.panel, facts: { at, ...folded } });
      if (phone) await r.summary.tap(); else await r.summary.click();
      await r.submit.waitFor({ state: "visible", timeout: 10000 });
      if (phone) await r.submit.tap(); else await r.submit.click();
      await until("the refused send said and the layout read again", async () => (await r.alert.count()) > 0 && (await r.summary.getAttribute("aria-label")) === "Review saved plan: Awaiting Review");
      const refused = await facts(r);
      same("what was said when the API refused it", refused.alert, REFUSED);
      same("the pieces the server holds", shot.api.layouts.get(PLAN).objects.length, 1);
      await shot.take(`first-piece-${size}-refused`, { panel: r.panel, facts: refused });
    });

    await session.open({
      name: `first-piece-${size}-clash`, as: "client", ...window, objects: [], plan: { reviewStatus: "draft" },
      answers: { "GET /configurations/*/review/available-transitions": gates("draft", ["submitted"]), ...HISTORY, ...LOG_TAKEN },
    }, async (shot) => {
      const { page } = shot;
      const r = review(page);
      // Another tab saves first: this tab's first save is refused as made from an older layout.
      shot.api.conflictNext = true;
      await putDownATable(shot, phone);
      const notice = page.getByRole("status").filter({ hasText: "newer than this tab's" });
      await notice.waitFor({ state: "visible", timeout: 30000 });
      if ((await r.summary.getAttribute("aria-expanded")) !== "true") { if (phone) await r.summary.tap(); else await r.summary.click(); }
      await r.submit.waitFor({ state: "visible", timeout: 10000 });
      if (phone) await r.submit.tap(); else await r.submit.click();
      await until("the clash said", async () => (await words(r.alert)) === ELSEWHERE);
      same("the save notices on screen", await notice.count(), 1);
      await shot.take(`first-piece-${size}-clash`, { panel: r.panel, facts: { ...(await facts(r)), notice: await words(notice) } });
      const dismiss = notice.getByRole("button", { name: "Dismiss" });
      if (phone) await dismiss.tap(); else await dismiss.click();
      await notice.waitFor({ state: "hidden", timeout: 10000 });
      if (phone) await r.submit.tap(); else await r.submit.click();
      await until("the clash said without its notice", async () => (await words(r.alert)) === NOTICE_AWAY);
      await shot.take(`first-piece-${size}-clash-notice-away`, { panel: r.panel, facts: await facts(r) });
      same("what the server was sent for approval", shot.api.log.filter((one) => one.path.endsWith("/review/submit")).length, 0);
    });

    await session.open({
      name: `first-piece-${size}-locked`, as: "client", ...window, objects: [], plan: { reviewStatus: "draft" },
      answers: {
        "GET /configurations/*/review/available-transitions": { ...gates("draft", ["submitted"]), times: 1 },
        "GET /configurations/*/review/*-transitions": gates("submitted", ["withdrawn"]),
        ...HISTORY, ...LOG_TAKEN,
        "POST /configurations/*/objects/batch": HELD,
      },
    }, async (shot) => {
      const { page } = shot;
      const r = review(page);
      await putDownATable(shot, phone);
      await r.panel.waitFor({ state: "visible", timeout: 20000 });
      if ((await r.summary.getAttribute("aria-expanded")) !== "true") { if (phone) await r.summary.tap(); else await r.summary.click(); }
      await r.submit.waitFor({ state: "visible", timeout: 10000 });
      if (phone) await r.submit.tap(); else await r.submit.click();
      await until("the lock said and the layout read again", async () => (await words(r.alert)) === LOCKED && (await r.summary.getAttribute("aria-label")) === "Review saved plan: Awaiting Review");
      await shot.take(`first-piece-${size}-locked`, { panel: r.panel, facts: await facts(r) });
      same("what the server was sent for approval while the venue has it", shot.api.log.filter((one) => one.path.endsWith("/review/submit")).length, 0);
    });

    await session.open({
      name: `first-piece-${size}-stopped`, as: "client", ...window, objects: [], plan: { reviewStatus: "draft" },
      answers: {
        "GET /configurations/*/review/available-transitions": { ...gates("draft", ["submitted"]), times: 1 },
        "GET /configurations/*/review/*-transitions": gates("submitted", ["withdrawn"]),
        ...HISTORY, ...LOG_TAKEN,
        "POST /configurations/*/review/submit": { status: 429, json: { error: "Too many requests — please slow down.", code: "RATE_LIMITED" } },
      },
    }, async (shot) => {
      const { page } = shot;
      const r = review(page);
      await putDownATable(shot, phone);
      await r.panel.waitFor({ state: "visible", timeout: 20000 });
      if ((await r.summary.getAttribute("aria-expanded")) !== "true") { if (phone) await r.summary.tap(); else await r.summary.click(); }
      await r.submit.waitFor({ state: "visible", timeout: 10000 });
      if (phone) await r.submit.tap(); else await r.submit.click();
      await until("the layout read again and said to have gone", async () => (await words(r.alert)) === REFUSED && (await r.summary.getAttribute("aria-label")) === "Review saved plan: Awaiting Review");
      await shot.take(`first-piece-${size}-stopped`, { panel: r.panel, facts: await facts(r) });
    });
  }
});
