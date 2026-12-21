// Send, pressed from the keyboard: where is the keyboard while the layout is being prepared, and after?
//   node journey-send-keyboard.mjs --build <dist> [--device lap-1366|phone|phone-320] [--out <dir>] [--label NAME]
//                                  [--cases slow-save,refused-save]
// The production build against the stand-in API held in memory. A guest's plan; a table is moved and the stand-in is
// told to answer slowly, so the layout takes seconds to prepare; the Send button is given the keyboard and Enter is
// pressed. Every quarter of a second the page says which element has the keyboard and what the button says of itself
// (switched off, said to be busy); Enter is pressed again while it works, and the stand-in counts the saves. In the
// second case the saves are refused: the keyboard must still be where it was when the words say why. Nothing reaches
// a real server.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Run, FakeApi, roundsOfTen } from "./planner-lib.mjs";

function option(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && index + 1 < process.argv.length ? process.argv[index + 1] : fallback;
}
const BUILD = option("build", "dist");
const DEVICE = option("device", "lap-1366");
const OUT = option("out", "keys");
const LABEL = option("label", `keys-${DEVICE}`);
const CASES = option("cases", "slow-save,refused-save").split(",");
mkdirSync(OUT, { recursive: true });
const ID = "qol-keys";
const sleep = (ms) => new Promise((wake) => { setTimeout(wake, ms); });

const rows = [];
for (const name of CASES) {
  const api = new FakeApi();
  const run = await Run.start({
    build: BUILD, chrome: "v1", device: DEVICE, out: OUT, label: `${LABEL}-${name}`, video: false, api,
    storage: [
      { name: "venviewer.planner.eventKind", value: JSON.stringify({ version: 1, entries: [], quiet: true }) },
      { name: "venviewer.assembly", value: "off" },
    ],
  });
  const { page } = run;
  const row = { case: name, device: DEVICE, failure: null, steps: [] };
  page.on("dialog", (dialog) => { void dialog.accept().catch(() => undefined); });
  const press = (locator) => (run.touch ? locator.tap() : locator.click());
  const shot = (what) => page.screenshot({ path: join(OUT, `${LABEL}-${name}-${what}.png`) }).catch(() => undefined);
  const form = page.getByRole("dialog").filter({ hasText: /email/iu });
  // The button in its own place: the form, once open, has a button of the same name.
  const send = page.getByTestId(run.touch ? "mobile-planner-topbar" : "save-send-panel").getByRole("button", { name: "Send to Events Team" });
  /** Which element has the keyboard, and what the Send button says of itself. */
  const look = () => page.evaluate(() => {
    const at = document.activeElement;
    const button = [...document.querySelectorAll("button[aria-label='Send to Events Team']")].find((one) => one.closest("[role=dialog]") === null);
    const named = (one) => (one === null ? null : `${one.tagName.toLowerCase()}${one.getAttribute("data-testid") === null ? "" : `[${one.getAttribute("data-testid")}]`}${one.getAttribute("aria-label") === null ? "" : `(${one.getAttribute("aria-label")})`}`);
    return {
      keyboardOn: named(at), onTheBarePage: at === null || at === document.body || at === document.documentElement,
      onSend: at !== null && at === button,
      send: button === undefined ? null : { disabled: button.disabled, ariaDisabled: button.getAttribute("aria-disabled"), ariaBusy: button.getAttribute("aria-busy"), words: (button.textContent ?? "").trim() },
      words: [...document.querySelectorAll("[role=alert]")].map((node) => (node.textContent ?? "").trim()).filter((text) => /not sent/iu.test(text)),
    };
  });

  try {
    const [round] = roundsOfTen(1, ID);
    api.seed({ id: ID, name: "Keys", objects: run.touch ? [] : [{ ...round, id: "a0a0a0a0-0000-4000-8000-000000000001", positionX: "-3.000", positionZ: "-2.500", sortOrder: 1, metadata: { displayLabel: "Table 1" } }] });
    await page.goto(run.url(`/plan/${ID}`), { waitUntil: "domcontentloaded", timeout: 90000 });
    await page.getByTestId(run.touch ? "mobile-planner-topbar" : "cockpit-shell").waitFor({ state: "visible", timeout: 90000 });
    const began = Date.now();
    while (!(await page.evaluate(() => document.querySelector("[data-testid=planner-threshold]") === null && !(document.querySelector("[data-testid=planner-behind-threshold]")?.hasAttribute("inert") ?? false)))) {
      if (Date.now() - began > 60000) throw new Error("the arrival curtain did not lift within 60 s");
      await sleep(250);
    }
    await page.waitForTimeout(1000);

    // The stand-in answers slowly (or refuses), from the first change: whatever is saved is saved late.
    if (name === "slow-save") api.latencyMs = 3000;
    if (name === "refused-save") { api.latencyMs = 1500; api.failSaves = 99; api.failStatus = 503; }

    if (run.touch) {
      await press(page.getByTestId("planner-toolbar").getByRole("button", { name: "Add", exact: true }));
      const card = page.getByRole("region", { name: "Furniture catalogue" }).getByText("6ft Round Table", { exact: true });
      await card.waitFor({ state: "visible", timeout: 15000 });
      await card.scrollIntoViewIfNeeded();
      await press(card);
      await page.getByText("Tap to place 6ft Round Table").waitFor({ state: "visible", timeout: 10000 });
      await page.waitForTimeout(500);
      const question = page.locator("[data-testid=chair-count-dialog]");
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
      await page.getByText("Table 1", { exact: true }).first().click();
      await page.waitForTimeout(800);
      for (let n = 0; n < 3; n += 1) { await page.keyboard.press("ArrowRight"); await page.waitForTimeout(120); }
    }

    const savesBefore = api.saves.length;
    await send.focus();
    row.steps.push({ what: "the keyboard is given to Send", ...(await look()) });
    await page.keyboard.press("Enter");
    const samples = [];
    let pressedAgain = false;
    const sampled = Date.now();
    for (;;) {
      await page.waitForTimeout(250);
      const at = Date.now() - sampled;
      const seen = await look();
      samples.push({ at, keyboardOn: seen.keyboardOn, onSend: seen.onSend, onTheBarePage: seen.onTheBarePage, send: seen.send, words: seen.words });
      if (!pressedAgain && at >= 600) { pressedAgain = true; await page.keyboard.press("Enter"); }
      if (name === "slow-save" && await form.first().isVisible().catch(() => false)) break;
      if (name === "refused-save" && seen.words.length > 0 && at >= 2500) break;
      if (at > 15000) break;
    }
    row.steps.push({ what: "Enter pressed; sampled every quarter of a second", pressedAgainAt: "about 600 ms", samples: samples.length === 0 ? [] : samples, savesDuring: api.saves.length - savesBefore, formOpen: await form.first().isVisible().catch(() => false) });
    await shot(name === "slow-save" ? "form" : "stopped");
    row.steps.push({ what: "after", ...(await look()) });
  } catch (error) {
    row.failure = String(error?.stack ?? error).slice(0, 900);
    await shot("failure");
  }
  row.unknown = api.unknown;
  row.pageErrors = run.pageErrors;
  rows.push(row);
  writeFileSync(join(OUT, `${LABEL}-${name}-result.json`), `${JSON.stringify(row, null, 1)}\n`);
  console.log(`${name}: ${row.failure === null ? "ran" : `COULD NOT RUN: ${row.failure.split("\n")[0]}`}`);
  await run.finish({ keys: row }).catch(() => undefined);
}
console.log(JSON.stringify(rows, null, 1).slice(0, 9000));
const failed = rows.filter((row) => row.failure !== null);
console.log(`KEYS ${String(rows.length - failed.length)} of ${String(CASES.length)} cases ran`);
process.exit(rows.length === CASES.length && failed.length === 0 ? 0 : 1);
