// The take-over filmed, with the frames kept: which frame differs from the picture that was there and stays there, when, and what does it show?
//   node film.mjs --engine=firefox --site=http://localhost:5701 --out=<folder> --name=<which build> --goes=8
// The page writes down when the first screen goes and when the page stands; a small clock is painted BELOW the hall, so that every frame says its own time. "stays": the same film without a take-over in it, to see what the filming alone does.
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { TREE } from "../bench/home.mjs";
const args = Object.fromEntries(process.argv.slice(2).map((one) => { const [k, ...v] = one.replace(/^--/u, "").split("="); return [k, v.join("=")]; }));
const playwright = createRequire(`${TREE}/packages/web/package.json`)("@playwright/test");
const { engine, site, name } = args, out = args.out; mkdirSync(out, { recursive: true });
const browser = await playwright[engine].launch({ headless: true, ...(engine === "chromium" ? { channel: "chromium" } : {}) });
const eyes = await (await (await playwright.chromium.launch({ headless: true, channel: "chromium" })).newContext()).newPage();
const tell = async (what) => (await fetch(`${site}/__${what}`)).text(), sleep = (ms) => new Promise((done) => { setTimeout(done, ms); });
const PAGE = args.hold ?? "RoomsHomePage-", FONTS = args.fonts === "free" ? "" : "&.woff2";
const SIZES = { phone: { width: 390, height: 844 }, desk: { width: 1440, height: 900 } };
function clock() {
  const notes = window.__notes = [];
  const note = (what) => notes.push([Math.round(performance.now()), what]);
  new MutationObserver((list) => { for (const m of list) { for (const n of m.removedNodes) if (n.id === "vv-front-door") note("the first screen goes"); for (const n of m.addedNodes) if (n.nodeType === 1 && (n.matches?.("#root .rooms, #root .rooms *") || n.querySelector?.(".rooms"))) { if (n.closest("#root")) note(`the page: ${n.className || n.tagName}`.slice(0, 60)); } } }).observe(document, { childList: true, subtree: true });
}
for (const [size, viewport] of Object.entries(SIZES).filter(([one]) => (args.sizes ?? "phone,desk").split(",").includes(one))) for (const kind of (args.kinds ?? "taken,stays").split(",")) {
  const goes = kind === "taken" ? Number(args.goes ?? 8) : 3;
  for (let go = 1; go <= goes; go += 1) {
    const context = await browser.newContext({ viewport, locale: "en-GB", timezoneId: "Europe/London", serviceWorkers: "block", recordVideo: { dir: `${out}/films`, size: viewport } });
    const page = await context.newPage(); page.setDefaultTimeout(20_000); await page.addInitScript(clock);
    const born = Date.now();
    await tell(`hold?${PAGE}${FONTS}`); await page.goto(`${site}/`, { waitUntil: "commit" });
    await page.waitForFunction(() => { const i = document.querySelector("#vv-front-door img"); return i !== null && i.complete && i.naturalWidth > 0; }); await sleep(900);
    const bottom = await page.evaluate(() => document.querySelector(".rooms__hero").getBoundingClientRect().bottom);
    if (kind === "taken") { await tell(`go?${PAGE}`); await page.waitForFunction(() => document.querySelector("#root .rooms--resolved") !== null && document.querySelector("#vv-front-door") === null); }
    await sleep(1000);
    const notes = await page.evaluate(() => [performance.timeOrigin, window.__notes]);
    const film = page.video(); await context.close(); await tell("go");
    const data = readFileSync(await film.path()).toString("base64");
    const seen = await eyes.evaluate(async ([bytes, share]) => {
      const video = document.createElement("video"); video.muted = true; video.src = URL.createObjectURL(await (await fetch(`data:video/webm;base64,${bytes}`)).blob());
      const small = new OffscreenCanvas(160, 160).getContext("2d", { willReadFrequently: true }), frames = [];
      await new Promise((done, failed) => {
        video.onended = done; video.onerror = () => { failed(new Error("the film does not play")); };
        const next = (_, meta) => { small.drawImage(video, 0, 0, video.videoWidth, video.videoHeight * share, 0, 0, 160, 160); const full = new OffscreenCanvas(video.videoWidth, video.videoHeight); full.getContext("2d").drawImage(video, 0, 0); frames.push({ at: Math.round(meta.mediaTime * 1000), data: small.getImageData(0, 0, 160, 160).data, full }); video.requestVideoFrameCallback(next); };
        video.requestVideoFrameCallback(next); void video.play();
      });
      const last = frames.at(-1).data;
      const apart = frames.map((f) => { let sum = 0; for (let i = 0; i < last.length; i += 4) sum += Math.abs(f.data[i] - last[i]) + Math.abs(f.data[i + 1] - last[i + 1]) + Math.abs(f.data[i + 2] - last[i + 2]); return Math.round(sum / (160 * 160 * 3) * 10) / 10; });
      const there = apart.findIndex((d) => d < 2), bad = apart.map((d, i) => [d, i]).filter(([d, i]) => i > there && d > 6).map(([, i]) => i);
      const keep = bad.length === 0 ? [] : [...new Set([bad[0] - 1, bad[0], bad[Math.floor(bad.length / 2)], bad.at(-1), bad.at(-1) + 1])].filter((i) => frames[i] !== undefined);
      const png = async (c) => { const b = new Uint8Array(await (await c.convertToBlob({ type: "image/png" })).arrayBuffer()); let s = ""; for (const x of b) s += String.fromCharCode(x); return btoa(s); };
      return { frames: frames.length, thereFrom: frames[there]?.at, ends: frames.at(-1).at, apart: apart.map((d, i) => `${frames[i].at}:${d}`), bad: bad.map((i) => `${frames[i].at} ms: ${apart[i]}`), pictures: await Promise.all(keep.map(async (i) => [frames[i].at, await png(frames[i].full)])) };
    }, [data, bottom / viewport.height]);
    for (const [at, png] of seen.pictures) writeFileSync(`${out}/${name}-${engine}-${size}-${kind}-${go}-at-${at}.png`, Buffer.from(png, "base64"));
    writeFileSync(`${out}/${name}-${engine}-${size}-${kind}-${go}.json`, JSON.stringify({ born, notes, ...seen, pictures: seen.pictures.map(([at]) => at) }, null, 1));
    console.log(`${name} | ${engine} | ${size}, ${kind} | go ${go} | ${seen.frames} frames, there from ${seen.thereFrom} ms, film ends at ${seen.ends}; the screen goes at ${notes[1].find((n) => n[1].startsWith("the first"))?.[0] ?? "-"} ms of the page (which began ${Math.round(notes[0] - born)} ms after the film's context) | ${seen.bad.length === 0 ? "no frame without the picture" : `${seen.bad.length} FRAMES DIFFER: ${seen.bad.slice(0, 6).join(", ")}`}`);
  }
}
await browser.close(); process.exit(0);
