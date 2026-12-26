// One change of the page, filmed; every frame is judged from the first one in which the page stands: how much of it is the browser's own empty window, where, and are the letters of the hall's name there?
//   node film-faces.mjs --engine=firefox --site=... --name=G --width=390 --height=844 --goes=12 --hold=<script> --out=<folder>
//     --faces=free|late|never   the typefaces come when they are asked for; 700 ms after the change; or not at all
//     --visit=first|second      second: the same browser has been here, with everything that comes with a visit
//     --as=windows              the browser says that it is Firefox on Windows, for which the app has a build of the typefaces of its own
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { TREE } from "../bench/home.mjs";
const args = Object.fromEntries(process.argv.slice(2).map((one) => { const [k, ...v] = one.replace(/^--/u, "").split("="); return [k, v.join("=")]; }));
const playwright = createRequire(`${TREE}/packages/web/package.json`)("@playwright/test");
const { site, name, hold, out } = args, engine = args.engine ?? "firefox", faces = args.faces ?? "free", visit = args.visit ?? "first", viewport = { width: Number(args.width), height: Number(args.height) }; mkdirSync(out, { recursive: true });
const browser = await playwright[engine].launch({ headless: true, ...(engine === "chromium" ? { channel: "chromium" } : {}) });
const AS = args.as === "windows" ? { userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:148.0) Gecko/20100101 Firefox/148.0" } : {};
const eyes = await (await (await playwright.chromium.launch({ headless: true, channel: "chromium" })).newContext()).newPage();
const tell = async (what) => (await fetch(`${site}/__${what}`)).text(), sleep = (ms) => new Promise((done) => { setTimeout(done, ms); });
function notes() {
  const list = window.__notes = [], note = (what) => list.push([Math.round(performance.now()), what]);
  new MutationObserver((all) => { for (const m of all) { for (const n of m.removedNodes) if (n.id === "vv-front-door") note("goes"); for (const n of m.addedNodes) if (n.nodeType === 1 && n.closest("#root") && (n.matches(".rooms") || n.querySelector(".rooms"))) note("page"); } }).observe(document, { childList: true, subtree: true });
  // Where the words stand, in which type, and what the browser counts as a jump. Written down when it changes.
  let was = ""; const places = window.__places = [];
  const look = () => {
    const root = document.querySelector("#vv-front-door") ?? document.querySelector("#root .rooms");
    if (root !== null) {
      const at = (q) => { const e = root.querySelector(q); return e === null ? null : Math.round(e.getBoundingClientRect().top * 10) / 10; }, h1 = root.querySelector(".rooms__heroName");
      const now = JSON.stringify([root.id === "" ? "page" : "screen", h1 === null ? "" : getComputedStyle(h1).fontFamily.slice(0, 18), at(".rooms__heroName"), at(".rooms__heroLede"), at(".rooms__heroActions a"), at("h2")]);
      if (now !== was) { places.push([Math.round(performance.now()), now]); was = now; }
    }
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
  window.__jumps = []; try { new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__jumps.push([Math.round(e.startTime), Math.round(e.value * 1e5) / 1e5]); }).observe({ type: "layout-shift", buffered: true }); } catch { /* only Chrome counts them */ }
  window.__faces = []; new PerformanceObserver((l) => { for (const e of l.getEntries()) if (e.name.includes(".woff2")) window.__faces.push([e.name.split("/").at(-1).replace(/-[\w-]{8}\.woff2$/, ""), Math.round(e.startTime), Math.round(e.responseEnd), e.transferSize]); }).observe({ type: "resource", buffered: true });
}
for (let go = 1; go <= Number(args.goes); go += 1) {
  const context = await browser.newContext({ viewport, locale: "en-GB", ...AS, serviceWorkers: "block", recordVideo: { dir: `${out}/films-${name}`, size: viewport } });
  const filmed = Date.now(), page = await context.newPage(); page.setDefaultTimeout(20_000); await page.addInitScript(notes);
  if (visit === "second") { await tell("go"); await page.goto(`${site}/`); await page.waitForFunction(() => document.querySelector("#root .rooms--resolved") !== null && [...document.fonts].some((f) => f.status === "loaded") && ![...document.fonts].some((f) => f.status === "loading")); await sleep(700); await page.goto("about:blank"); await sleep(300); }
  const born = Date.now();
  await tell(`hold?${hold}${faces === "free" ? "" : "&.woff2"}`); await page.goto(`${site}/`, { waitUntil: "commit" });
  await page.waitForFunction(() => { const i = document.querySelector("#vv-front-door img"); return i !== null && i.complete && i.naturalWidth > 0; });
  const type = await page.evaluate(() => document.querySelector("#vv-front-door").classList.contains("has-faces") ? "the site's faces" : "the browser's own type");
  await sleep(900); await tell(faces === "free" ? "go" : `go?${hold}`);
  await page.waitForFunction(() => { const i = document.querySelector("#root .rooms--resolved .rooms__hero img"); return i !== null && i.complete && i.naturalWidth > 0 && document.querySelector("#vv-front-door") === null; });
  if (faces === "late") { await sleep(700); await tell("go"); }
  await sleep(1200);
  const box = await page.evaluate(() => { const r = document.querySelector("#root .rooms__heroName").getBoundingClientRect(); return [r.left, r.top, Math.min(r.width, 260), r.height].map(Math.round); });
  const [origin, noted, places, jumps, fetched] = await page.evaluate(() => [performance.timeOrigin, window.__notes, window.__places, window.__jumps, window.__faces]);
  const film = page.video(); await context.close(); await tell("go");
  const file = await film.path(), data = readFileSync(file).toString("base64");
  const seen = await eyes.evaluate(async ([bytes, [bx, by, bw, bh], from]) => {
    const video = document.createElement("video"); video.muted = true; video.src = URL.createObjectURL(await (await fetch(`data:video/webm;base64,${bytes}`)).blob());
    const frames = [];
    await new Promise((done, failed) => {
      video.onended = done; video.onerror = () => { failed(new Error("the film does not play")); };
      const next = (_, meta) => { const c = new OffscreenCanvas(video.videoWidth, video.videoHeight); c.getContext("2d").drawImage(video, 0, 0); if (meta.mediaTime * 1000 >= from) frames.push({ at: Math.round(meta.mediaTime * 1000) - from, c }); video.requestVideoFrameCallback(next); };
      video.requestVideoFrameCallback(next); void video.play();
    });
    const look = ({ c }) => {
      const { width: w, height: h } = c, d = c.getContext("2d").getImageData(0, 0, w, h).data; let empty = 0, all = 0; const rows = [];
      for (let y = 2; y < h; y += 4) { let of = 0, n = 0, left = w, right = 0; for (let x = 2; x < w; x += 4) { const i = (y * w + x) * 4; all += 1; n += 1; if (d[i] > 245 && d[i + 1] > 245 && d[i + 2] > 247) { empty += 1; of += 1; left = Math.min(left, x); right = Math.max(right, x); } } if (of > n * 0.3) rows.push([y, left, right]); }
      let lit = 0; for (let y = by; y < Math.min(h, by + bh); y += 1) for (let x = bx; x < Math.min(w, bx + bw); x += 1) { const i = (y * w + x) * 4; if (d[i] > 190 && d[i + 1] > 180 && d[i + 2] > 165) lit += 1; }
      return { empty: empty / all, lit, where: rows.length === 0 ? null : [Math.min(...rows.map((r) => r[1])) - 2, rows[0][0] - 2, Math.max(...rows.map((r) => r[2])) + 2, rows.at(-1)[0] + 2] };
    };
    const looks = frames.map(look), final = looks.at(-1);
    const png = async (c) => { const b = new Uint8Array(await (await c.convertToBlob({ type: "image/png" })).arrayBuffer()); let s = ""; for (const x of b) s += String.fromCharCode(x); return btoa(s); };
    const start = looks.findIndex((l) => l.empty < 0.02), named = looks.findIndex((l) => l.empty < 0.02 && l.lit > final.lit * 0.6);
    const odd = looks.map((l, i) => i).filter((i) => i > start && looks[i].empty > final.empty + 0.03), nameless = looks.map((l, i) => i).filter((i) => i > named && named >= 0 && looks[i].empty <= final.empty + 0.03 && looks[i].lit < final.lit * 0.4);
    const keep = [...new Set([...odd.slice(0, 3), ...nameless.slice(0, 3)])];
    return { frames: looks.map((l, i) => [frames[i].at, Math.round(l.empty * 1000) / 1000, l.lit, l.where]), start: frames[start]?.at, named: frames[named]?.at, final, odd: odd.map((i) => [frames[i].at, Math.round(looks[i].empty * 100), looks[i].where]), nameless: nameless.map((i) => [frames[i].at, looks[i].lit]), pictures: await Promise.all(keep.map(async (i) => [frames[i].at, await png(frames[i].c)])) };
  }, [data, box, visit === "second" ? Math.max(0, born - filmed) : 0]);
  rmSync(file, { force: true });
  const id = `${name}-${engine}-${faces}-${visit}${args.as === undefined ? "" : "-windows"}-${viewport.width}-${go}`, shift = Math.round(origin - born), change = noted.find((n) => n[1] === "goes")?.[0] ?? 0;
  for (const [at, png] of seen.pictures) if (go <= 4) writeFileSync(`${out}/${id}-at-${at}.png`, Buffer.from(png, "base64"));
  writeFileSync(`${out}/${id}.json`, JSON.stringify({ shift, change, box, type, places, jumps, fetched, notes: noted, ...seen, pictures: seen.pictures.map(([at]) => at) }));
  const after = (list) => list.filter(([at]) => at >= change - 30);
  console.log(`FACES | ${id} | the screen stands in ${type} | the name missing at ${seen.nameless.map(([at]) => at - change - shift).join(" ") || "no time"} ms after the change | faces ${fetched.filter(([n]) => n.includes("core")).map(([n, a, b, size]) => `${n} ${a - change}..${b - change} ${size} bytes`).join(", ") || "none"} | jumps ${after(jumps).map(([at, v]) => `${at - change}:${v}`).join(" ") || "-"} | places ${after(places).map(([at, what]) => `${at - change}: ${what}`).join(" / ").replaceAll('"', "")}`);
}
await browser.close(); process.exit(0);
