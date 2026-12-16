// The save clash, in the real app: someone else's change reaches the server first. What does the planner offer, what
// does each answer do to both people's work, and can the person always get back to the choice?
//   node journey-save-clash.mjs --build <dist> [--device lap-1366|phone|phone-320] [--out <dir>] [--label NAME]
// The production build against the stand-in API held in memory. "Someone else" changes the plan straight in the
// stand-in; then the person changes it on screen, and the save of that meets the newer version. With a mouse the plan
// holds three tables: the other person moves one, takes one away and adds one, and this one moves the first with the
// arrow keys. By touch the plan is empty: the other person adds two tables, and this one sets one down. Each answer is
// taken in turn. The stand-in says whose version stands. Nothing reaches a real server.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Run, FakeApi, roundsOfTen } from "./planner-lib.mjs";

function option(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && index + 1 < process.argv.length ? process.argv[index + 1] : fallback;
}
const BUILD = option("build", "dist");
const DEVICE = option("device", "lap-1366");
const OUT = option("out", "save-clash");
const LABEL = option("label", `clash-${DEVICE}`);
const CASES = option("cases", "show-undo,unreadable,keep-mine,not-now").split(",");
mkdirSync(OUT, { recursive: true });
const ID = "qol-clash";
const sleep = (ms) => new Promise((wake) => { setTimeout(wake, ms); });

const tidy = (text) => (text ?? "").replace(/\s+/gu, " ").trim();

const rows = [];
for (const name of CASES) {
  const api = new FakeApi();
  api.strictIds = true;
  const run = await Run.start({
    build: BUILD, chrome: "v1", device: DEVICE, out: OUT, label: `${LABEL}-${name}`, video: false, api,
    storage: [
      { name: "venviewer.planner.eventKind", value: JSON.stringify({ version: 1, entries: [], quiet: true }) },
      { name: "venviewer.assembly", value: "off" },
    ],
  });
  const { page } = run;
  const row = { case: name, device: DEVICE, failure: null, notice: null, steps: [], dialogs: [] };
  page.on("dialog", (dialog) => { row.dialogs.push(dialog.type()); void dialog.accept().catch(() => undefined); });
  const press = (locator) => (run.touch ? locator.tap() : locator.click());
  const layout = () => api.layouts.get(ID);
  const held = () => layout().objects.map((object) => `${object.metadata?.displayLabel ?? "?"}@${Number(object.positionX).toFixed(2)},${Number(object.positionZ).toFixed(2)}`).sort();
  const shot = (what) => page.screenshot({ path: join(OUT, `${LABEL}-${name}-${what}.png`) }).catch(() => undefined);
  const step = (what, facts = {}) => { row.steps.push({ what, at: Date.now() - api.startedAt, server: held(), revision: layout().revision, ...facts }); };
  const notice = page.getByRole("region", { name: /changed/u });
  const until = async (what, done, timeoutMs) => {
    const began = Date.now();
    while (Date.now() - began < timeoutMs) { if (await done()) return Date.now() - began; await sleep(50); }
    throw new Error(`${what}: not within ${String(timeoutMs)} ms`);
  };
  /** What the planner's save controls and notices say, and where they stand. */
  const says = () => page.evaluate(() => {
    const visible = (node) => { const box = node.getBoundingClientRect(); return box.width > 0 && box.height > 0 && getComputedStyle(node).visibility !== "hidden"; };
    const text = (node) => (node.textContent ?? "").replace(/\s+/gu, " ").trim();
    const words = /version|clash|conflict|reload|newer|couldn't save|changed (this|elsewhere)|layout saved|save layout|unsaved|offline|retry/iu;
    return [...document.querySelectorAll("[role=status], [role=alert], [role=region], section, button")].filter(visible)
      .map((node) => text(node).slice(0, 300) || (node.getAttribute("aria-label") ?? "")).filter((one) => words.test(one)).filter((one, index, all) => all.indexOf(one) === index).slice(0, 10);
  });

  try {
    // Three round tables without their chairs, along the far side of the room.
    const [round] = roundsOfTen(1, ID);
    api.seed({ id: ID, name: "Clash", objects: (run.touch ? [] : [1, 2, 3]).map((n) => ({
      ...round, id: `a0a0a0a0-0000-4000-8000-00000000000${String(n)}`, positionX: (-9 + n * 3).toFixed(3), positionZ: "-3.500", sortOrder: n,
      metadata: { displayLabel: `Table ${String(n)}` },
    })) });
    await page.goto(run.url(`/plan/${ID}`), { waitUntil: "domcontentloaded", timeout: 90000 });
    await page.getByTestId(run.touch ? "mobile-planner-topbar" : "cockpit-shell").waitFor({ state: "visible", timeout: 90000 });
    await until("the arrival curtain lifts", () => page.evaluate(() => document.querySelector("[data-testid=planner-threshold]") === null
      && !(document.querySelector("[data-testid=planner-behind-threshold]")?.hasAttribute("inert") ?? false)), 60000);
    await page.waitForTimeout(1000);
    step("opened");
    // The arrow keys move a piece by the camera's own left and right, so either of its two positions may change.
    const startOfTable1 = held().find((one) => one.startsWith("Table 1@"));

    // Someone else.
    const theirs = layout();
    const added = (n, x, z) => ({ ...round, id: `a0a0a0a0-0000-4000-8000-0000000000a${String(n)}`, configurationId: ID, positionX: x, positionZ: z, sortOrder: n, metadata: { displayLabel: `Table ${String(n)}` } });
    theirs.objects = run.touch ? [added(8, "-4.000", "0.000"), added(9, "4.000", "0.000")] : [
      ...theirs.objects.filter((object) => object.metadata.displayLabel !== "Table 3").map((object) => (object.metadata.displayLabel === "Table 2" ? { ...object, positionX: "6.500", positionZ: "2.500" } : object)),
      added(9, "-8.000", "3.500"),
    ];
    theirs.revision += 1;
    const theirVersion = held();
    step("someone else saved");

    const question = page.locator("[data-testid=chair-count-dialog]");
    if (run.touch) {
      // The person: one 6 ft round, set down as a table only.
      await press(page.getByTestId("planner-toolbar").getByRole("button", { name: "Add", exact: true }));
      const card = page.getByRole("region", { name: "Furniture catalogue" }).getByText("6ft Round Table", { exact: true });
      await card.waitFor({ state: "visible", timeout: 15000 });
      await card.scrollIntoViewIfNeeded();
      await press(card);
      await page.getByText("Tap to place 6ft Round Table").waitFor({ state: "visible", timeout: 10000 });
      await page.waitForTimeout(500);
      const size = page.viewportSize();
      for (const [x, y] of [[0.5, 0.65], [0.5, 0.58], [0.4, 0.62], [0.6, 0.62]]) {
        await page.touchscreen.tap(Math.round(size.width * x), Math.round(size.height * y));
        if (await question.waitFor({ state: "visible", timeout: 4000 }).then(() => true, () => false)) { row.setDownAt = [x, y]; break; }
      }
      if (row.setDownAt === undefined) throw new Error("no floor point took the table");
      await page.waitForTimeout(900);
      await press(question.getByRole("button", { name: "Table only" }));
      await question.waitFor({ state: "hidden", timeout: 8000 });
    } else {
      // The person: Table 1, chosen from the list and moved with the arrow keys.
      await page.getByText("Table 1", { exact: true }).first().click();
      await page.waitForTimeout(800);
      for (let n = 0; n < 4; n += 1) { await page.keyboard.press("ArrowRight"); await page.waitForTimeout(120); }
    }

    const met = await until("the save meets the newer version", async () => api.log.some((one) => one.path.endsWith("/objects/batch") && one.status === 409), 20000);
    await page.waitForTimeout(1200);
    const offered = (await notice.count()) > 0;
    row.notice = { afterMs: met, says: await says(), choice: offered };
    await shot("clash");
    if (!offered) {
      // The planner as it was: Reload, and what became of the person's table.
      const reload = page.getByRole("button", { name: "Reload", exact: true }).first();
      if (await reload.isVisible().catch(() => false)) {
        await press(reload);
        await page.waitForTimeout(9000);
        step("Reload pressed, nine seconds on", { theirVersionStands: JSON.stringify(held()) === JSON.stringify(theirVersion), says: await says() });
        await shot("reloaded");
      } else step("no way on was offered", { says: await says() });
      rows.push(row);
      writeFileSync(join(OUT, `${LABEL}-${name}-result.json`), `${JSON.stringify(row, null, 1)}\n`);
      await run.finish({ clash: row }).catch(() => undefined);
      continue;
    }
    row.notice.box = await notice.first().evaluate((node) => {
      const box = node.getBoundingClientRect();
      return { w: Math.round(box.width), h: Math.round(box.height), top: Math.round(box.top), insideTheWindow: box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight,
        buttons: [...node.querySelectorAll("button")].map((one) => { const b = one.getBoundingClientRect(); return { name: one.textContent, w: Math.round(b.width), h: Math.round(b.height) }; }) };
    });
    const choose = (label) => press(notice.getByRole("button", { name: label, exact: true }));
    const gone = () => until("the notice goes", async () => (await notice.count()) === 0, 10000);
    // This person's version on the server: what they had and changed, and nothing of the other's.
    const mineStands = () => (run.touch
      ? layout().objects.length === 1 && !held().some((one) => /^Table [89]@/u.test(one))
      : layout().objects.length === 3 && [1, 2, 3].every((n) => held().some((one) => one.startsWith(`Table ${String(n)}@`))) && !held().includes(startOfTable1));

    if (name === "show-undo") {
      const shell = await page.evaluate(() => { window.__sameCanvas = document.querySelector("canvas"); return window.__sameCanvas !== null; });
      const began = Date.now();
      await choose("Show the newer version");
      await gone();
      const shownMs = Date.now() - began;
      await page.waitForTimeout(700);
      await shot("shown");
      step("the newer version shown", {
        shownMs, says: await says(), receipt: tidy(await page.getByTestId("placement-notice").first().textContent().catch(() => null)),
        samePlanner: shell && await page.evaluate(() => document.querySelector("canvas") === window.__sameCanvas),
        pieces: await page.evaluate(() => document.body.innerText.match(/\d+ tables? · \d+ chairs?/u)?.[0] ?? null),
        theirVersionStands: JSON.stringify(held()) === JSON.stringify(theirVersion),
      });
      await press(page.getByTestId("placement-notice").first().getByRole("button", { name: "Undo" }));
      const savedMs = await until("this person's version is saved over it", async () => mineStands(), 15000);
      await page.waitForTimeout(600);
      await shot("undone");
      step("Undo pressed in the receipt, nothing else touched", { savedMs, says: await says() });
    }
    if (name === "unreadable") {
      api.failReads = 99;
      await choose("Show the newer version");
      const problem = notice.getByRole("alert");
      await problem.waitFor({ state: "visible", timeout: 10000 });
      await shot("unreadable");
      step("asked to show it while it cannot be read", { says: tidy(await problem.textContent()), choiceStillThere: (await notice.count()) > 0, plannerStillThere: await page.evaluate(() => document.querySelector("canvas") !== null) });
      api.failReads = 0;
      await choose("Show the newer version");
      await gone();
      step("asked again once it can", { says: await says() });
    }
    if (name === "keep-mine") {
      await choose("Keep mine");
      const savedMs = await until("this person's version is saved", async () => mineStands(), 15000);
      await gone();
      await page.waitForTimeout(600);
      await shot("kept");
      step("Keep mine", { savedMs, says: await says() });
    }
    if (name === "not-now") {
      await choose("Not now");
      await gone();
      await page.waitForTimeout(500);
      await shot("put-away");
      step("put away", { says: await says() });
      const back = page.getByRole("button", { name: "Choose a version" }).first();
      step("is there a way back to it?", { wayBack: await back.isVisible().catch(() => false) });
      await press(back);
      await notice.waitFor({ state: "visible", timeout: 5000 });
      await page.waitForTimeout(200);
      step("brought back", { keyboardOnIt: await notice.first().evaluate((node) => document.activeElement === node) });
      if (!run.touch) {
        // The keyboard alone: Tab to the first answer, then the second, and press it.
        await page.keyboard.press("Tab");
        await page.keyboard.press("Tab");
        const on = await page.evaluate(() => document.activeElement?.textContent ?? null);
        await page.keyboard.press("Enter");
        await until("this person's version is saved", async () => mineStands(), 15000);
        step("answered by keyboard", { on });
      }
    }
    row.finalServer = held();
  } catch (error) {
    row.failure = String(error?.stack ?? error).slice(0, 900);
    await shot("failure");
  }
  row.unknown = api.unknown;
  row.pageErrors = run.pageErrors;
  row.saves = api.log.filter((one) => one.path.endsWith("/objects/batch")).map((one) => `${String(one.at)} ${String(one.status)}`);
  if (!rows.includes(row)) rows.push(row);
  writeFileSync(join(OUT, `${LABEL}-${name}-result.json`), `${JSON.stringify(row, null, 1)}\n`);
  console.log(`${name}: ${row.failure === null ? "ran" : `COULD NOT RUN: ${row.failure.split("\n")[0]}`}`);
  await run.finish({ clash: row }).catch(() => undefined);
}
console.log(JSON.stringify(rows, null, 1).slice(0, 9000));
const failed = rows.filter((row) => row.failure !== null);
console.log(`CLASH ${String(rows.length - failed.length)} of ${String(CASES.length)} cases ran`);
process.exit(rows.length === CASES.length && failed.length === 0 ? 0 : 1);
