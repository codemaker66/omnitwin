// make-specs.mjs <packages/web>: from the repository's day-board.spec.ts, as it stands in this tree (with the stronger check): the same file under another name, for many goes, and a copy whose phone case goes on to say, at four sizes, what lies over the next action as the page is scrolled, with pictures.
import { readFileSync, writeFileSync } from "node:fs";
const web = process.argv[2]; const text = readFileSync(`${web}/e2e/day-board.spec.ts`, "utf8").replaceAll("\r\n", "\n");
writeFileSync(`${web}/e2e/zz-lab-board.spec.ts`, text);
const after = `
test.afterEach(async ({ page }) => {
  const shot = async (name) => { await page.waitForTimeout(150); await page.screenshot({ path: process.env.LAB_SHOTS + "/" + process.env.LAB_NAME + "-" + name + ".png" }); };
  for (const [width, height] of [[390, 844], [320, 568], [768, 1024], [1440, 900]]) {
    await page.setViewportSize({ width, height }); const size = String(width) + "x" + String(height);
    const seen = await page.evaluate(async () => {
      const pause = () => new Promise((done) => { requestAnimationFrame(() => { requestAnimationFrame(() => { done(undefined); }); }); });
      const header = document.querySelector(".dashboard-layout-header"); const card = document.querySelector(".dayboard-next"); const room = document.documentElement.scrollHeight - window.innerHeight; const rows = [];
      for (let to = 0; to < room + 40; to += 40) {
        window.scrollTo({ top: Math.min(to, room), behavior: "instant" }); await pause(); const a = header.getBoundingClientRect(); const b = card.getBoundingClientRect();
        rows.push({ at: Math.round(window.scrollY), header: Math.round(a.top), card: Math.round(b.top), over: Math.round(Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top))) });
      }
      return { tall: [Math.round(header.getBoundingClientRect().height), Math.round(card.getBoundingClientRect().height)], rows, layout: document.querySelector(".dayboard").getAttribute("data-layout"), header: getComputedStyle(header).position, card: getComputedStyle(card).position, wide: document.documentElement.scrollWidth };
    });
    const over = seen.rows.filter((row) => row.over > 0); const last = seen.rows[seen.rows.length - 1];
    console.log("LABB " + process.env.LAB_NAME + " " + size + " (" + seen.layout + ", page " + String(seen.wide) + " wide): header " + seen.header + " " + String(seen.tall[0]) + ", card " + seen.card + " " + String(seen.tall[1]) + "; " + (over.length === 0 ? "the card never lies under the header" : "under the header from " + String(over[0].at) + " to " + String(over[over.length - 1].at) + ", at most " + String(Math.max(...over.map((row) => row.over))) + " px") + "; at the end (" + String(last.at) + ") header " + String(last.header) + ", card " + String(last.card));
    for (const to of [0, 440, 9999]) { await page.evaluate((top) => { window.scrollTo({ top, behavior: "instant" }); }, to); await shot(size + "-" + String(to)); }
    if (width <= 390) { await page.evaluate(() => { window.scrollTo({ top: 0, behavior: "instant" }); }); await page.getByRole("button", { name: "More", exact: true }).click(); await shot(size + "-more-open");
      const menu = await page.evaluate(() => { const box = [...document.querySelectorAll(".dashboard-layout-popover")].find((one) => one.getBoundingClientRect().height > 0)?.getBoundingClientRect(); return box === undefined ? null : [Math.round(box.left), Math.round(box.top), Math.round(box.right), Math.round(box.bottom)]; }); console.log("LABB " + process.env.LAB_NAME + " " + size + ": More opens at " + JSON.stringify(menu)); await page.keyboard.press("Escape"); }
  }
});
// The same page with the slot of the request opened from its room, so that the next action goes with the page: where what was opened comes to rest, and what lies over its top.
test.afterEach(async ({ page }) => {
  await page.keyboard.press("Escape");
  for (const [width, height] of [[390, 844], [390, 664], [360, 640], [320, 568]]) {
    await page.setViewportSize({ width, height }); await page.evaluate(() => { window.scrollTo({ top: 0, behavior: "instant" }); });
    await page.getByRole("button", { name: /^Chamber dinner,/u }).first().click(); const opened = page.locator(".dayboard-detail-frame").first(); await opened.waitFor();
    const rest = await opened.evaluate(async (frame) => {
      const drawn = () => new Promise((done) => { requestAnimationFrame(() => { done(undefined); }); }); let still = 0; let last = -1; const began = performance.now();
      while (still < 30 && performance.now() - began < 5000) { await drawn(); const at = window.scrollY; still = at === last ? still + 1 : 0; last = at; }
      const box = frame.getBoundingClientRect(); const header = document.querySelector(".dashboard-layout-header").getBoundingClientRect(); const card = document.querySelector(".dayboard-next"); const there = document.elementFromPoint(box.left + box.width / 2, Math.max(0, box.top) + 2);
      return { scrolled: Math.round(window.scrollY), frame: [Math.round(box.top), Math.round(box.bottom)], header: [Math.round(header.top), Math.round(header.bottom)], card: card === null ? null : [getComputedStyle(card).position, Math.round(card.getBoundingClientRect().top)], over: there === null ? "nothing" : frame.contains(there) ? "itself" : String(there.className).slice(0, 60), focus: String(document.activeElement?.className ?? "").slice(0, 60) };
    });
    console.log("LABB " + process.env.LAB_NAME + " OPENED " + String(width) + "x" + String(height) + ": " + JSON.stringify(rest));
    await page.screenshot({ path: process.env.LAB_SHOTS + "/" + process.env.LAB_NAME + "-opened-" + String(width) + "x" + String(height) + ".png" });
    await page.locator(".dayboard-detail-frame").first().getByRole("button", { name: /^Close/u }).first().click(); await page.locator(".dayboard-detail-frame").waitFor({ state: "detached" });
  }
});

`;
writeFileSync(`${web}/e2e/zz-lab-board-shown.spec.ts`, text + after); console.log("written");
