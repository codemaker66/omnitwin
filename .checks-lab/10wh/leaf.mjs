// How long until the leaflet's first sheet, and the whole leaflet, have their pictures; the old page and the new one in turns.
//   node leaf.mjs <device> <runs> <old port> <new port> [--page=/trades-house/leaflet] [--drop=silent|offline] [--label=..]
import { createRequire } from "node:module"; import fs from "node:fs"; import os from "node:os"; import path from "node:path";
const LAB = process.env.TENX_HOME, TREE = process.env.TENX_TREE;
const [device, runs, oldPort, newPort, ...rest] = process.argv.slice(2);
const opt = Object.fromEntries(rest.map((x) => { const [k, v] = x.replace(/^--/u, "").split("="); return [k, v]; }));
const { chromium } = createRequire(`${TREE}/packages/web/package.json`)("@playwright/test"); const spki = fs.readFileSync(`${LAB}/bench/cert/spki.txt`, "utf8");
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true };
const LYING = { ...PHONE, viewport: { width: 844, height: 390 } };
const D = { office: [{ viewport: { width: 1440, height: 900 } }, 1], phone: [PHONE, 4], oldphone: [PHONE, 6], "phone-lying": [LYING, 4], "oldphone-lying": [LYING, 6] }[device];
const where = opt.page ?? "/trades-house-media/leaflet.html"; const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
/** In every document before its own scripts: which pictures the page draws first, when they are there, when the large ones take over, what moved. */
function watch() {
  const w = window.__leaf = { shift: 0, blocked: 0, swapped: null, first: null, shiftBefore: null };
  const seen = (type, take) => new PerformanceObserver((l) => { for (const e of l.getEntries()) take(e); }).observe({ type, buffered: true });
  seen("layout-shift", (e) => { w.shift += e.value; }); seen("longtask", (e) => { w.blocked += e.duration - 50; });
  document.addEventListener("DOMContentLoaded", () => {
    const sheets = [...document.querySelectorAll(".sheet")]; if (sheets.length === 0) return;
    // currentSrc can still be empty at this moment.
    const chosen = (img) => { const s = img.parentElement.querySelector("source"); return s && matchMedia(s.media).matches ? new URL(s.srcset, document.baseURI).href : img.src; };
    const urls = (sheet) => [...new Set([...sheet.querySelectorAll("*")].flatMap((e) => e.tagName === "IMG" ? [chosen(e)] : [...getComputedStyle(e).backgroundImage.matchAll(/url\("([^"]+)"\)/gu)].map((m) => m[1])).filter((u) => !u.startsWith("data:")))];
    w.first = sheets.map(urls); w.small = document.documentElement.classList.contains("small-pictures");
    new MutationObserver(() => { if (w.small && w.swapped === null && !document.documentElement.classList.contains("small-pictures")) { w.swapped = performance.now(); w.shiftBefore = w.shift; } }).observe(document.documentElement, { attributes: true });
  });
}
const read = () => { const w = window.__leaf; if (!w?.first) return null; const at = new Map(performance.getEntriesByType("resource").map((e) => [e.name, e]));
  const need = [...new Set(w.first.flat())]; const end = (list) => list.every((u) => (at.get(u)?.responseEnd ?? 0) > 0) ? Math.max(...list.map((u) => at.get(u).responseEnd)) : null;
  const bytes = (list) => list.reduce((a, e) => a + e.transferSize, 0); const pics = performance.getEntriesByType("resource").filter((e) => /\.(png|jpe?g|webp|svg)$/u.test(e.name) && !e.name.endsWith("favicon.svg"));
  return { origin: performance.timeOrigin, sheet: end(w.first[0]), whole: end(need), load: performance.getEntriesByType("navigation")[0].loadEventEnd, small: w.small, swapped: w.swapped, shift: w.shift, late: w.shiftBefore === null ? null : w.shift - w.shiftBefore, blocked: w.blocked,
    fit: Number(/[\d.]+/u.exec(document.querySelector(".sheet").style.transform)?.[0] ?? 0), left: Math.round(document.querySelector(".sheet").getBoundingClientRect().left), broken: [...document.images].filter((i) => i.complete && i.naturalWidth === 0).length, firstKb: bytes(need.map((u) => at.get(u)).filter(Boolean)) / 1000, allKb: bytes(pics) / 1000, count: pics.filter((e) => e.transferSize > 0).length }; };
async function visit(context, port, drop) {
  const page = await context.newPage(); const cdp = await context.newCDPSession(page); if (D[1] > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: D[1] });
  await page.addInitScript(watch); const mistakes = []; page.on("pageerror", (e) => mistakes.push(e.message));
  const began = Date.now(); await page.goto(`https://site.localhost:${port}${where}`, { waitUntil: "commit", timeout: 90_000 }); const start = await page.evaluate(() => performance.timeOrigin);
  let r = null, dropped = null;
  while (Date.now() - began < 100_000) {
    await wait(100); const frame = page.frames().find((f) => f.url().endsWith("/leaflet.html")); r = frame ? await frame.evaluate(read).catch(() => null) : null; if (!r) continue;
    if (drop && dropped === null && r.count >= 6) { dropped = Math.round(Date.now() - began);
      if (drop === "silent") await fetch(`http://127.0.0.1:${Number(oldPort) + 50}/shut?ms=10000`); else { await cdp.send("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }); await wait(10_000); await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }); await wait(12_000); } }
    if (r.load > 0 && (r.whole !== null || drop === "offline") && (!r.small || r.swapped !== null || (drop === "offline" && Date.now() - began > 60_000))) break;
  }
  await wait(600); const frame = page.frames().find((f) => f.url().endsWith("/leaflet.html")); r = await frame.evaluate(read); const shift = Math.max(r.shift, await page.evaluate(() => window.__leaf.shift));
  const add = r.origin - start; const ms = (x) => (x === null || x === 0 ? null : Math.round(x + add));
  if (opt.shot) await page.screenshot({ path: `${LAB}/results/${opt.shot}-${port === oldPort ? "old" : "new"}.png`, fullPage: true });
  await page.close(); return { sheet: ms(r.sheet), whole: ms(r.whole), large: r.small ? ms(r.swapped) : null, firstKb: Math.round(r.firstKb), allKb: Math.round(r.allKb), files: r.count, shift: Math.round(shift * 10000) / 10000, movedByTheChange: r.late === null ? undefined : Math.round(r.late * 10000) / 10000, blocked: Math.round(r.blocked), broken: r.broken, fit: Math.round(r.fit * 1000) / 1000, left: r.left, dropped, mistakes: mistakes.length ? mistakes : undefined };
}
const T0 = Date.now(); const step = (...a) => { if (opt.talk) console.log(((Date.now() - T0) / 1000).toFixed(1), ...a); };
const rows = [];
for (let run = 0; run < Number(runs); run += 1) for (const [which, port] of run % 2 ? [["new", newPort], ["old", oldPort]] : [["old", oldPort], ["new", newPort]]) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "leaf-"));
  const context = await chromium.launchPersistentContext(profile, { channel: "chromium", ...D[0], serviceWorkers: "block", args: ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE *.localhost, EXCLUDE 127.0.0.1", `--ignore-certificate-errors-spki-list=${spki}`, "--disable-background-networking"] });
  step("browser");
  for (const again of opt.drop ? [false] : [false, true]) { const row = { which, visit: again ? "again" : "first", ...(await visit(context, port, again ? undefined : opt.drop)) }; rows.push(row); console.log(device, opt.label ?? "", JSON.stringify(row)); }
  await context.close(); fs.rmSync(profile, { recursive: true, force: true });
}
// Every picture once and no more: 24 and the QR code in a wide window, both sets of 24 and the QR code on a phone held upright.
const upright = D[0].viewport.width <= 500; const wrong = opt.drop ? [] : rows.filter((x) => x.visit === "first" && x.files !== (x.which === "new" && upright ? 49 : 25)); const faults = rows.filter((x) => x.which === "new" && (x.broken > 0 || (x.mistakes && !opt.page)));
const mid = (list) => { const a = list.filter((x) => x !== null && x !== undefined).sort((x, y) => x - y); return a.length ? `${a[Math.floor(a.length / 2)]} (${a[0]} to ${a[a.length - 1]})` : "-"; };
for (const v of ["first", "again"]) for (const which of ["old", "new"]) { const r = rows.filter((x) => x.which === which && x.visit === v); if (r.length) console.log("SUM", opt.label ?? "file", opt.drop ?? "", device, v, which, "| first sheet", mid(r.map((x) => x.sheet)), "| whole", mid(r.map((x) => x.whole)), "| large", mid(r.map((x) => x.large)), "| kB first", mid(r.map((x) => x.firstKb)), "all", mid(r.map((x) => x.allKb)), "| moved", mid(r.map((x) => x.shift)), "by the change", mid(r.map((x) => x.movedByTheChange)), "| blocked", mid(r.map((x) => x.blocked)), "| broken", mid(r.map((x) => x.broken)), "| sheet cut off on the left in", r.filter((x) => x.left < 0).length, "of", r.length); }
fs.writeFileSync(`${LAB}/results/leaf-${opt.label ?? "file"}-${device}${opt.drop ? `-${opt.drop}` : ""}.json`, JSON.stringify(rows));

for (const x of wrong) console.log("COUNT NOT as wanted", x.which, x.files); for (const x of faults) console.log("FAULT", x.which, x.broken, x.mistakes);
console.log(wrong.length + faults.length === 0 ? "LEAF as wanted" : "LEAF NOT as wanted"); process.exit(wrong.length + faults.length === 0 ? 0 : 1);
