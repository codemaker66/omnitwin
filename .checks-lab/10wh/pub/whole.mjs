// "/" filmed from the first moment until the photograph has stood for a second, every frame looked at: once a part of the hall is on the screen, is it ever dark again, when, and for how long?
//   node whole.mjs --line=oldphone --goes=6 before=https://... F=https://... alone=https://...   ("alone": the first screen by itself, the app's own scripts refused)
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { TREE, RESULTS } from "../bench/home.mjs";
const list = process.argv.slice(2), args = Object.fromEntries(list.filter((a) => a.startsWith("--")).map((x) => { const [k, ...v] = x.slice(2).split("="); return [k, v.join("=")]; }));
const sites = list.filter((a) => !a.startsWith("--")).map((x) => { const at = x.indexOf("="); return [x.slice(0, at), x.slice(at + 1)]; });
const playwright = createRequire(`${TREE}/packages/web/package.json`)("@playwright/test");
const size = { width: 390, height: 844 }, out = `${RESULTS}/whole`; mkdirSync(out, { recursive: true });
function clock() {
  const notes = window.__notes = [], note = (what) => { notes.push([Math.round(performance.now()), what]); }, poster = (n) => n.nodeName === "IMG" && n.classList.contains("rooms__heroPoster");
  new MutationObserver((all) => { for (const m of all) {
    for (const n of m.removedNodes) { if (n.id === "vv-front-door") note("first screen goes"); else if (poster(n)) note("old photograph goes"); }
    for (const n of m.addedNodes) { if (n.id === "vv-front-door") note("first screen stands"); else if (n.nodeType === 1 && n.closest("#root") !== null && (n.matches(".rooms") || n.querySelector(".rooms") !== null)) note("page there"); }
  } }).observe(document, { childList: true, subtree: true });
  document.addEventListener("load", (e) => { if (poster(e.target)) note(`photograph whole (${e.target.closest("#root") === null ? "first screen" : "page"} ${e.target.currentSrc.replace(/^.*-(\d+)\.\w+$/u, "$1")})`); }, true);
  document.fonts.addEventListener("loadingdone", () => { note("typefaces"); });
}
const films = [];
for (let go = 1; go <= Number(args.goes); go += 1) for (let i = 0; i < sites.length; i += 1) {
  const [name, site] = sites[(i + go) % sites.length], browser = await playwright.webkit.launch({ headless: true });
  try {
    const context = await browser.newContext({ viewport: size, deviceScaleFactor: 3, locale: "en-GB", timezoneId: "Europe/London", serviceWorkers: "block", ignoreHTTPSErrors: true, recordVideo: { dir: `${out}/films`, size } }), page = await context.newPage();
    const paint = (colour) => page.evaluate((c) => new Promise((done) => { document.documentElement.style.background = c; requestAnimationFrame(() => { requestAnimationFrame(() => { done(Date.now()); }); }); }), colour);
    await page.waitForTimeout(300); const flash = await paint("#00ff00"); await page.waitForTimeout(250); await paint("#ffffff"); await page.waitForTimeout(200);
    await page.addInitScript(clock); if (name === "alone") await page.route(/\/assets\/index-[^/]*\.js/u, (route) => route.abort());
    await page.goto(`${site}/`, { waitUntil: "commit", timeout: 60_000 });
    await page.waitForFunction(() => { const all = [...document.querySelectorAll("img.rooms__heroPoster")]; return all.length > 0 && all.every((i) => i.complete && i.naturalWidth > 0); }, undefined, { timeout: 20_000 }).catch(() => undefined);
    await page.waitForTimeout(1300);
    const [born, notes] = await page.evaluate(() => [performance.timeOrigin, window.__notes]), film = page.video(); await context.close();
    films.push({ name, go, notes, ahead: born - flash, path: await film.path() });
  } catch (error) { console.log(`WHOLE | ${args.line} | ${name} | go ${go} FAILED ${String(error).slice(0, 160)}`); }
  await browser.close();
}
console.log(`filmed: ${films.length}`);
const chromium = await playwright.chromium.launch({ headless: true, channel: "chromium" }), rows = [];
await Promise.all(Array.from({ length: 5 }, async () => {
  const eyes = await (await chromium.newContext()).newPage();
  for (let film = films.shift(); film !== undefined; film = films.shift()) {
    const seen = await eyes.evaluate(async ([bytes, ahead]) => {
      const video = document.createElement("video"); video.muted = true; video.src = URL.createObjectURL(await (await fetch(`data:video/webm;base64,${bytes}`)).blob());
      const dot = new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true }), band = new OffscreenCanvas(39, 24).getContext("2d", { willReadFrequently: true }), frames = []; let green;
      await new Promise((done, failed) => {
        video.onended = done; video.onerror = () => { failed(new Error("the film does not play")); };
        const next = (_, meta) => {
          dot.drawImage(video, 0, 0, 1, 1); const [r, g, b] = dot.getImageData(0, 0, 1, 1).data, at = meta.mediaTime * 1000;
          if (green === undefined && g > 180 && r < 90 && b < 90) green = at;
          // Three bands of the hall above its name: 140 to 220, 220 to 300 and 300 to 380 points from the top.
          band.drawImage(video, 0, 140, 390, 240, 0, 0, 39, 24); const d = band.getImageData(0, 0, 39, 24).data, light = [0, 0, 0];
          for (let y = 0; y < 24; y += 1) for (let x = 0; x < 39; x += 1) { const i = (y * 39 + x) * 4; light[Math.floor(y / 8)] += (d[i] + d[i + 1] + d[i + 2]) / 3; }
          const full = new OffscreenCanvas(195, 422); full.getContext("2d").drawImage(video, 0, 0, 195, 422);
          frames.push({ at, light: light.map((l) => Math.round(l / (39 * 8))), full });
          video.requestVideoFrameCallback(next);
        };
        video.requestVideoFrameCallback(next); void video.play();
      });
      const start = green + ahead, own = frames.filter((f) => f.at >= start - 40), state = (f) => f.light.map((l) => l > 200 ? "w" : l > 40 ? "H" : ".").join("");
      const turns = own.flatMap((f, i) => i === 0 || state(f) !== state(own[i - 1]) ? [[Math.round(f.at - start), state(f), f.light.join("/")]] : []);
      const lit = [false, false, false], dark = []; own.forEach((f, i) => { const s = state(f); let again = false; [0, 1, 2].forEach((b) => { if (s[b] === "H") lit[b] = true; else if (lit[b]) again = true; }); if (again) dark.push(i); });
      const png = async (c) => { const b = new Uint8Array(await (await c.convertToBlob({ type: "image/jpeg", quality: 0.9 })).arrayBuffer()); let s = ""; for (const x of b) s += String.fromCharCode(x); return btoa(s); };
      const keep = dark.length === 0 ? [] : [...new Set([dark[0] - 1, dark[0], dark.at(-1), dark.at(-1) + 1])].filter((i) => own[i] !== undefined);
      return { frames: own.length, turns, dark: dark.map((i) => Math.round(own[i].at - start)), pictures: await Promise.all(keep.map(async (i) => [Math.round(own[i].at - start), await png(own[i].full)])) };
    }, [readFileSync(film.path).toString("base64"), film.ahead]);
    for (const [at, picture] of seen.pictures) writeFileSync(`${out}/${args.line}-${film.name}-${film.go}-at-${String(at).padStart(5, "0")}.jpg`, Buffer.from(picture, "base64"));
    rows.push({ name: film.name, go: film.go, notes: film.notes, ...seen, pictures: undefined });
    console.log(`WHOLE | ${args.line} | ${film.name} | go ${film.go} | ${seen.frames} frames | dark again in ${seen.dark.length}${seen.dark.length === 0 ? "" : ` (${seen.dark[0]} to ${seen.dark.at(-1)} ms)`} | bands ${seen.turns.map(([t, s, l]) => `${t} ${s} ${l}`).join(", ")} | ${film.notes.map(([t, w]) => `${t} ${w}`).join(", ")}`);
  }
}));
writeFileSync(`${out}/${args.line}.json`, JSON.stringify(rows, null, 1));
for (const [name] of sites) { const own = rows.filter((r) => r.name === name), bad = own.filter((r) => r.dark.length > 0); console.log(`WHOLES | ${args.line} | ${name}: dark again in ${bad.length} of ${own.length} films; frames in each: ${bad.map((r) => r.dark.length).sort((a, b) => a - b).join(" ") || "-"}`); }
rmSync(`${out}/films`, { recursive: true, force: true }); process.exit(0);
