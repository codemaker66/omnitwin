// Audit lab: seven rules of a real browser the ribbon leans on, on pages of our own. Run from packages/web, where the
// browser driver is installed. Prints one line per rule and keeps them under LAB_OUT/notes/page-keys.jsonl.
import { appendFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(`${process.cwd()}/`);
const { chromium } = require("@playwright/test");
const dir = `${process.env.LAB_OUT ?? "."}/notes`;
mkdirSync(dir, { recursive: true });
const keep = (id, data) => { const line = JSON.stringify({ id, data }); appendFileSync(`${dir}/page-keys.jsonl`, line + String.fromCharCode(10)); console.log(line); };

const browser = await chromium.launch();
let wrong = 0;
try {
  const page = await browser.newPage();
  await page.setContent(`<main>
    <div id="bar" role="button" tabindex="0">the bar</div>
    <form id="form"><input id="field" type="text"><button id="set" type="submit">Set</button></form>
    <span id="notice">Moved. <button id="undo" type="button">Undo</button></span>
    <button id="confirm" type="button">Confirm this time</button>
  </main>`);
  await page.evaluate(() => {
    window.seen = [];
    window.submits = 0;
    const name = (target) => (target instanceof Element ? (target.id || target.tagName.toLowerCase()) : "document");
    window.addEventListener("keydown", (event) => { window.seen.push(`${event.key} on ${name(event.target)}`); });
    document.getElementById("undo").addEventListener("click", () => { document.getElementById("notice").remove(); });
    document.getElementById("form").addEventListener("submit", (event) => { event.preventDefault(); window.submits += 1; });
  });
  const seen = () => page.evaluate(() => { const now = window.seen; window.seen = []; return now; });

  // A button that takes itself off the page when it is pressed from the keyboard.
  await page.focus("#undo");
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowRight");
  keep("button-gone-when-pressed", { keys: await seen(), focus: await page.evaluate(() => document.activeElement?.tagName.toLowerCase()) });

  // A focused button that becomes disabled.
  await page.focus("#confirm");
  await page.evaluate(() => { document.getElementById("confirm").disabled = true; });
  await page.keyboard.press("ArrowRight");
  const atOnce = await seen();
  await page.evaluate(() => new Promise((resolve) => { requestAnimationFrame(() => { requestAnimationFrame(resolve); }); }));
  await page.keyboard.press("ArrowRight");
  const later = await seen();
  await page.evaluate(() => { document.getElementById("confirm").disabled = false; });
  await page.keyboard.press("ArrowRight");
  keep("focused-button-disabled", { atOnce, later, onceEnabledAgain: await seen(), focus: await page.evaluate(() => document.activeElement?.tagName.toLowerCase()) });

  // Letters typed into a field that is read-only for a moment.
  await page.focus("#field");
  await page.evaluate(() => { document.getElementById("field").readOnly = true; });
  await page.keyboard.type("1-");
  await page.evaluate(() => { document.getElementById("field").readOnly = false; });
  await page.keyboard.type("5pm");
  const value = await page.inputValue("#field");
  keep("typed-while-read-only", { typed: "1-5pm", value });
  if (value !== "5pm") wrong += 1;

  // Enter in a read-only field whose only button is disabled sends nothing.
  await page.evaluate(() => { document.getElementById("field").readOnly = true; document.getElementById("set").disabled = true; window.submits = 0; });
  await page.focus("#field");
  await page.keyboard.press("Enter");
  keep("enter-in-a-read-only-field", { submits: await page.evaluate(() => window.submits), focus: await page.evaluate(() => document.activeElement?.id) });
  await page.close();

  // A bar that takes the pointer as the ribbon's does: on the press, whatever inside it was pressed, the bar holds it.
  const withABar = async (options) => {
    const own = await browser.newPage(options);
    await own.setContent(`<main style="margin:0"><div id="bar" role="button" tabindex="0" style="position:absolute;left:100px;top:100px;width:300px;height:40px;touch-action:none">
      <span id="title" style="display:block;width:200px;height:40px">Hall booking</span></div></main>`);
    await own.evaluate(() => {
      window.seen = [];
      const bar = document.getElementById("bar");
      for (const type of ["pointerdown", "gotpointercapture", "pointermove", "pointerup", "pointercancel", "lostpointercapture"]) {
        bar.addEventListener(type, (event) => { window.seen.push(`${type} on ${event.target.id}, buttons ${event.buttons}`); });
      }
      bar.addEventListener("pointerdown", (event) => { event.preventDefault(); event.stopPropagation(); bar.setPointerCapture(event.pointerId); });
    });
    const events = () => own.evaluate(() => { const now = window.seen; window.seen = []; return now; });
    return { own, events };
  };
  const at = (list, type) => list.findIndex((line) => line.startsWith(type));

  // The mouse: the release comes before the loss of the pointer, so a drag let go is not taken for a drag lost.
  {
    const { own, events } = await withABar({});
    await own.mouse.move(150, 120);
    await own.mouse.down();
    await own.mouse.move(190, 120, { steps: 2 });
    await own.mouse.up();
    const list = await events();
    const right = at(list, "pointerup") >= 0 && at(list, "lostpointercapture") > at(list, "pointerup");
    keep("mouse-release-before-the-loss", { events: list, right });
    if (!right) wrong += 1;

    // A release the page never hears: pressed, moved, let go over another window. Then the mouse is back over the bar
    // with no button down, and clicks once. Which of these tells the page that the drag is over?
    const devtools = await own.context().newCDPSession(own);
    const mouse = (type, x, buttons, button = "none", clickCount = 0) =>
      devtools.send("Input.dispatchMouseEvent", { type, x, y: 120, button, buttons, clickCount, pointerType: "mouse" });
    await mouse("mouseMoved", 150, 0);
    await events();
    await mouse("mousePressed", 150, 1, "left", 1);
    await mouse("mouseMoved", 190, 1, "left");
    const dragging = await events();
    await mouse("mouseMoved", 210, 0);
    const passingOver = await events();
    await mouse("mousePressed", 210, 1, "left", 1);
    await mouse("mouseReleased", 210, 0, "left", 1);
    keep("a-release-the-page-never-hears", { dragging, passingOver, aPlainClickAfterwards: await events() });
    await own.close();
  }

  // A finger: the browser first gives the pointer to what was touched, then the bar takes it. No loss is told before the release.
  {
    const { own, events } = await withABar({ hasTouch: true });
    const devtools = await own.context().newCDPSession(own);
    const finger = (type, x) => devtools.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y: 120, id: 1 }] });
    await finger("touchStart", 150);
    await finger("touchMove", 170);
    await finger("touchMove", 190);
    await finger("touchEnd", 190);
    const list = await events();
    const right = at(list, "pointerup") >= 0 && at(list, "lostpointercapture") > at(list, "pointerup");
    keep("finger-release-before-the-loss", { events: list, right });
    if (!right) wrong += 1;
    await own.close();
  }
} finally {
  await browser.close();
}
process.exit(wrong === 0 ? 0 : 1);
