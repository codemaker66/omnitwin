// visit.mjs <label> <dist> <later dist>...: a real browser opens the site, comes back after each later release with its
// cache kept, and the server counts what it sent. The headers are the live host's: scripts kept a year, the page never.
import { createServer } from "node:http";
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import zlib from "node:zlib";
const { chromium } = createRequire(join(process.cwd(), "package.json"))("@playwright/test");
const [label, ...dists] = process.argv.slice(2); const OUT = process.env.LAB_DIR; let dist = dists[0]; let sent = [];
const TYPES = { ".js": "text/javascript", ".css": "text/css", ".html": "text/html", ".json": "application/json", ".svg": "image/svg+xml", ".webp": "image/webp", ".jpg": "image/jpeg", ".png": "image/png", ".woff2": "font/woff2", ".mp4": "video/mp4", ".ico": "image/x-icon", ".glb": "model/gltf-binary" };
const packed = new Map();
const server = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
  let file = [join(dist, path), join("public", path)].find((f) => existsSync(f) && statSync(f).isFile());
  if (!file) { if (extname(path) !== "") { sent.push({ path, status: 404, bytes: 0 }); res.writeHead(404).end(); return; } file = join(dist, "index.html"); }
  const type = TYPES[extname(file)] ?? "application/octet-stream"; let body = readFileSync(file); const head = { "content-type": type, "cache-control": path.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "public, max-age=0, must-revalidate" };
  if (/text|json|svg/.test(type)) { const k = file; if (!packed.has(k)) packed.set(k, zlib.brotliCompressSync(body, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } })); body = packed.get(k); head["content-encoding"] = "br"; }
  sent.push({ path, status: 200, bytes: body.length }); res.writeHead(200, { ...head, "content-length": body.length }); res.end(body);
}).listen(0, "127.0.0.1"); await new Promise((r) => server.once("listening", r)); const origin = `http://127.0.0.1:${server.address().port}`;
// Its API: a stand-in that refuses politely. No route() on a visiting browser, which would turn its cache off.
const api = createServer((req, res) => { res.writeHead(req.method === "OPTIONS" ? 204 : 503, { "access-control-allow-origin": req.headers.origin ?? "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*", "content-type": "application/json" }); res.end(req.method === "OPTIONS" ? undefined : '{"error":"no server in this test","code":"UNAVAILABLE"}'); }).listen(3001);
const rows = [];
for (const [page, address] of [["landing", "/"], ["plan", "/plan"], ["sign-in", "/login"]]) {
  dist = dists[0]; const profile = mkdtempSync(join(tmpdir(), "visitor-"));
  for (const [i, next] of dists.entries()) {
    dist = next; const name = next.split(/[\\/]/).pop();
    const browser = await chromium.launchPersistentContext(profile, { viewport: { width: 1440, height: 900 }, args: ["--enable-unsafe-swiftshader"] });
    const tab = browser.pages()[0] ?? await browser.newPage(); const faults = []; tab.on("pageerror", (e) => faults.push(String(e).slice(0, 160)));
    sent = []; await tab.goto(origin + address, { waitUntil: "load" });
    let last = -1; for (let t = 0; t < 40; t += 1) { await tab.waitForTimeout(1000); if (t > 6 && sent.length === last) break; last = sent.length; }
    const code = sent.filter((s) => /^\/assets\/.*\.(js|css)$/.test(s.path)); const missing = sent.filter((s) => s.status === 404 && s.path.startsWith("/assets/"));
    const release = await tab.evaluate(() => document.querySelector('meta[name="venviewer-release"]')?.getAttribute("content") ?? "not named");
    console.log(`LAB ${label} visit ${i + 1} to ${page} (${name}): ${code.length} scripts and styles sent, ${Math.round(code.reduce((t, s) => t + s.bytes, 0) / 1024)} KiB; missing ${missing.length}; page errors ${faults.length}; release ${release.slice(0, 7)}`);
    if (i === 0) console.log(`LAB ${label}   styles in the page's order: ${(await tab.evaluate(() => [...document.querySelectorAll('link[rel="stylesheet"]')].map((l) => l.getAttribute("href").split("/").pop()))).join(" ")}`);
    for (const f of faults.slice(0, 3)) console.log(`LAB ${label}   ${f}`);
    rows.push({ page, visit: i + 1, build: name, bytes: code.reduce((t, s) => t + s.bytes, 0), code, missing, faults });
    if (i === 0) { await tab.screenshot({ path: join(OUT, `${label}-${page}-desk.png`) }); await tab.setViewportSize({ width: 390, height: 844 }); await tab.waitForTimeout(1500); await tab.screenshot({ path: join(OUT, `${label}-${page}-phone.png`) }); }
    await browser.close();
  }
}
// The profiler: absent without its address, there with it, and the page stands when its file does not arrive.
dist = dists[0]; const plain = await chromium.launch({ args: ["--enable-unsafe-swiftshader"] });
for (const [what, address, block] of [["not asked for", "/legal/privacy", false], ["not asked for", "/login", false], ["asked for", "/login?profiler=1", false], ["asked for, its file refused", "/login?profiler=1", true]]) {
  const tab = await plain.newPage(); if (block) await tab.route(/\/assets\/PerfOverlay-/, (r) => r.abort()); sent = [];
  await tab.goto(origin + address); await tab.waitForTimeout(6000);
  console.log(`LAB ${label} profiler ${what}: button ${await tab.getByRole("button", { name: /profiler/i }).count()}, its file sent ${sent.filter((s) => s.path.includes("PerfOverlay-")).length}, ${address} reads "${(await tab.locator("body").innerText()).trim().replace(/\s+/g, " ").slice(0, 90)}"`);
  await tab.close();
}
// Every address of the site that opens without a venue's own records: its styles in the page's order, its release, and what went wrong.
const ADDRESSES = ["/", "/plan", "/login", "/register", "/onboard", "/oauth-consent", "/landing", "/welcome", "/demo", "/fresh", "/living-hall", "/editor", "/blueprint", "/blueprint/none", "/v/trades-hall/plan", "/pricing", "/trades-house", "/trades-hall-leaflet", "/trades-house/leaflet", "/trades-house/discover-your-craft", "/quiz", "/captures", "/venues/trades-hall/captures", "/room/grand-hall", "/tour", "/venues/trades-hall/twin", "/venues/trades-hall/rooms/grand-hall", "/legal/privacy", "/legal/terms", "/legal/accessibility", "/proposal/none", "/plan-view/none", "/hallkeeper/none", "/hallkeeper/today", "/hallkeeper/rooms", "/dashboard", "/diary", "/event-architect", "/events/none", "/account/allergy-notes", "/work-in-progress", "/no-such-page"];
let named = 0; for (const address of ADDRESSES) {
  const tab = await plain.newPage(); const faults = []; tab.on("pageerror", (e) => { if (!/Clerk/.test(String(e))) faults.push(String(e).slice(0, 160)); }); sent = [];
  await tab.goto(origin + address, { waitUntil: "load" }); let last = -1; for (let t = 0; t < 12; t += 1) { await tab.waitForTimeout(500); if (t > 3 && sent.length === last) break; last = sent.length; }
  const styles = await tab.evaluate(() => [...document.querySelectorAll('link[rel="stylesheet"]')].map((l) => l.getAttribute("href").split("/").pop().replace(/-[\w-]{8}\.css$/, "")));
  const release = await tab.evaluate(() => document.querySelector('meta[name="venviewer-release"]')?.getAttribute("content") ?? ""); if (release !== "") named += 1; const missing = sent.filter((s) => s.status === 404 && s.path.startsWith("/assets/")).length;
  console.log(`LAB ${label} styles in the page's order, ${address}${new URL(tab.url()).pathname === address ? "" : ` (goes to ${new URL(tab.url()).pathname})`}: ${styles.join(" ")}; release ${release.slice(0, 7) || "NOT NAMED"}; files missing ${missing}; page errors ${faults.length}${faults.length > 0 ? ` ${faults[0]}` : ""}`);
  rows.push({ page: address, styles, release, missing, faults }); await tab.close();
}
console.log(`LAB ${label} addresses whose page names the release: ${named} of ${ADDRESSES.length}`);
await plain.close(); writeFileSync(join(OUT, `visits-${label}.json`), JSON.stringify(rows, null, 1)); server.close(); api.close(); process.exit(0);
