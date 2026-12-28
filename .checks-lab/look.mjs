// node look.mjs <build before> <build now> <folder for pictures>: opens the live pages of both builds at two widths, scrolls to the end, and compares
// the words, the styles that apply and the pictures. Follows the old addresses. Nothing outside this machine is asked.
import { createServer } from "node:http";
import { createReadStream, existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { createRequire } from "node:module";
const need = createRequire(`${process.cwd()}/packages/web/package.json`);
const { chromium } = need("@playwright/test");
const [before, now, out] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const KIND = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".webp": "image/webp", ".avif": "image/avif", ".jpg": "image/jpeg", ".png": "image/png", ".woff2": "font/woff2", ".ico": "image/x-icon", ".mp4": "video/mp4", ".webmanifest": "application/manifest+json", ".wasm": "application/wasm", ".mp3": "audio/mpeg" };
const serve = (dir) => new Promise((done) => {
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname);
    let file = join(dir, normalize(path));
    if (!existsSync(file) || statSync(file).isDirectory()) file = extname(path) === "" ? join(dir, "index.html") : "";
    if (file === "") { res.writeHead(404); res.end("not here"); return; }
    res.writeHead(200, { "content-type": KIND[extname(file)] ?? "application/octet-stream", "content-length": String(statSync(file).size) });
    createReadStream(file).pipe(res);
  });
  server.listen(0, "127.0.0.1", () => { done({ server, url: `http://127.0.0.1:${String(server.address().port)}` }); });
});
const PAGES = ["/", "/fresh", "/no-such-page-here", "/privacy", "/terms", "/venues/trades-hall/rooms/grand-hall"];
const OLD = ["/landing", "/welcome", "/living-hall", "/venues/trades-hall/rooms/reception-room", "/venues/trades-hall/rooms/grand-hall"];
const SIZES = [["phone", 390, 844], ["computer", 1280, 800]];
const browser = await chromium.launch();
const sides = { before: await serve(before), now: await serve(now) };
const plain = (s) => s.replace(/([A-Za-z0-9_.-]+)-[A-Za-z0-9_-]{8}\.(js|css)/gu, "$1.$2").replaceAll(sides.before.url, "").replaceAll(sides.now.url, "");
let bad = 0;
const open = async (side, path, width, height) => {
  const context = await browser.newContext({ viewport: { width, height }, reducedMotion: "reduce", deviceScaleFactor: 1, locale: "en-GB", timezoneId: "Europe/London" });
  const page = await context.newPage();
  await page.clock.setFixedTime(new Date("2026-12-29T10:00:00Z"));
  const asked = [], errors = [];
  await page.route("**/*", (route) => (route.request().url().startsWith(sides[side].url) || route.request().url().startsWith("data:") || route.request().url().startsWith("blob:") ? route.continue() : route.abort()));
  page.on("response", (r) => { if (r.url().startsWith(sides[side].url)) asked.push([plain(r.url()), Number(r.headers()["content-length"] ?? 0)]); });
  page.on("pageerror", (e) => { errors.push(e.message.slice(0, 160)); });
  await page.goto(sides[side].url + path, { waitUntil: "load" });
  await page.waitForTimeout(2500);
  await page.evaluate(async () => { for (let y = 0; y < document.documentElement.scrollHeight; y += 400) { window.scrollTo(0, y); await new Promise((r) => { setTimeout(r, 120); }); } window.scrollTo(0, 0); });
  await page.waitForTimeout(1500);
  const said = await page.evaluate(() => ({
    where: location.pathname, title: document.title, words: document.body.innerText, wide: document.documentElement.scrollWidth, tall: document.documentElement.scrollHeight,
    styles: [...document.querySelectorAll("body *")].map((el) => { const s = getComputedStyle(el), r = el.getBoundingClientRect(); return [el.tagName, el.getAttribute("class") ?? "", Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height), s.color, s.backgroundColor, s.fontFamily, s.fontSize, s.fontWeight, s.display, s.position, s.margin, s.padding, s.border, s.opacity, s.transform].join("|"); }),
  }));
  const picture = await page.screenshot({ fullPage: true, animations: "disabled", caret: "hide" });
  await context.close();
  return { ...said, picture, asked, errors };
};
const differ = async (a, b) => {
  const page = await browser.newPage();
  const n = await page.evaluate(async ([x, y]) => {
    const load = async (d) => { const i = new Image(); i.src = `data:image/png;base64,${d}`; await i.decode(); const c = document.createElement("canvas"); c.width = i.width; c.height = i.height; const g = c.getContext("2d"); g.drawImage(i, 0, 0); return g.getImageData(0, 0, c.width, c.height); };
    const [p, q] = [await load(x), await load(y)]; if (p.width !== q.width || p.height !== q.height) return -1;
    let k = 0; for (let i = 0; i < p.data.length; i += 4) if (p.data[i] !== q.data[i] || p.data[i + 1] !== q.data[i + 1] || p.data[i + 2] !== q.data[i + 2]) k += 1; return k;
  }, [a.toString("base64"), b.toString("base64")]);
  await page.close(); return n;
};
for (const path of PAGES) for (const [size, w, h] of SIZES) {
  const a = await open("before", path, w, h), b = await open("now", path, w, h);
  const name = `${path === "/" ? "front" : path.replaceAll("/", "_").replace(/^_/u, "")}-${size}`;
  writeFileSync(join(out, `${name}-before.png`), a.picture); writeFileSync(join(out, `${name}-now.png`), b.picture);
  const pixels = a.picture.equals(b.picture) ? 0 : await differ(a.picture, b.picture);
  const styles = a.styles.length === b.styles.length ? a.styles.filter((s, i) => s !== b.styles[i]).length : -1;
  const sum = (x) => x.asked.reduce((n, [, k]) => n + k, 0), names = (x) => [...new Set(x.asked.map(([u]) => u))].sort();
  const less = names(a).filter((u) => !names(b).includes(u)), more = names(b).filter((u) => !names(a).includes(u));
  const same = a.where === b.where && a.title === b.title && a.words === b.words && pixels === 0 && styles === 0 && a.tall === b.tall;
  if (!same || b.errors.length > a.errors.length || b.wide > w) bad += 1;
  console.log(`${same ? "SAME" : "DIFFERENT"} ${path} ${size}: ends at ${b.where}, ${String(b.words.length)} signs of text ${a.words === b.words ? "the same" : "NOT the same"}, ${String(b.styles.length)} elements, ${String(styles)} with other styles, ${String(pixels)} pixels differ of ${String(w)}x${String(b.tall)}, page errors ${String(a.errors.length)} -> ${String(b.errors.length)}, loads ${String(sum(a))} -> ${String(sum(b))} bytes in ${String(a.asked.length)} -> ${String(b.asked.length)} answers${less.length + more.length > 0 ? `; only before: ${less.join(" ")}; only now: ${more.join(" ")}` : ""}`);
}
for (const path of OLD) { const a = await open("before", path, 390, 844), b = await open("now", path, 390, 844); const same = a.where === b.where && a.title === b.title && a.words === b.words; if (!same || b.where !== "/") bad += 1; console.log(`old address ${path}: ended at ${a.where} before, at ${b.where} now, ${same ? "the same words" : "OTHER WORDS"}; "${b.title}"`); }
await browser.close(); sides.before.server.close(); sides.now.server.close();
console.log(bad === 0 ? "nothing a visitor sees differs on these pages" : `${String(bad)} differ`);
process.exit(bad === 0 ? 0 : 1);
