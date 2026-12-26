// "/" filmed while it comes, and the film's picture at fixed moments after the visit began.
//   node strip.mjs --line=oldphone --goes=2 --at=300,1000,2000 before=https://site.localhost:5660 after=https://site.localhost:5664
// The empty page turns green for a moment before each visit: that says which moment of the film is which moment of the machine's clock. The moments are counted from when the visit is begun.
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { TREE, RESULTS } from "../bench/home.mjs";
const list = process.argv.slice(2), args = Object.fromEntries(list.filter((a) => a.startsWith("--")).map((x) => { const [k, ...v] = x.slice(2).split("="); return [k, v.join("=")]; }));
const sites = list.filter((a) => !a.startsWith("--")).map((x) => { const at = x.indexOf("="); return [x.slice(0, at), x.slice(at + 1)]; });
const playwright = createRequire(`${TREE}/packages/web/package.json`)("@playwright/test");
const moments = args.at.split(",").map(Number), size = { width: 390, height: 844 }, out = `${RESULTS}/strip`; mkdirSync(out, { recursive: true });
const eyes = await (await (await playwright.chromium.launch({ headless: true, channel: "chromium" })).newContext()).newPage();
for (let go = 1; go <= Number(args.goes); go += 1) for (const [name, site] of go % 2 === 1 ? sites : [...sites].reverse()) {
  const browser = await playwright.webkit.launch({ headless: true });
  const context = await browser.newContext({ viewport: size, deviceScaleFactor: 3, locale: "en-GB", timezoneId: "Europe/London", serviceWorkers: "block", ignoreHTTPSErrors: true, recordVideo: { dir: `${out}/films`, size } }), page = await context.newPage();
  const paint = (colour) => page.evaluate((c) => new Promise((done) => { document.documentElement.style.background = c; requestAnimationFrame(() => { requestAnimationFrame(() => { done(Date.now()); }); }); }), colour);
  await page.waitForTimeout(500); const flash = await paint("#00ff00"); await page.waitForTimeout(400); await paint("#ffffff"); await page.waitForTimeout(400);
  const begun = Date.now(); await page.goto(`${site}/`, { waitUntil: "commit", timeout: 60_000 });
  await page.waitForTimeout(Math.max(...moments) + 1500);
  const born = await page.evaluate(() => performance.timeOrigin), film = page.video(); await context.close();
  const data = readFileSync(await film.path()).toString("base64"); await browser.close();
  const seen = await eyes.evaluate(async ([bytes, ahead, wanted]) => {
    const video = document.createElement("video"); video.muted = true; video.src = URL.createObjectURL(await (await fetch(`data:video/webm;base64,${bytes}`)).blob());
    const dot = new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true }), left = [...wanted], got = []; let green, last, frames = 0;
    const jpeg = async (c) => { const b = new Uint8Array(await (await c.convertToBlob({ type: "image/jpeg", quality: 0.92 })).arrayBuffer()); let s = ""; for (const x of b) s += String.fromCharCode(x); return btoa(s); };
    await new Promise((done, failed) => {
      video.onended = done; video.onerror = () => { failed(new Error("the film does not play")); };
      const next = (_, meta) => {
        frames += 1; dot.drawImage(video, 0, 0, 1, 1); const [r, g, b] = dot.getImageData(0, 0, 1, 1).data;
        if (green === undefined && g > 180 && r < 90 && b < 90) green = meta.mediaTime * 1000;
        if (green !== undefined) while (left.length > 0 && last !== undefined && meta.mediaTime * 1000 > green + ahead + left[0]) got.push([left.shift(), last]);
        const full = new OffscreenCanvas(video.videoWidth, video.videoHeight); full.getContext("2d").drawImage(video, 0, 0); last = full;
        video.requestVideoFrameCallback(next);
      };
      video.requestVideoFrameCallback(next); void video.play();
    });
    for (const at of left) got.push([at, last]);
    const light = (c) => { const small = new OffscreenCanvas(40, 80).getContext("2d"); small.drawImage(c, 0, 0, 40, 80); const d = small.getImageData(0, 0, 40, 80).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2]; return Math.round(s / (40 * 80 * 3)); };
    return { frames, green, pictures: await Promise.all(got.map(async ([at, c]) => [at, light(c), await jpeg(c)])) };
  }, [data, begun - flash, moments]);
  for (const [at, , picture] of seen.pictures) writeFileSync(`${out}/${args.line}-${name}-${go}-at-${String(at).padStart(4, "0")}.jpg`, Buffer.from(picture, "base64"));
  console.log(`STRIP | ${args.line} | ${name} | go ${go} | ${seen.frames} frames, green at ${Math.round(seen.green ?? -1)} ms of the film, the visit begun ${Math.round(begun - flash)} ms later, the page's own clock ${Math.round(born - begun)} ms after that | light of each picture ${seen.pictures.map(([at, l]) => `${at}:${l}`).join(" ")}`);
}
rmSync(`${out}/films`, { recursive: true, force: true }); process.exit(0);
