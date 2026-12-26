// One change of the page, filmed; every frame is judged from the first one in which the page stands: how much of it is the browser's own empty window, where, and are the letters of the hall's name there?
//   node film-ff.mjs --site=... --name=G --kind=screen|today --width=390 --height=844 --goes=12 --hold=<script> --out=<folder>
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { TREE } from "../bench/home.mjs";
const args = Object.fromEntries(process.argv.slice(2).map((one) => { const [k, ...v] = one.replace(/^--/u, "").split("="); return [k, v.join("=")]; }));
const playwright = createRequire(`${TREE}/packages/web/package.json`)("@playwright/test");
const { site, name, kind, hold, out } = args, viewport = { width: Number(args.width), height: Number(args.height) }; mkdirSync(out, { recursive: true });
const browser = await playwright.firefox.launch({ headless: true });
const eyes = await (await (await playwright.chromium.launch({ headless: true, channel: "chromium" })).newContext()).newPage();
const tell = async (what) => (await fetch(`${site}/__${what}`)).text(), sleep = (ms) => new Promise((done) => { setTimeout(done, ms); });
function notes() {
  const list = window.__notes = [], note = (what) => list.push([Math.round(performance.now()), what]);
  new MutationObserver((all) => { for (const m of all) { for (const n of m.removedNodes) if (n.id === "vv-front-door") note("goes"); for (const n of m.addedNodes) if (n.nodeType === 1 && n.closest("#root") && (n.matches(".rooms") || n.querySelector(".rooms"))) note("page"); } }).observe(document, { childList: true, subtree: true });
}
for (let go = 1; go <= Number(args.goes); go += 1) {
  const context = await browser.newContext({ viewport, locale: "en-GB", serviceWorkers: "block", recordVideo: { dir: `${out}/films-${name}`, size: viewport } });
  const page = await context.newPage(); page.setDefaultTimeout(20_000); await page.addInitScript(notes);
  const born = Date.now();
  await tell(`hold?${hold}`); await page.goto(`${site}/`, { waitUntil: "commit" });
  if (kind === "screen") await page.waitForFunction(() => { const i = document.querySelector("#vv-front-door img"); return i !== null && i.complete && i.naturalWidth > 0; });
  else await page.waitForFunction(() => document.body !== null && document.body.innerText.includes("Opening"));
  await sleep(900); await tell("go");
  await page.waitForFunction(() => { const i = document.querySelector("#root .rooms--resolved .rooms__hero img"); return i !== null && i.complete && i.naturalWidth > 0 && document.querySelector("#vv-front-door") === null; });
  await sleep(1200);
  const box = await page.evaluate(() => { const r = document.querySelector("#root .rooms__heroName").getBoundingClientRect(); return [r.left, r.top, Math.min(r.width, 260), r.height].map(Math.round); });
  const [origin, noted] = await page.evaluate(() => [performance.timeOrigin, window.__notes]);
  const film = page.video(); await context.close();
  const file = await film.path(), data = readFileSync(file).toString("base64");
  const seen = await eyes.evaluate(async ([bytes, [bx, by, bw, bh]]) => {
    const video = document.createElement("video"); video.muted = true; video.src = URL.createObjectURL(await (await fetch(`data:video/webm;base64,${bytes}`)).blob());
    const frames = [];
    await new Promise((done, failed) => {
      video.onended = done; video.onerror = () => { failed(new Error("the film does not play")); };
      const next = (_, meta) => { const c = new OffscreenCanvas(video.videoWidth, video.videoHeight); c.getContext("2d").drawImage(video, 0, 0); frames.push({ at: Math.round(meta.mediaTime * 1000), c }); video.requestVideoFrameCallback(next); };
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
  }, [data, box]);
  rmSync(file, { force: true });
  const id = `${name}-${viewport.width}-${go}`, shift = Math.round(origin - born), change = noted.find((n) => n[1] === (kind === "screen" ? "goes" : "page"))?.[0] ?? 0;
  for (const [at, png] of seen.pictures) if (go <= 6) writeFileSync(`${out}/${id}-at-${at}.png`, Buffer.from(png, "base64"));
  writeFileSync(`${out}/${id}.json`, JSON.stringify({ shift, change, box, notes: noted, ...seen, pictures: seen.pictures.map(([at]) => at) }));
  console.log(`FF | ${name} ${viewport.width} | go ${go} | ${seen.frames.length} frames, stands from ${seen.start}, named from ${seen.named}, the change at about ${change + shift} | empty: ${seen.odd.map(([at, share, w]) => `${at - change - shift > 0 ? "+" : ""}${at - change - shift} ms ${share}% ${w === null ? "-" : `x ${w[0]}..${w[2]} y ${w[1]}..${w[3]}`}`).join("; ") || "none"} | nameless: ${seen.nameless.map(([at, lit]) => `${at - change - shift} ms (${lit} of ${seen.final.lit})`).join("; ") || "none"}`);
}
await browser.close(); process.exit(0);
