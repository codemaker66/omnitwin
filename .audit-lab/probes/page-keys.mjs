// Audit lab: four rules of a real browser the ribbon leans on, on a page of our own. Run from packages/web, where the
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
} finally {
  await browser.close();
}
process.exit(wrong === 0 ? 0 : 1);
