// Send, when the layout cannot go: does the planner say why, where the person pressed, and can they read it?
//   node journey-send.mjs --build <dist> [--device lap-1366|win-1100|win-960|win-700|phone|phone-320] [--out <dir>] [--label NAME]
//                         [--cases failed-save,offline] [--link]
// The production build against the stand-in API held in memory. A guest's plan; a table is moved with the arrow keys (by
// touch: one is set down on the empty floor) and its save is refused, or the device is offline; then Send is pressed. The
// words are looked for, measured against the window, and probed from the top: what is on the screen at fifteen points
// across them must be the words themselves and not something lying over them; what lies UNDER them must be nothing a
// person presses or reads; and every control beside them must still take a press. Then the fault goes away and Send is
// pressed again. Nothing reaches a real server.
//   --link: the plan is opened by an event link, as a visitor. That shows the schedule card along the foot of a desk
//   window (folded as it opens; the journey measures it folded, then open).
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Run, FakeApi, roundsOfTen } from "./planner-lib.mjs";

function option(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && index + 1 < process.argv.length ? process.argv[index + 1] : fallback;
}
const BUILD = option("build", "dist");
const DEVICE = option("device", "lap-1366");
const OUT = option("out", "send");
const LABEL = option("label", `send-${DEVICE}`);
const CASES = option("cases", "failed-save,offline").split(",");
const LINK = process.argv.includes("--link");
mkdirSync(OUT, { recursive: true });
const ID = "qol-send";
const EVENT = "0e0e0e0e-0000-4000-8000-00000000e001";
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
  const row = { case: name, device: DEVICE, link: LINK, failure: null, steps: [] };
  page.on("dialog", (dialog) => { void dialog.accept().catch(() => undefined); });
  const press = (locator) => (run.touch ? locator.tap() : locator.click());
  const shot = (what) => page.screenshot({ path: join(OUT, `${LABEL}-${name}-${what}.png`) }).catch(() => undefined);
  const form = page.getByRole("dialog").filter({ hasText: /email/iu });
  // The button in its own place: the form, once open, has a button of the same name.
  const send = page.getByTestId(run.touch ? "mobile-planner-topbar" : "save-send-panel").getByRole("button", { name: "Send to Events Team" });
  /** The words about sending, if any are on the page, and whether a person can read them. */
  const said = () => page.evaluate(() => {
    const node = [...document.querySelectorAll("[role=alert], [role=status]")].find((one) => /not sent/iu.test(one.textContent ?? ""));
    if (node === undefined) return null;
    const box = node.getBoundingClientRect();
    // Fifteen points: five across, on three lines down the words.
    const points = [0.2, 0.5, 0.8].flatMap((down) => [0.1, 0.3, 0.5, 0.7, 0.9].map((share) => [box.left + box.width * share, box.top + box.height * down]));
    const across = points.map(([x, y]) => document.elementFromPoint(x, y));
    const named = (one) => one.getAttribute("data-testid") ?? one.getAttribute("aria-label") ?? `${one.tagName.toLowerCase()}:${(one.textContent ?? "").trim().slice(0, 30)}`;
    // What the words lie over: anything under them that a person presses or reads, the room and the words' own frame apart.
    const read = "button, a[href], input, select, textarea, summary, [role=button], [role=alert], [role=status], [role=group], [role=contentinfo], footer, .reference-inspector-dock, .lens-panel, .cockpit-panel, .cockpit-truth";
    const under = points.flatMap(([x, y]) => { const stack = document.elementsFromPoint(x, y); return stack.slice(stack.findIndex((one) => one === node || node.contains(one)) + 1); })
      .filter((one) => !one.contains(node) && one.tagName !== "CANVAS" && one.closest(read) !== null);
    return {
      words: (node.textContent ?? "").trim(), box: { x: Math.round(box.left), y: Math.round(box.top), w: Math.round(box.width), h: Math.round(box.height) },
      insideTheWindow: box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight,
      nothingOverThem: across.every((one) => one !== null && (one === node || node.contains(one))),
      over: [...new Set(across.filter((one) => one !== null && one !== node && !node.contains(one)).map((one) => `${one.tagName.toLowerCase()}.${String(one.className).slice(0, 60)}`))],
      liesOver: [...new Set(under.map(named))].slice(0, 12),
      fontSize: getComputedStyle(node).fontSize,
    };
  });
  /**
   * On a desk: what stands beside the words, and whether each still takes a press. `covered` counts, of five points
   * across a control, those where something else is on top.
   */
  const beside = () => page.evaluate(() => {
    const box = (one) => { if (one === null) return null; const at = one.getBoundingClientRect(); return { x: Math.round(at.left), y: Math.round(at.top), w: Math.round(at.width), h: Math.round(at.height) }; };
    const covered = (one) => {
      if (one === null) return null;
      const at = one.getBoundingClientRect();
      if (at.width <= 0 || at.height <= 0) return null;
      return [0.1, 0.3, 0.5, 0.7, 0.9].filter((share) => { const hit = document.elementFromPoint(at.left + at.width * share, at.top + at.height / 2); return hit === null || (hit !== one && !one.contains(hit)); }).length;
    };
    const panel = document.querySelector("[data-testid=save-send-panel]");
    const button = panel?.querySelector("button") ?? null;
    const words = panel?.querySelector("[role=alert]") ?? null;
    const switches = [...document.querySelectorAll("[role=group][aria-label='View mode'] button")];
    const notice = [...document.querySelectorAll("[role=status]")].find((one) => /couldn't save/iu.test(one.textContent ?? "")) ?? null;
    const card = document.querySelector("footer[aria-label='Your event schedule']");
    const inspector = document.querySelector(".reference-inspector-dock");
    const wordsBox = words === null ? null : words.getBoundingClientRect();
    const buttonBox = button === null ? null : button.getBoundingClientRect();
    return {
      rise: document.documentElement.style.getPropertyValue("--send-words-rise"),
      send: { box: box(button), covered: covered(button) },
      words: { box: box(words), overTheButton: wordsBox !== null && buttonBox !== null && wordsBox.height > 2 && wordsBox.bottom <= buttonBox.top },
      switches: switches.map((one) => ({ name: (one.textContent ?? "").trim(), box: box(one), covered: covered(one) })),
      notice: notice === null ? null : { box: box(notice), keys: [...notice.querySelectorAll("button")].map((one) => ({ name: one.getAttribute("aria-label") ?? (one.textContent ?? "").trim(), covered: covered(one) })) },
      card: card === null ? null : { box: box(card), folded: card.classList.contains("is-collapsed"), key: (() => { const key = card.querySelector("button[aria-expanded]"); return key === null ? null : { name: key.getAttribute("aria-label"), covered: covered(key) }; })() },
      inspector: box(inspector),
      window: { w: innerWidth, h: innerHeight },
    };
  });
  /** Everything else the planner says about saving at that moment. */
  const others = () => page.evaluate(() => [...document.querySelectorAll("[role=alert], [role=status]")]
    .filter((node) => { const box = node.getBoundingClientRect(); return box.width > 1 && box.height > 1; })
    .map((node) => (node.textContent ?? "").replace(/\s+/gu, " ").trim().slice(0, 200)).filter((text) => /sav|offline|retry/iu.test(text) && !/not sent/iu.test(text)));

  try {
    const [round] = roundsOfTen(1, ID);
    api.seed({ id: ID, name: "Send", objects: run.touch ? [] : [{ ...round, id: "a0a0a0a0-0000-4000-8000-000000000001", positionX: "-3.000", positionZ: "-2.500", sortOrder: 1, metadata: { displayLabel: "Table 1" } }] });
    await page.goto(run.url(`/plan/${ID}${LINK ? `?eventId=${EVENT}` : ""}`), { waitUntil: "domcontentloaded", timeout: 90000 });
    await page.getByTestId(run.touch ? "mobile-planner-topbar" : "cockpit-shell").waitFor({ state: "visible", timeout: 90000 });
    const began = Date.now();
    while (!(await page.evaluate(() => document.querySelector("[data-testid=planner-threshold]") === null && !(document.querySelector("[data-testid=planner-behind-threshold]")?.hasAttribute("inert") ?? false)))) {
      if (Date.now() - began > 60000) throw new Error("the arrival curtain did not lift within 60 s");
      await sleep(250);
    }
    await page.waitForTimeout(1000);

    if (name === "failed-save") { api.failSaves = 99; api.failStatus = 503; }
    if (name === "offline") { api.noConnection = true; await run.context.setOffline(true); }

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
      for (let n = 0; n < 4; n += 1) { await page.keyboard.press("ArrowRight"); await page.waitForTimeout(120); }
    }
    await page.waitForTimeout(4500);
    row.steps.push({ what: "the change is made and its save has not gone", said: await said(), others: await others(), ...(run.touch ? {} : { beside: await beside() }) });

    await press(send);
    await page.waitForTimeout(2500);
    row.steps.push({ what: "Send pressed", said: await said(), others: await others(), formOpen: await form.first().isVisible().catch(() => false), buttonReady: await send.isEnabled().catch(() => false), ...(run.touch ? {} : { beside: await beside() }) });
    await shot("stopped");

    // The schedule card, opened: the button and its words stand above it then.
    const cardKey = page.locator("footer[aria-label='Your event schedule'] button[aria-expanded='false']");
    if (!run.touch && LINK && await cardKey.count() === 1) {
      await cardKey.click();
      await page.waitForTimeout(900);
      row.steps.push({ what: "the schedule card opened", said: await said(), others: await others(), beside: await beside() });
      await shot("stopped-card-open");
    }

    api.failSaves = 0;
    if (name === "offline") { api.noConnection = false; await run.context.setOffline(false); }
    await page.waitForTimeout(1500);
    await press(send);
    await form.first().waitFor({ state: "visible", timeout: 15000 });
    await page.waitForTimeout(500);
    row.steps.push({ what: "Send pressed again once saves get through", formOpen: true, said: await said(), heldByTheServer: api.layouts.get(ID).objects.length, ...(run.touch ? {} : { rise: await page.evaluate(() => document.documentElement.style.getPropertyValue("--send-words-rise")) }) });
    await shot("form");
  } catch (error) {
    row.failure = String(error?.stack ?? error).slice(0, 900);
    await shot("failure");
  }
  row.unknown = api.unknown;
  row.pageErrors = run.pageErrors;
  rows.push(row);
  writeFileSync(join(OUT, `${LABEL}-${name}-result.json`), `${JSON.stringify(row, null, 1)}\n`);
  console.log(`${name}: ${row.failure === null ? "ran" : `COULD NOT RUN: ${row.failure.split("\n")[0]}`}`);
  await run.finish({ send: row }).catch(() => undefined);
}
console.log(JSON.stringify(rows, null, 1).slice(0, 9000));
const failed = rows.filter((row) => row.failure !== null);
console.log(`SEND ${String(rows.length - failed.length)} of ${String(CASES.length)} cases ran`);
process.exit(rows.length === CASES.length && failed.length === 0 ? 0 : 1);
