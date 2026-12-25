// Opens the tour on a narrow line, waits for the sharp view, walks. One line of JSON for each go; everything asked for goes to results/.
// node walk.mjs --as=<variant> --site=<port of the site> --pics=<port of the pictures> --line=<oldphone|phone|narrow|office> --steps=10 --stay=1500 --lane=<0..5> --go=<n> [--held] [--again] [--shots] [--flags=a,b]
import { createRequire } from "node:module"; import { spawn } from "node:child_process"; import fs from "node:fs"; import path from "node:path"; import os from "node:os";
const o = Object.fromEntries(process.argv.slice(2).map((a) => { const [k, ...v] = a.replace(/^--/u, "").split("="); return [k, v.length ? v.join("=") : "yes"]; }));
const LAB = process.env.TENX_HOME, TREE = process.env.TENX_TREE; const { chromium } = createRequire(`${TREE}/packages/web/package.json`)("@playwright/test"); const spki = fs.readFileSync(`${LAB}/bench/cert/spki.txt`, "utf8");
const LINES = { oldphone: [1.6, 150, 6, true], phone: [9, 60, 4, true], narrow: [9, 60, 1, false], office: [50, 20, 1, false], fastphone: [50, 40, 4, true] };
const [mbps, rtt, slower, phone] = LINES[o.line]; const lane = Number(o.lane ?? 0), A = 9500 + lane * 10, B = A + 1; const name = `${o.line}-${o.as}${o.held ? "-held" : ""}-${o.go ?? 1}`;
const line = spawn("node", [`${LAB}/narrow.mjs`, String(mbps), String(rtt), `${A}=127.0.0.1:${o.site}`, `${B}=127.0.0.1:${o.pics}`], { stdio: ["ignore", "pipe", "inherit"] }); await new Promise((r) => line.stdout.once("data", r));
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "tour-"));
const context = await chromium.launchPersistentContext(profile, { channel: "chromium", headless: true, serviceWorkers: "block", locale: "en-GB",
  ...(phone ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Mobile Safari/537.36" } : { viewport: { width: 1440, height: 900 } }),
  args: [`--host-resolver-rules=MAP venviewer.com:443 127.0.0.1:${A}, MAP twin.venviewer.com:443 127.0.0.1:${B}, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`, `--ignore-certificate-errors-spki-list=${spki}`, "--disable-quic", "--disable-background-networking", "--enable-unsafe-swiftshader", "--use-angle=swiftshader"] });
await context.addInitScript((flags) => {
  window.__TOUR = Object.fromEntries(flags.map((f) => [f, true])); window.__tiers = []; window.__arrived = []; window.__keys = []; window.__long = []; window.__frames = null;
  const push = history.pushState; history.pushState = function pushState(...a) { const r = push.apply(this, a); window.__arrived.push([new URL(location.href).searchParams.get("node"), performance.now()]); return r; };
  window.addEventListener("keydown", (e) => { if (!e.repeat) window.__keys.push(performance.now()); }, true);
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__long.push([Math.round(e.startTime), Math.round(e.duration)]); }).observe({ type: "longtask", buffered: true }); } catch { /* not known here */ }
}, (o.flags ?? "").split(",").filter(Boolean));
const row = { as: o.as, line: o.line, go: Number(o.go ?? 1) }; const files = new Map(); let zero = null, wire = 0; const mistakes = [];
const watch = async (page) => { const cdp = await context.newCDPSession(page); zero = null; wire = 0; files.clear();
  page.on("pageerror", (e) => mistakes.push(String(e.message).slice(0, 160)));
  cdp.on("Network.requestWillBeSent", (e) => { zero ??= e.timestamp; files.set(e.requestId, { url: e.request.url, asked: Math.round((e.timestamp - zero) * 1000), got: 0 }); });
  cdp.on("Network.responseReceived", (e) => { const f = files.get(e.requestId); if (f) { f.kept = e.response.fromDiskCache === true; f.status = e.response.status; } });
  cdp.on("Network.dataReceived", (e) => { const f = files.get(e.requestId); if (f) { const n = e.encodedDataLength || (f.kept ? 0 : e.dataLength); f.got += n; wire += n; } });
  cdp.on("Network.loadingFinished", (e) => { const f = files.get(e.requestId); if (f) f.there = Math.round((e.timestamp - zero) * 1000); });
  cdp.on("Network.loadingFailed", (e) => { const f = files.get(e.requestId); if (f) { f.ended = Math.round((e.timestamp - zero) * 1000); f.why = e.errorText; } });
  await cdp.send("Network.enable"); if (slower > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: slower }); return cdp; };
const until = (page, test, arg, ms = 120_000) => page.waitForFunction(test, arg, { polling: 25, timeout: ms }).then((h) => h.jsonValue());
const open = async (page) => { await page.goto("https://venviewer.com/tour", { waitUntil: "commit", timeout: 90_000 });
  const preview = await until(page, () => window.__tiers.find((t) => t[1] === "preview")?.[2] ?? null); const sharp = await until(page, () => window.__tiers.find((t) => t[1] === "base")?.[2] ?? null); return { preview: Math.round(preview), sharp: Math.round(sharp), wireAtSharpKb: Math.round(wire / 1000), node: await page.evaluate(() => window.__tiers[0][0]) }; };
const listed = () => [...files.values()].filter((f) => /^https/u.test(f.url)).map((f) => ({ ...f, url: f.url.replace("https://venviewer.com", "").replace("https://twin.venviewer.com/trades-hall/", "T:").replace("tiles/", "") }));
const pictures = (list) => list.filter((f) => f.url.startsWith("T:")).map((f) => `   ${f.url.slice(2)} asked ${f.asked} ${f.there !== undefined ? `there ${f.there}` : `stopped ${f.ended ?? "-"} ${f.why ?? ""}`} ${Math.round(f.got / 1000)} kB${f.kept ? " kept" : ""}${f.status && f.status !== 200 ? ` ${f.status}` : ""}`);
try {
  const page = await context.newPage(); await watch(page); Object.assign(row, await open(page));
  row.ownFile = listed().find((f) => f.url.includes(`${row.node}/equirect_4096`))?.there; row.ownAsked = listed().find((f) => f.url.includes(`${row.node}/equirect_4096`))?.asked;
  if (o.shots) { await page.waitForTimeout(6000); await page.screenshot({ path: `${LAB}/results/${name}-open.png` }); }
  await page.waitForTimeout(Number(o.stay ?? 1500));
  const steps = []; row.steps = steps;
  if (o.held) {
    await page.evaluate(() => { window.__frames = []; const f = (t) => { if (window.__frames === null) return; window.__frames.push(t); requestAnimationFrame(f); }; requestAnimationFrame(f); });
    await page.keyboard.down("ArrowUp"); let had = -1; for (;;) { await page.waitForTimeout(1500); const n = await page.evaluate(() => window.__arrived.length); if (n === had || n >= 12) break; had = n; } await page.keyboard.up("ArrowUp");
    await until(page, () => { const last = window.__arrived.at(-1); return last !== undefined && window.__tiers.some((t) => t[0] === last[0] && t[1] === "base"); });
    row.held = await page.evaluate(() => { const start = window.__keys[0], end = window.__arrived.at(-1)[1]; const frames = window.__frames.filter((t) => t >= start && t <= end); window.__frames = null; const gaps = frames.slice(1).map((t, i) => t - frames[i]).sort((a, b) => a - b); const at = (q) => Math.round(gaps[Math.floor((gaps.length - 1) * q)] ?? 0);
      const views = window.__arrived.map(([node, t], i) => { const from = i === 0 ? start : window.__arrived[i - 1][1]; const p = window.__tiers.find((x) => x[0] === node && x[1] === "preview")?.[2], b = window.__tiers.find((x) => x[0] === node && x[1] === "base")?.[2]; return { node, took: Math.round(t - from), preview: p === undefined ? null : Math.round(p - from), sharp: b === undefined ? null : Math.round(b - from) }; });
      return { views, seconds: Math.round(end - start) / 1000, lastSharpAfterStop: Math.max(0, views.at(-1).sharp - views.at(-1).took), gapMiddle: at(0.5), gap95: at(0.95), gapMost: at(1), over100: gaps.filter((g) => g > 100).length, long: window.__long.filter(([s]) => s >= start && s <= end).map(([, d]) => d).sort((a, b) => b - a).slice(0, 5) }; });
  } else for (let k = 0; k < Number(o.steps ?? 10); k += 1) {
    const before = await page.evaluate(() => window.__arrived.length); await page.keyboard.press("ArrowUp");
    const [node, arrived] = await until(page, (n) => window.__arrived[n] ?? null, before, 20_000);
    const step = await until(page, ([id, at]) => { const from = window.__keys.at(-1); const b = window.__tiers.find((t) => t[0] === id && t[1] === "base"); const p = window.__tiers.find((t) => t[0] === id && t[1] === "preview"); return b === undefined ? null : { sharp: Math.round(Math.max(b[2], at) - from), arrived: Math.round(at - from), preview: p === undefined ? null : Math.round(p[2] - from) }; }, [node, arrived]);
    steps.push({ node, ...step }); if (o.shots && k === 2) { await page.waitForTimeout(3000); await page.screenshot({ path: `${LAB}/results/${name}-step3.png` }); } await page.waitForTimeout(Number(o.stay ?? 1500));
  }
  row.wireEndKb = Math.round(wire / 1000); row.files = listed(); row.long = await page.evaluate(() => window.__long);
  if (o.again) { await page.close(); const second = await context.newPage(); await watch(second); row.again = await open(second); await second.close(); }
} catch (e) { row.failed = String(e.message).split("\n")[0].slice(0, 200); for (const p of context.pages()) await p.screenshot({ path: `${LAB}/results/${name}-failed.png` }).catch(() => undefined); row.files ??= listed(); }
row.mistakes = mistakes; const sharp = (row.steps ?? []).map((s) => s.sharp).sort((a, b) => a - b);
console.log(JSON.stringify({ as: row.as, line: row.line, go: row.go, preview: row.preview, sharp: row.sharp, ownAsked: row.ownAsked, ownFile: row.ownFile, kbAtSharp: row.wireAtSharpKb, stepMiddle: sharp[Math.floor((sharp.length - 1) / 2)], stepMost: sharp.at(-1), steps: (row.steps ?? []).map((s) => s.sharp).join(" "), previews: (row.steps ?? []).map((s) => s.preview).join(" "), kbEnd: row.wireEndKb, again: row.again, held: row.held && { ...row.held, views: row.held.views.map((v) => `${v.took}/${v.preview}/${v.sharp}`).join(" ") }, failed: row.failed, mistakes: mistakes.length ? mistakes : undefined }));
if (row.go === 1) console.log(pictures(row.files ?? []).slice(0, 26).join("\n"));
fs.writeFileSync(`${LAB}/results/${name}.json`, JSON.stringify(row)); await context.close(); line.kill(); fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
