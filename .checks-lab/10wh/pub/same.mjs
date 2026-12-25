// The standing first screen and the page that takes its place, on a BUILT site: what differs, on which element, and is it ever on the screen?
//   node same.mjs --site=http://localhost:5700 [--dev=http://localhost:5173]
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync } from "node:fs";
import { TREE } from "../bench/home.mjs";
process.env.PW_TEST_SCREENSHOT_NO_FONTS_READY = "1"; // the fonts are held back on purpose
mkdirSync(process.env.PICTURES, { recursive: true });
const args = Object.fromEntries(process.argv.slice(2).map((one) => { const [k, ...v] = one.replace(/^--/u, "").split("="); return [k, v.join("=")]; }));
const { chromium } = createRequire(`${TREE}/packages/web/package.json`)("@playwright/test");
const browser = await chromium.launch({ channel: "chromium", headless: true });
const sleep = (ms) => new Promise((done) => { setTimeout(done, ms); });
const tell = async (what) => { if (args.dev === undefined) await fetch(`${args.site}/__${what}`); };
const eyes = await (await browser.newContext()).newPage();
const differ = (a, b) => eyes.evaluate(async ([one, two]) => {
  const read = async (s) => { const p = await createImageBitmap(await (await fetch(`data:image/png;base64,${s}`)).blob()); const c = new OffscreenCanvas(p.width, p.height).getContext("2d", { willReadFrequently: true }); c.drawImage(p, 0, 0); return c.getImageData(0, 0, p.width, p.height); };
  const [p, q] = [await read(one), await read(two)]; if (p.width !== q.width || p.height !== q.height) return `another size: ${p.width}x${p.height} and ${q.width}x${q.height}`;
  let any = 0, most = 0, far = 0, left = p.width, right = 0, top = p.height, bottom = 0; const rows = new Map(); for (let i = 0; i < p.data.length; i += 4) { const d = Math.max(Math.abs(p.data[i] - q.data[i]), Math.abs(p.data[i + 1] - q.data[i + 1]), Math.abs(p.data[i + 2] - q.data[i + 2])); if (d > 0) any += 1; most = Math.max(most, d); if (d > 8) { far += 1; const x = (i / 4) % p.width, y = Math.floor(i / 4 / p.width); left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y); const row = Math.floor(y / 30) * 30; rows.set(row, (rows.get(row) ?? 0) + 1); } } return `${any} of ${p.width * p.height} pixels differ, most ${most}; by more than 8: ${far}${far > 0 ? `, from ${left},${top} to ${right},${bottom}; by row ${[...rows].map(([y, n]) => `${y}:${n}`).join(" ")}` : ""}`;
}, [a.toString("base64"), b.toString("base64")]);
/** Runs from the start of the page: the colours of every link and word, frame by frame, on whichever screen is there. */
function film() {
  const seen = (window.__film = []); let last = "";
  const look = () => {
    const standing = document.querySelector("#vv-front-door"), root = standing ?? document.querySelector("[data-testid='rooms-home']");
    if (root !== null) {
      const now = [...root.querySelectorAll("a, h1, p, span")].filter((e) => (e.compareDocumentPosition(root.querySelector(".rooms__hero")) & 4) !== 0 || root.querySelector(".rooms__hero").contains(e)).map((e) => { const s = getComputedStyle(e); return `${e.textContent.trim().slice(0, 24)}: ${s.color} on ${s.backgroundColor}`; });
      const text = now.join("|"); if (text !== last) { seen.push({ at: Math.round(performance.now()), screen: standing === null ? "page" : "standing", now }); last = text; }
    }
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
}
/** Every property of every element down to the hall, left as the browser gives it. */
const drawn = (page, root) => page.evaluate((selector) => {
  const screen = document.querySelector(selector), hall = screen.querySelector(".rooms__hero");
  return [...screen.querySelectorAll("*")].filter((e) => e.tagName !== "STYLE" && (hall.contains(e) || (e.compareDocumentPosition(hall) & 4) !== 0)).map((e) => {
    const s = getComputedStyle(e), own = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim() !== "");
    return { what: `${e.tagName.toLowerCase()}.${e.getAttribute("class") ?? ""}`, around: e.contains(hall) && e !== hall, words: own, says: Object.fromEntries([...s].map((n) => [n, s.getPropertyValue(n)])) };
  });
}, root);
for (const [width, height, scale] of [[390, 844, 3], [1440, 900, 1]]) for (const link of ["Ask about a date", "the first way in after the planner"]) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale, locale: "en-GB", serviceWorkers: "block" }); const page = await context.newPage(); await page.addInitScript(film);
  let letIn; const held = new Promise((done) => { letIn = done; });
  if (args.dev !== undefined) { await page.route(/\/src\/pages\/RoomsHomePage\.tsx/u, async (route) => { await held; await route.continue(); }); await page.route("**/*.woff2", (route) => route.abort()); } else await tell("hold?RoomsHomePage-&.woff2");
  await page.goto(`${args.dev ?? args.site}/`, { waitUntil: "commit" });
  await page.waitForFunction(() => { const i = document.querySelector("#vv-front-door img"); return i !== null && i.complete && i.naturalWidth > 0; }); await page.waitForFunction(() => document.querySelector("#vv-bootstrap") === null);
  const target = link === "Ask about a date" ? page.locator("#vv-front-door").getByRole("link", { name: link }) : page.locator("#vv-front-door a.rooms__enter:not(.rooms__enter--plan)");
  await page.keyboard.press("Tab"); await target.focus(); await sleep(700);
  const clip = await page.evaluate(() => { const b = document.querySelector("#vv-front-door .rooms__hero").getBoundingClientRect(); return { x: 0, y: 0, width: innerWidth, height: Math.floor(Math.min(innerHeight, b.bottom)) }; });
  const a = await page.screenshot({ clip }), before = await drawn(page, "#vv-front-door");
  if (args.dev !== undefined) letIn(); else await tell("go?RoomsHomePage-");
  await page.waitForFunction(() => document.querySelector("[data-testid='rooms-home']") !== null && document.querySelector("#vv-front-door") === null); const soon = await page.screenshot({ clip }); await sleep(900);
  const after = await drawn(page, "[data-testid='rooms-home']"), b = await page.screenshot({ clip }), frames = await page.evaluate(() => window.__film);
  const site = args.dev === undefined ? "BUILT" : "DEV", at = `${site} ${width}x${height}, keyboard on ${link}`;
  const name = `${site}-${width}-${link.split(" ")[0]}`.toLowerCase(); writeFileSync(`${process.env.PICTURES}/${name}-standing.png`, a); writeFileSync(`${process.env.PICTURES}/${name}-soon.png`, soon); writeFileSync(`${process.env.PICTURES}/${name}-page.png`, b);
  console.log(`${at} | straight away: ${await differ(a, soon)}`);
  console.log(`${at} | elements ${before.length} and ${after.length} | the picture: ${await differ(a, b)}`);
  const kinds = new Map(); before.forEach((e, i) => { for (const n of new Set([...Object.keys(e.says), ...Object.keys(after[i].says)])) if (e.says[n] !== after[i].says[n]) { const k = n.startsWith("--") ? "a name (--), draws nothing by itself" : `${n}: ${e.says[n]} -> ${after[i].says[n]}`; const w = `${e.what}${e.around ? " (around the hall)" : ""}${e.words ? " (has words)" : " (no words of its own)"}`; if (!kinds.has(k)) kinds.set(k, new Set()); kinds.get(k).add(w); } });
  for (const [k, w] of kinds) console.log(`${at} | differs | ${k.slice(0, 220)} | on ${w.size}: ${[...w].slice(0, 5).join("; ")}`);
  let last = null; const first = frames[0]?.at; const changes = [];
  for (const f of frames) { if (last !== null) { const moved = f.now.filter((x, i) => x !== last.now[i]); changes.push(`${f.at - first} ms ${last.screen === f.screen ? f.screen : `${last.screen} to ${f.screen}`}: ${moved.slice(0, 2).join(", ")}${moved.length > 2 ? ` and ${moved.length - 2} more` : ""}`); } last = f; }
  console.log(`${at} | colours changed ${changes.length} times after the first frame`); for (const c of changes.slice(0, 40)) console.log(`${at} |   ${c}`);
  await tell("go"); await context.close();
}
await browser.close();
