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
writeFileSync(`${web}/e2e/zz-lab-board-shown.spec.ts`, text + after); 
// The request that the card names has no booking on today's board: pressed, it opens in the list right under the card, and the card goes with the page. From the top, and from where the card is held at the top: where it comes to rest, and what lies over it.
const opened = `
test.afterEach(async ({ page }) => {
  await page.route(API + "/venues/" + VENUE + "/requests?**", (route) => { void route.fulfill({ json: { data: [wanted(2, null, ROOMS[3], "chairs", 10, at("12:57"))] } }); });
  for (const [width, height] of [[390, 844], [390, 664], [360, 640], [320, 568]]) for (const from of [0, 440]) {
    await page.setViewportSize({ width, height }); await page.reload(); const line = page.locator(".dayboard-next button.dayboard-next-line"); await line.waitFor();
    await page.evaluate((top) => { window.scrollTo({ top, behavior: "instant" }); }, from); await line.evaluate((button) => { button.click(); });
    const shown = page.locator(".dayboard-rail-open").first(); await shown.waitFor();
    const rest = await shown.evaluate(async (frame) => {
      const drawn = () => new Promise((done) => { requestAnimationFrame(() => { done(undefined); }); }); let still = 0; let last = -1; const began = performance.now();
      while (still < 30 && performance.now() - began < 5000) { await drawn(); const at = window.scrollY; still = at === last ? still + 1 : 0; last = at; }
      const box = frame.getBoundingClientRect(); const header = document.querySelector(".dashboard-layout-header").getBoundingClientRect(); const card = document.querySelector(".dayboard-next");
      const over = [box.top + 2, box.top + 40, box.top + 90].filter((y) => y >= 0 && y < window.innerHeight).map((y) => { const there = document.elementFromPoint(box.left + box.width / 2, y); return there === null ? "nothing" : frame.contains(there) ? "itself" : String(there.className).slice(0, 40); });
      return { scrolled: Math.round(window.scrollY), frame: [Math.round(box.top), Math.round(box.bottom)], header: [Math.round(header.top), Math.round(header.bottom)], card: [getComputedStyle(card).position, Math.round(card.getBoundingClientRect().top)], over, focus: String(document.activeElement?.className ?? "").slice(0, 40) };
    });
    console.log("LABB " + process.env.LAB_NAME + " NO BOOKING " + String(width) + "x" + String(height) + " from " + String(from) + ": " + JSON.stringify(rest));
    await page.screenshot({ path: process.env.LAB_SHOTS + "/" + process.env.LAB_NAME + "-nobooking-" + String(width) + "x" + String(height) + "-" + String(from) + ".png" });
  }
});
`;

// The same request opened from a link to it (?request=...): this way the page scrolls it to the top. What lies over its first 100 px?
const address = `
test.afterEach(async ({ page }) => {
  await page.route(API + "/venues/" + VENUE + "/requests?**", (route) => { void route.fulfill({ json: { data: [wanted(2, null, ROOMS[3], "chairs", 10, at("12:57"))] } }); });
  await page.route(API + "/requests/53000000-0000-4000-8000-000000000002", (route) => { void route.fulfill({ json: { data: wanted(2, null, ROOMS[3], "chairs", 10, at("12:57")) } }); });
  for (const [width, height] of [[390, 844], [390, 664], [360, 640], [320, 568]]) {
    await page.setViewportSize({ width, height }); await page.goto("/hallkeeper/today?request=53000000-0000-4000-8000-000000000002");
    const shown = page.locator("[data-request-card]").first(); await shown.waitFor({ timeout: 15_000 });
    const rest = await shown.evaluate(async (frame) => {
      const drawn = () => new Promise((done) => { requestAnimationFrame(() => { done(undefined); }); }); let still = 0; let last = -1; let pictures = 0;
      while (still < 45 && pictures < 400) { await drawn(); pictures += 1; const at = window.scrollY; still = at === last ? still + 1 : 0; last = at; }
      const box = frame.getBoundingClientRect(); const header = document.querySelector(".dashboard-layout-header").getBoundingClientRect(); const card = document.querySelector(".dayboard-next");
      const over = [2, 40, 90, 110].map((down) => { const there = document.elementFromPoint(box.left + box.width / 2, box.top + down); return there === null ? "nothing" : frame.contains(there) ? "itself" : String(there.className).slice(0, 40); });
      return { scrolled: Math.round(window.scrollY), pageEnd: document.documentElement.scrollHeight - window.innerHeight, frame: [Math.round(box.top), Math.round(box.bottom)], header: [Math.round(header.top), Math.round(header.bottom)], card: card === null ? null : [getComputedStyle(card).position, card.getAttribute("data-opened"), Math.round(card.getBoundingClientRect().top)], over, named: frame.closest("section")?.getAttribute("aria-label") ?? "" };
    });
    console.log("LABB " + process.env.LAB_NAME + " FROM ITS ADDRESS " + String(width) + "x" + String(height) + ": " + JSON.stringify(rest));
    await page.screenshot({ path: process.env.LAB_SHOTS + "/" + process.env.LAB_NAME + "-address-" + String(width) + "x" + String(height) + ".png" });
  }
  // The header's two menus, at the top and after a small scroll: wholly in the window, and above the board.
  for (const [width, height] of [[390, 844], [320, 568]]) for (const from of [0, 60]) for (const name of ["More", "Account: E2E Hallkeeper"]) {
    await page.setViewportSize({ width, height }); await page.goto("/hallkeeper/today"); await page.locator(".dayboard-next").waitFor();
    await page.evaluate((top) => { window.scrollTo({ top, behavior: "instant" }); }, from); const button = page.getByRole("button", { name, exact: true }); await button.evaluate((one) => { one.click(); });
    const menu = await page.evaluate(() => { const shown = [...document.querySelectorAll(".dashboard-layout-popover")].find((one) => one.getBoundingClientRect().height > 0); if (shown === undefined) return null; const box = shown.getBoundingClientRect();
      const points = [[box.left + 4, box.top + 4], [box.right - 4, box.top + 4], [box.left + box.width / 2, box.top + box.height / 2], [box.left + 4, Math.min(box.bottom, window.innerHeight) - 4]];
      return { box: [Math.round(box.left), Math.round(box.top), Math.round(box.right), Math.round(box.bottom)], window: [window.innerWidth, window.innerHeight], ownAtFourPoints: points.map(([x, y]) => shown.contains(document.elementFromPoint(x, y))), header: Math.round(document.querySelector(".dashboard-layout-header").getBoundingClientRect().height) }; });
    console.log("LABB " + process.env.LAB_NAME + " MENU " + name.slice(0, 7) + " " + String(width) + "x" + String(height) + " from " + String(from) + ": " + JSON.stringify(menu));
  }
  // What the rule costs: the same made-up live updates with the rule and without it, in turns, on a processor slowed down four times.
  await page.setViewportSize({ width: 390, height: 844 }); await page.goto("/hallkeeper/today"); await page.locator(".dayboard-next").waitFor(); await page.waitForTimeout(1500);
  const client = await page.context().newCDPSession(page); await client.send("Performance.enable"); await client.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  const styled = async () => (await client.send("Performance.getMetrics")).metrics.find((one) => one.name === "RecalcStyleDuration").value * 1000;
  const has = async (on) => page.evaluate((want) => { let done = 0; for (const sheet of document.styleSheets) for (const block of sheet.cssRules) { if (!(block instanceof CSSMediaRule)) continue;
    for (let i = block.cssRules.length - 1; i >= 0; i -= 1) if ((block.cssRules[i].selectorText ?? "").startsWith(".dashboard-layout-header:has(~ .dashboard-layout-main")) { window.__rule = { block, text: block.cssRules[i].cssText }; if (!want) { block.deleteRule(i); done += 1; } else done += 1; } }
    if (want && done === 0 && window.__rule !== undefined) { window.__rule.block.insertRule(window.__rule.text, 0); done = 1; } return done; }, on);
  const spent = { with: [], without: [] };
  for (let turn = 0; turn < 12; turn += 1) { const on = turn % 2 === 0; const found = await has(on); if (found === 0) { console.log("LABB " + process.env.LAB_NAME + " COST: no such rule in the page"); break; } await page.evaluate(() => document.body.getBoundingClientRect().height); const from = await styled();
    await page.evaluate(() => { const card = document.querySelector(".dayboard-next"); const list = document.querySelector(".dayboard-rail-list") ?? document.querySelector(".dayboard-rail"); const room = document.querySelector(".dayboard-room"); const line = document.querySelector(".dayboard-next-line");
      for (let i = 0; i < 200; i += 1) { card.setAttribute("data-urgent", i % 2 === 0 ? "true" : "false"); line.textContent = "waiting " + String(i) + " min"; room.classList.toggle("is-lead"); const more = document.createElement("li"); more.className = "dayboard-rail-item"; list.append(more); document.body.getBoundingClientRect(); more.remove(); document.body.getBoundingClientRect(); } });
    (on ? spent.with : spent.without).push((await styled() - from) / 200); }
  const middle = (all) => { const row = [...all].sort((a, b) => a - b); return row.length === 0 ? null : Number(((row[Math.floor((row.length - 1) / 2)] + row[Math.ceil((row.length - 1) / 2)]) / 2).toFixed(3)); };
  console.log("LABB " + process.env.LAB_NAME + " COST of styles for one live update, 4x slowed, ms: with the rule " + String(middle(spent.with)) + " (" + spent.with.map((one) => one.toFixed(2)).join(" ") + "), without " + String(middle(spent.without)) + " (" + spent.without.map((one) => one.toFixed(2)).join(" ") + ")");
});
`;
const long = "\ntest.describe.configure({ timeout: 150_000 }); // many page loads in one hook\n";
writeFileSync(`${web}/e2e/zz-lab-board-opened.spec.ts`, text + long + opened); writeFileSync(`${web}/e2e/zz-lab-board-address.spec.ts`, text + long + address); console.log("written");
