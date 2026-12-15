// T-817, the failure matrix: what happens to a person's work, and what the planner tells them, when a save is slow,
// fails or clashes, when the connection goes, or when the page goes. No work may be lost and the way on must be plain.
//   node failure-matrix.mjs --build <dist> [--device lap-1366] [--cases a,b] [--label NAME] [--out <dir>]   (--list names them)
//
// Every case starts the same way: an empty layout, one table set down in the 3D room and that save waited for. The
// case then breaks something, the person sets down ONE MORE table (the work at stake), and nothing else is touched
// until the case says so. The verdict comes from the stand-in API, not from the page: does the server hold the second
// table in the end, how long after the fault went away, and did the person have to press anything? What the planner
// said is copied word for word at each stage. Nothing is written to any real server.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Run, FakeApi, roundsOfTen } from "./planner-lib.mjs";

function option(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && index + 1 < process.argv.length ? process.argv[index + 1] : fallback;
}
const BUILD = option("build", "packages/web/dist");
const DEVICE = option("device", "lap-1366");
const OUT = option("out", "matrix");
const LABEL = option("label", `matrix-${DEVICE}`);
mkdirSync(OUT, { recursive: true });

const ID = "qol-matrix";
/**
 * Points on the open floor, as shares of a laptop window, clear of the panels. A plan opens at eye level, and setting
 * a first table down moves the camera to the overview, so a later table needs a point of the overview.
 */
const AT_EYE_LEVEL = [0.5, 0.42];
const AT_EYE_LEVEL_NEARER = [0.62, 0.56];
const IN_THE_OVERVIEW = [0.6, 0.56];
const IN_THE_OVERVIEW_TOO = [0.7, 0.62];
const sleep = (ms) => new Promise((wake) => { setTimeout(wake, ms); });

/**
 * Twenty rounds of ten inside the Grand Hall (21 by 10.5 m): five columns by four rows, 3.2 m and 2.45 m apart, with
 * the four metres at the right-hand end left free for one more table. The library's own rows of four run on past the
 * walls after twelve tables.
 */
function fullHall() {
  return roundsOfTen(20, ID).map((object) => {
    const index = Number(object.metadata.groupId.split("-").pop());
    const had = { x: -7.2 + (index % 4) * 4.8, z: -3.2 + Math.floor(index / 4) * 3.2 };
    const want = { x: -8.6 + (index % 5) * 3.2, z: -3.68 + Math.floor(index / 5) * 2.45 };
    return { ...object, positionX: (Number(object.positionX) - had.x + want.x).toFixed(3), positionZ: (Number(object.positionZ) - had.z + want.z).toFixed(3) };
  });
}

/** One situation's stage: the planner open on a layout whose first table is saved. */
class Stage {
  constructor(name, run, api) { this.name = name; this.run = run; this.api = api; this.page = run.page; this.dialogs = []; this.said = {}; this.watch(run.page); }

  /** A browser prompt ("Leave site?") is recorded and accepted, as a person who means to go would. */
  watch(page) { page.on("dialog", (dialog) => { this.dialogs.push({ type: dialog.type(), words: dialog.message() }); void dialog.accept().catch(() => undefined); }); }

  held() { return this.api.layouts.get(ID)?.objects.length ?? 0; }

  /** Milliseconds until the server holds `count` pieces, or null if it never does within `timeoutMs`. */
  async serverHolds(count, timeoutMs) {
    const began = Date.now();
    while (Date.now() - began < timeoutMs) { if (this.held() >= count) return Date.now() - began; await sleep(100); }
    return null;
  }

  async open(page = this.page) {
    await page.goto(this.run.url(`/plan/${ID}`), { waitUntil: "domcontentloaded", timeout: 60000 });
    await this.ready(page);
  }

  async ready(page = this.page) {
    await page.getByTestId("cockpit-shell").waitFor({ state: "visible", timeout: 60000 });
    const began = Date.now();
    for (;;) {
      const now = await page.evaluate(() => ({
        up: document.querySelector("[data-testid=planner-threshold]") !== null,
        held: document.querySelector("[data-testid=planner-behind-threshold]")?.hasAttribute("inert") ?? false,
      }));
      if (!now.up && !now.held) return;
      if (Date.now() - began > 45000) throw new Error("the arrival curtain did not lift within 45 s");
      await page.waitForTimeout(250);
    }
  }

  /** Sets one 6 ft round down as a table only, at a share of the window. Ends when the seats question has gone. */
  async placeTable(x, y, page = this.page) {
    const question = page.locator("[data-testid=chair-count-dialog]");
    await page.getByRole("button", { name: /^add furniture$/iu }).first().click();
    const row = page.getByText("6ft Round Table", { exact: true }).first();
    await row.waitFor({ state: "visible", timeout: 10000 });
    await row.scrollIntoViewIfNeeded();
    await row.click();
    await page.waitForTimeout(400);
    const size = page.viewportSize();
    await page.mouse.click(Math.round(size.width * x), Math.round(size.height * y));
    await question.waitFor({ state: "visible", timeout: 10000 });
    await page.waitForTimeout(700);
    await question.getByRole("button", { name: "Table only" }).click();
    await question.waitFor({ state: "hidden", timeout: 5000 });
    await page.keyboard.press("Escape");
  }

  /** Ends the furniture's opening show, if one is playing, so the room is the person's. */
  async skipTheShow(page = this.page) {
    const skip = page.getByRole("button", { name: "Skip", exact: true }).first();
    if (await skip.isVisible().catch(() => false)) { await skip.click(); await page.waitForTimeout(1500); }
  }

  positions() { return JSON.stringify((this.api.layouts.get(ID)?.objects ?? []).map((one) => [one.id, one.positionX, one.positionZ])); }

  /** Everything the planner says about saving, and the buttons beside it, copied as it stands. */
  async says(stage, page = this.page) {
    const seen = await page.evaluate(() => {
      const visible = (node) => { const box = node.getBoundingClientRect(); return box.width > 0 && box.height > 0 && getComputedStyle(node).visibility !== "hidden"; };
      const tidy = (text) => (text ?? "").replace(/\s+/gu, " ").trim();
      const about = /sav|offline|connection|kept|restor|unsaved|reload|retry|lost|clash|version|changed in another/iu;
      const notices = [...document.querySelectorAll("[role=status], [role=alert], [role=alertdialog], [role=dialog]")].filter(visible)
        .map((node) => ({ words: tidy(node.textContent).slice(0, 420), buttons: [...node.querySelectorAll("button, a[href]")].filter(visible).map((one) => tidy(one.getAttribute("aria-label") ?? one.textContent)).filter((text) => text !== "") }))
        .filter((one) => about.test(one.words));
      const line = [...document.querySelectorAll("button, span, p, div")].filter((node) => node.children.length === 0 && visible(node))
        .map((node) => tidy(node.textContent).replace(/^[^a-z]+/iu, "")).filter((text) => /^(unsaved|saving|saved|not saved|save failed|offline|layout saved|save layout|retry)/iu.test(text) && text.length < 80);
      return { line: [...new Set(line)].slice(0, 5), notices: notices.slice(0, 5) };
    });
    this.said[stage] = seen;
    return seen;
  }

  async press(name, page = this.page) {
    const button = page.getByRole("button", { name }).first();
    if (!(await button.isVisible().catch(() => false))) return false;
    await button.click();
    return true;
  }

  shot(name, page = this.page) { return page.screenshot({ path: join(OUT, `${LABEL}-${this.name}-${name}.png`) }).catch(() => undefined); }
}

/** Each case: what breaks, and what a person would want. Returns { kept, byItself, afterMs, pressed, note }. */
const CASES = {
  "slow-save": {
    what: "Every answer takes 6 seconds; a second table goes down while the first save is still out.",
    async run(s) {
      s.api.latencyMs = 6000;
      await s.placeTable(...IN_THE_OVERVIEW);
      await sleep(4500);
      await s.says("while the save is out");
      await s.shot("saving");
      await s.placeTable(...IN_THE_OVERVIEW_TOO);
      const afterMs = await s.serverHolds(3, 40000);
      s.api.latencyMs = 0;
      await sleep(1500);
      await s.says("at the end");
      return { kept: afterMs !== null, byItself: true, afterMs, pressed: [] };
    },
  },
  "one-failed-save": {
    what: "The server answers one save with an error (500). The person does nothing for 20 seconds, then presses what is offered.",
    async run(s) {
      s.api.failSaves = 1;
      await s.placeTable(...IN_THE_OVERVIEW);
      await sleep(4500);
      await s.says("after the failure");
      await s.shot("failed");
      const alone = await s.serverHolds(2, 20000);
      if (alone !== null) return { kept: true, byItself: true, afterMs: alone, pressed: [] };
      const pressed = (await s.press("Retry")) ? ["Retry"] : [];
      const afterMs = await s.serverHolds(2, 10000);
      await s.says("at the end");
      return { kept: afterMs !== null, byItself: false, afterMs, pressed };
    },
  },
  "offline-then-back": {
    what: "The device goes offline, the table is set down, and 8 seconds later the connection is back.",
    async run(s) {
      await s.run.context.setOffline(true);
      await s.placeTable(...IN_THE_OVERVIEW);
      await sleep(8000);
      await s.says("while offline");
      await s.shot("offline");
      await s.run.context.setOffline(false);
      const afterMs = await s.serverHolds(2, 20000);
      await sleep(1000);
      await s.says("at the end");
      return { kept: afterMs !== null, byItself: true, afterMs, pressed: [] };
    },
  },
  "requests-die-then-recover": {
    what: "The browser believes it is online but every save's connection is cut (a poor venue Wi-Fi). After 10 seconds saves get through again.",
    async run(s) {
      s.api.dropSaves = true;
      await s.placeTable(...IN_THE_OVERVIEW);
      await sleep(10000);
      await s.says("while saves are cut");
      await s.shot("cut");
      s.api.dropSaves = false;
      const alone = await s.serverHolds(2, 20000);
      if (alone !== null) return { kept: true, byItself: true, afterMs: alone, pressed: [] };
      const pressed = (await s.press("Retry")) ? ["Retry"] : [];
      const afterMs = await s.serverHolds(2, 10000);
      await s.says("at the end");
      return { kept: afterMs !== null, byItself: false, afterMs, pressed };
    },
  },
  "reload-with-unsaved-work": {
    what: "A save fails, and the person reloads the page. The server is well again by then.",
    async run(s) {
      s.api.dropSaves = true;
      await s.placeTable(...IN_THE_OVERVIEW);
      await sleep(5000);
      await s.says("before the reload");
      s.api.dropSaves = false;
      const reads = s.api.log.length;
      await s.page.reload({ waitUntil: "domcontentloaded", timeout: 60000 });
      await s.ready();
      const afterMs = await s.serverHolds(2, 20000);
      await s.says("after the reload");
      await s.shot("reloaded");
      return { kept: afterMs !== null, byItself: true, afterMs, pressed: [], note: `${String(s.dialogs.length)} browser prompt(s) on the way; ${String(s.api.log.length - reads)} requests since the reload` };
    },
  },
  "reload-at-once": {
    what: "The page is reloaded a third of a second after the table goes down, before any save was due.",
    async run(s) {
      await s.placeTable(...IN_THE_OVERVIEW);
      await sleep(330);
      await s.page.reload({ waitUntil: "domcontentloaded", timeout: 60000 });
      await s.ready();
      const afterMs = await s.serverHolds(2, 20000);
      await s.says("after the reload");
      return { kept: afterMs !== null, byItself: true, afterMs, pressed: [], note: `${String(s.dialogs.length)} browser prompt(s)` };
    },
  },
  "tab-closed-at-once": {
    what: "The tab is closed a third of a second after the table goes down; the plan is opened again in a new tab.",
    async run(s) {
      await s.placeTable(...IN_THE_OVERVIEW);
      await sleep(330);
      await s.page.close({ runBeforeUnload: true });
      await sleep(2500);
      const heldWhileClosed = s.held();
      const again = await s.run.context.newPage();
      s.watch(again);
      await s.open(again);
      const afterMs = await s.serverHolds(2, 20000);
      await s.says("in the new tab", again);
      await s.shot("new-tab", again);
      return { kept: afterMs !== null, byItself: true, afterMs, pressed: [], note: `the server held ${String(heldWhileClosed)} before the new tab opened; ${String(s.dialogs.length)} browser prompt(s)` };
    },
  },
  "reload-mid-drag": {
    what: "The saved table is being dragged in the 2D plan, the mouse button still down, when the page is reloaded.",
    async run(s) {
      const before = JSON.stringify(s.api.layouts.get(ID).objects.map((one) => [one.positionX, one.positionZ]));
      await s.page.getByRole("button", { name: "2D", exact: true }).click();
      const piece = s.page.locator("g.bp-furn").first();
      await piece.waitFor({ state: "visible", timeout: 20000 });
      await s.page.waitForTimeout(700);
      const box = await piece.boundingBox();
      const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      await s.page.mouse.move(from.x, from.y);
      await s.page.mouse.down();
      for (let step = 1; step <= 8; step += 1) { await s.page.mouse.move(from.x + step * 12, from.y + step * 6); await s.page.waitForTimeout(40); }
      await s.page.reload({ waitUntil: "domcontentloaded", timeout: 60000 });
      await s.ready();
      await sleep(6000);
      await s.says("after the reload");
      await s.shot("reloaded");
      const now = JSON.stringify(s.api.layouts.get(ID).objects.map((one) => [one.positionX, one.positionZ]));
      return { kept: s.held() === 1, byItself: true, afterMs: null, pressed: [], note: now === before ? "the table is where it was before the drag" : `the table moved: ${before} to ${now}` };
    },
  },
  "two-tabs": {
    what: "The plan is open in two tabs. The first tab's table is saved; then the second tab, which has not seen it, sets one down too.",
    async run(s) {
      const second = await s.run.context.newPage();
      s.watch(second);
      await s.open(second);
      await s.page.bringToFront();
      await s.placeTable(...IN_THE_OVERVIEW);
      const firstSaved = await s.serverHolds(2, 15000);
      await second.bringToFront();
      await sleep(1500);
      await s.says("second tab, before its own change", second);
      await s.placeTable(...AT_EYE_LEVEL_NEARER, second);
      const alone = await s.serverHolds(3, 12000);
      const clash = await s.says("second tab, after its change", second);
      await s.shot("clash", second);
      if (alone !== null) return { kept: true, byItself: true, afterMs: alone, pressed: [], note: `the first tab's table was saved after ${String(firstSaved)} ms` };
      const offered = [...new Set(clash.notices.flatMap((one) => one.buttons))];
      const pressed = [];
      for (const name of ["Keep mine", "Keep this one", "Reload"]) if (pressed.length === 0 && await s.press(name, second)) pressed.push(name);
      const afterMs = await s.serverHolds(3, 15000);
      await s.says("at the end", second);
      await s.shot("end", second);
      return { kept: afterMs !== null, byItself: false, afterMs, pressed, note: `offered: ${offered.join(", ")}` };
    },
  },
  "clash-keep-working": {
    what: "Someone else saved first. The person does not press the notice: they set down another table and wait.",
    async run(s) {
      s.api.conflictNext = true;
      await s.placeTable(...IN_THE_OVERVIEW);
      await sleep(4500);
      await s.says("at the clash");
      await s.shot("clash");
      await s.placeTable(...IN_THE_OVERVIEW_TOO);
      const afterMs = await s.serverHolds(3, 15000);
      await s.says("after carrying on");
      return { kept: afterMs !== null, byItself: afterMs !== null, afterMs, pressed: [], note: "kept = the server holds both tables without a press" };
    },
  },
  "device-cannot-keep-a-copy": {
    what: "The browser refuses to store anything (full, or blocked), saves are failing, and the person reloads the page.",
    async run(s) {
      await s.page.evaluate(() => { Storage.prototype.setItem = () => { throw new DOMException("full", "QuotaExceededError"); }; });
      s.api.dropSaves = true;
      await s.placeTable(...IN_THE_OVERVIEW);
      await sleep(5000);
      await s.says("before the reload");
      await s.shot("before");
      await s.page.reload({ waitUntil: "domcontentloaded", timeout: 60000 });
      s.api.dropSaves = false;
      await s.ready();
      const afterMs = await s.serverHolds(2, 12000);
      await s.says("after the reload");
      return { kept: afterMs !== null, byItself: true, afterMs, pressed: [], note: `warned by the browser before leaving: ${s.dialogs.length > 0 ? "yes" : "no"}` };
    },
  },
  "large-plan": {
    full: true,
    what: "The plan already holds 20 rounds of ten (220 pieces, the hall's limit of guests); one table is chosen from the list and moved one step with an arrow key, its chairs with it.",
    async run(s) {
      const had = s.held();
      const before = s.positions();
      await s.skipTheShow();
      await s.shot("start");
      await s.page.getByText("Table 1", { exact: true }).first().click();
      await s.page.waitForTimeout(600);
      await s.page.keyboard.press("ArrowRight");
      const began = Date.now();
      let afterMs = null;
      while (afterMs === null && Date.now() - began < 20000) { if (s.positions() !== before) afterMs = Date.now() - began; else await sleep(100); }
      await s.says("at the end");
      await s.shot("end");
      return { kept: afterMs !== null, byItself: true, afterMs, pressed: [], note: `${String(had)} pieces; the save followed the key by ${String(afterMs)} ms` };
    },
  },
};

if (process.argv.includes("--list")) { console.log(Object.keys(CASES).join(" ")); process.exit(0); }
const names = option("cases", Object.keys(CASES).join(",")).split(",").filter((name) => name !== "");
for (const name of names) if (CASES[name] === undefined) { console.log(`no such case: ${name}`); process.exit(2); }

const rows = [];
for (const name of names) {
  const spec = CASES[name];
  const began = Date.now();
  const api = new FakeApi();
  const run = await Run.start({
    build: BUILD, chrome: "v1", device: DEVICE, out: OUT, label: `${LABEL}-${name}`, video: false, api,
    storage: [{ name: "venviewer.planner.eventKind", value: JSON.stringify({ version: 1, entries: [], quiet: true }) }],
  });
  const row = { case: name, what: spec.what, build: BUILD, device: DEVICE, verdict: null, failure: null };
  const stage = new Stage(name, run, api);
  try {
    api.seed({ id: ID, name: "Failure matrix", objects: spec.full === true ? fullHall() : [] });
    const had = stage.held();
    await stage.open();
    await run.settle(500, 30000);
    if (spec.full !== true) {
      await stage.placeTable(...AT_EYE_LEVEL);
      if (await stage.serverHolds(had + 1, 15000) === null) throw new Error("the first table was not saved: the case cannot go on");
      await sleep(600);
    }
    row.verdict = await spec.run(stage);
  } catch (error) {
    row.failure = String(error?.stack ?? error).slice(0, 900);
    await stage.shot("failure");
  }
  row.said = stage.said;
  row.dialogs = stage.dialogs;
  row.pageErrors = run.pageErrors;
  row.unknown = api.unknown;
  row.saves = api.log.filter((one) => one.path.endsWith("/objects/batch")).map((one) => `${String(one.at)} ${String(one.status)}`);
  row.tookMs = Date.now() - began;
  rows.push(row);
  writeFileSync(join(OUT, `${LABEL}-${name}-result.json`), `${JSON.stringify(row, null, 1)}\n`);
  const v = row.verdict;
  console.log(`${name}: ${row.failure !== null ? `COULD NOT RUN: ${row.failure.split("\n")[0]}` : `${v.kept ? "work kept" : "WORK NOT KEPT"}, ${v.byItself ? "by itself" : `after ${v.pressed.length === 0 ? "nothing to press" : `pressing ${v.pressed.join(", ")}`}`}${v.afterMs === null ? "" : `, ${String(v.afterMs)} ms`}${v.note === undefined ? "" : ` (${v.note})`}`} [${String(Math.round(row.tookMs / 1000))} s]`);
  await run.finish({ matrix: row }).catch(() => undefined);
}
const ran = rows.filter((row) => row.failure === null);
const lost = ran.filter((row) => !row.verdict.kept).map((row) => row.case);
console.log(`MATRIX ${String(ran.length)} of ${String(names.length)} ran; work not kept in: [${lost.join(", ")}]`);
process.exit(ran.length === names.length ? 0 : 1);
