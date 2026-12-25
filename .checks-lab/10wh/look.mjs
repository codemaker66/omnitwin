// Does the candidate mend keep the picture? Both versions really draw the same plan (in software, small window), before and after one chair is moved, and the pictures are compared.
//   node look.mjs --label=look --plan=theatre:229 --sites=http://127.0.0.1:5700,http://127.0.0.1:5702
import { writeFileSync } from "node:fs"; import { chromium, args, OUT, label, wait, results, save, browserArgs, newPage, mouse } from "./shared.mjs";
const browser = await chromium.launch({ channel: "chromium", headless: true, args: browserArgs }); const pictures = {}; const plan = args.plan ?? "theatre:229";
for (const site of args.sites.split(",")) {
  const row = { site, plan }; results.push(row); const tab = await newPage(browser, plan, {}, { noDraw: false, hardware: false }); const { page } = tab; await page.setViewportSize({ width: 730, height: 520 });
  try {
    const began = Date.now(); await page.goto(`${site}/index.html?room=grand-hall`, { waitUntil: "commit" }); await page.waitForFunction(() => window.__lab?.ready?.() === true, undefined, { timeout: 200_000, polling: 500 }); await tab.quiet(60_000); row.there = Date.now() - began;
    const shot = async (name) => { await tab.quiet(60_000); await wait(1500); await page.evaluate(() => { window.__studio.refresh(); }); await tab.quiet(60_000); const png = await page.locator("#stage").screenshot({ timeout: 90_000 }); writeFileSync(`${OUT}/${label}-${results.length}-${name}.png`, png); (pictures[name] ??= []).push(png.toString("base64")); };
    row.draws = await page.evaluate(() => window.__lab.draws); await shot("still");
    const hold = await page.evaluate((k) => window.__lab.movable(k), plan.startsWith("theatre") ? "chair" : "table"); const end = await page.evaluate(({ i, at, dx, dz }) => window.__lab.away(i, at, dx * 4, dz * 4), hold); row.hold = hold; row.from = await page.evaluate((i) => window.__lab.place(i), hold.i);
    await mouse(tab, "mouseMoved", hold.at.x, hold.at.y, false); await mouse(tab, "mousePressed", hold.at.x, hold.at.y, true); await wait(1500);
    for (let k = 1; k <= 4; k += 1) { await mouse(tab, "mouseMoved", hold.at.x + (end.x - hold.at.x) * k / 4, hold.at.y + (end.y - hold.at.y) * k / 4, true); await wait(1500); }
    await page.evaluate(() => { window.__lab.draws = 0; window.__lab.frames.length = 0; }); await mouse(tab, "mouseReleased", end.x, end.y, false); await tab.quiet(60_000); row.dropDraws = await page.evaluate(() => window.__lab.frames.map((f) => f[2]).filter((n) => n > 0));
    row.to = await page.evaluate((i) => window.__lab.place(i), hold.i); await page.keyboard.press("Escape"); await wait(500); await page.keyboard.press("Escape"); await shot("moved");
  } catch (error) { row.failed = String(error.stack ?? error).slice(0, 700); }
  row.faults = tab.faults; console.log(`${label} ${JSON.stringify(row)}`); save(); await tab.context.close();
}
const page = await (await browser.newContext()).newPage();
for (const [name, two] of Object.entries(pictures)) if (two.length === 2) {
  const d = await page.evaluate(async ([a, b]) => { const read = async (s) => { const i = new Image(); i.src = `data:image/png;base64,${s}`; await i.decode(); const c = new OffscreenCanvas(i.width, i.height); const x = c.getContext("2d"); x.drawImage(i, 0, 0); return x.getImageData(0, 0, i.width, i.height); }; const p = await read(a), q = await read(b); if (p.width !== q.width || p.height !== q.height) return { size: [p.width, p.height, q.width, q.height] }; let other = 0, most = 0, bright = 0; for (let i = 0; i < p.data.length; i += 4) { const e = Math.max(Math.abs(p.data[i] - q.data[i]), Math.abs(p.data[i + 1] - q.data[i + 1]), Math.abs(p.data[i + 2] - q.data[i + 2])); if (e) other += 1; if (e > most) most = e; bright += p.data[i]; } return { points: p.data.length / 4, different: other, most, middleRed: Math.round(bright / (p.data.length / 4)) }; }, two);
  results.push({ compare: name, ...d }); console.log(`${label} ${name}: ${JSON.stringify(d)}`);
}
save(); await browser.close();
