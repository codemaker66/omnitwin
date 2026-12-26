// How does a server share a slow line among the files of "/"? One visit, read only, and for every file: when it was asked for, its first byte, its last byte. Runs in the room "out" (wire.sh).
//   node share.mjs --engine=chromium|webkit --line=oldphone|phone --as=live|site|speak --go=1 --site=https://host[:port] --ip=<its address>
// The public address is only read: GET and HEAD of its own files. Any other method, any other host, a beacon and a socket are refused in the page before they leave, no other name can be found in
// this room, and its firewall lets nothing else out. Nothing is pressed, nothing is filled in, nobody signs in. One visit a call, and no second try.
// Chrome: its own record of the line (net-log), every piece of every file as it came.   Safari's engine: resource timing.   Both by the machine's clock, from the moment the visit is begun.
import { createRequire } from "node:module";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HOME, TREE, RESULTS } from "../bench/home.mjs";
const args = Object.fromEntries(process.argv.slice(2).map((x) => { const [k, ...v] = x.replace(/^--/u, "").split("="); return [k, v.join("=")]; }));
const playwright = createRequire(`${TREE}/packages/web/package.json`)("@playwright/test"), chrome = args.engine === "chromium", live = args.as === "live", site = new URL(args.site), folder = mkdtempSync(join(tmpdir(), "visit-")), log = join(folder, "net.json");
function guard() {
  const held = window.__held = [], fine = (method, url) => { const to = new URL(String(url), document.baseURI), good = /^(GET|HEAD)$/u.test(String(method).toUpperCase()) && to.host === location.host && !/^\/(_vercel|api)\//u.test(to.pathname); if (!good) held.push(`${method} ${to.host}`); return good; };
  const ask = window.fetch; window.fetch = function (input, init) { return fine(init?.method ?? input?.method ?? "GET", input?.url ?? input) ? ask.apply(this, arguments) : Promise.reject(new TypeError("not from here")); };
  const open = XMLHttpRequest.prototype.open; XMLHttpRequest.prototype.open = function (method, url) { if (!fine(method, url)) throw new TypeError("not from here"); return open.apply(this, arguments); };
  Object.defineProperty(Navigator.prototype, "sendBeacon", { configurable: true, value: () => { held.push("BEACON"); return true; } });
  for (const name of ["WebSocket", "EventSource"]) window[name] = class { constructor() { held.push(name); throw new TypeError("not from here"); } };
  performance.setResourceTimingBufferSize(1000);
  const seen = window.__seen = { words: null, page: null, hall: null };
  const look = () => {
    const now = Date.now();
    if (seen.words === null && [...document.querySelectorAll("h1.rooms__heroName")].some((h) => h.getBoundingClientRect().height > 0)) seen.words = now;
    if (seen.page === null && document.querySelector("#root [data-testid='rooms-home']") !== null) seen.page = now;
    if (seen.hall === null && seen.words !== null && [...document.querySelectorAll("img.rooms__heroPoster")].some((i) => i.complete && i.naturalWidth > 0)) seen.hall = now;
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
}
// The small servers have a certificate of their own. Chrome has to take it as good from the first: where a tool only passes over the fault, Chrome makes every connection twice.
const row = { engine: args.engine, line: args.line, as: args.as, go: Number(args.go) };
const context = await playwright[args.engine].launchPersistentContext(join(folder, "own"), { headless: true, viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, locale: "en-GB", serviceWorkers: "block", ignoreHTTPSErrors: !live && !chrome,
  ...(chrome ? { channel: "chromium", args: [`--host-resolver-rules=MAP ${site.hostname} ${args.ip}, MAP * ~NOTFOUND, EXCLUDE ${args.ip}`, `--log-net-log=${log}`, "--disable-background-networking", "--disable-quic", ...(live ? [] : [`--ignore-certificate-errors-spki-list=${readFileSync(`${HOME}/bench/cert/spki.txt`, "utf8")}`])] } : {}) });
let begun = 0;
try {
  const page = await context.newPage(); await page.addInitScript(guard);
  if (chrome) await (await context.newCDPSession(page)).send("Emulation.setCPUThrottlingRate", { rate: args.line === "oldphone" ? 6 : 4 });
  await page.waitForTimeout(500); begun = Date.now();
  const answer = await page.goto(`${args.site}/`, { waitUntil: "load", timeout: 60000 }); row.status = answer?.status();
  await page.waitForFunction(() => window.__seen.page !== null && window.__seen.hall !== null, undefined, { timeout: 40000 }).catch(() => { row.unfinished = true; }); await page.waitForTimeout(700);
  const got = await page.evaluate(() => { const own = [...document.scripts].map((s) => /var modules = (\[[^\]]*\]), styles = (\[[^\]]*\])/u.exec(s.textContent)).find(Boolean), full = (l) => l.map((x) => new URL(x, location.href).pathname);
    const of = (e) => ({ path: new URL(e.name).pathname, host: new URL(e.name).host, start: e.startTime, asked: e.requestStart, first: e.responseStart, last: e.responseEnd, bytes: e.encodedBodySize, sent: e.transferSize, by: e.nextHopProtocol });
    const [nav] = performance.getEntriesByType("navigation");
    return { origin: performance.timeOrigin, seen: window.__seen, held: window.__held, modules: full(JSON.parse(own?.[1] ?? "[]")), styles: full(JSON.parse(own?.[2] ?? "[]")), sheets: full([...document.querySelectorAll("link[rel=stylesheet]")].map((l) => l.href)), app: full([...document.querySelectorAll("script[type=module][src]")].map((s) => s.src)),
      nav: { ...of(nav), connect: nav.connectEnd - nav.connectStart }, files: performance.getEntriesByType("resource").map(of) }; });
  const own = new Set([...got.modules, ...got.styles]), sheets = new Set(got.sheets.filter((p) => !own.has(p))), app = new Set(got.app);
  row.kinds = { own: [...own], sheets: [...sheets], app: [...app] }; row.seen = Object.fromEntries(Object.entries(got.seen).map(([k, at]) => [k, at === null ? null : at - begun])); row.held = got.held.length; row.connect = Math.round(got.nav.connect); row.by = got.nav.by;
  const at = (t) => t > 0 ? Math.round(got.origin + t - begun) : null;
  row.timing = [{ ...got.nav, path: "/" }, ...got.files].filter((f) => f.host === undefined || f.host === site.host).map((f) => ({ path: f.path, start: at(f.start) ?? Math.round(got.origin - begun), asked: at(f.asked), first: at(f.first), last: at(f.last), bytes: f.bytes, sent: f.sent, by: f.by }));
} catch (error) { row.failed = String(error.message).split("\n")[0].slice(0, 200); }
await context.close();
if (chrome) {
  let text = readFileSync(log, "utf8"), net; try { net = JSON.parse(text); } catch { net = JSON.parse(`${text.replace(/,?\s*$/u, "")}]}`); }
  const kind = Object.fromEntries(Object.entries(net.constants.logEventTypes).map(([k, v]) => [v, k])), at = (e) => Math.round(Number(e.time) + Number(net.constants.timeTickOffset) - begun), streams = new Map(); row.pieces = []; row.methods = [];
  for (const e of net.events) {
    const k = kind[e.type], p = e.params ?? {}, id = `${e.source?.id}/${p.stream_id}`;
    if (k === "HTTP2_SESSION_SEND_HEADERS") { const head = Object.fromEntries((p.headers ?? []).map((x) => { const i = x.indexOf(": ", 1); return [x.slice(0, i), x.slice(i + 2)]; })); if (!(head[":authority"] ?? "").startsWith(site.hostname)) continue;
      row.methods.push(head[":method"]); streams.set(id, { path: head[":path"], line: e.source?.id, priority: head.priority ?? "", weight: p.weight, under: p.parent_stream_id, n: p.stream_id, asked: at(e), got: 0 }); }
    const s = streams.get(id); if (s === undefined) continue;
    if (k === "HTTP2_SESSION_RECV_HEADERS") { s.answered ??= at(e); for (const h of p.headers ?? []) { const m = /^(x-vercel-cache|age|:status): (.*)$/u.exec(h); if (m !== null) s[m[1]] = m[2]; } }
    if (k === "HTTP2_SESSION_RECV_DATA" && p.size > 0) { s.first ??= at(e); s.last = at(e); s.got += p.size; row.pieces.push([at(e), p.stream_id, p.size]); }
  }
  row.streams = [...streams.values()];
}
writeFileSync(`${RESULTS}/share-${args.engine}-${args.line}-${args.as}-${args.go}.json`, JSON.stringify(row)); rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
console.log(`visit | ${args.engine} ${args.line} ${args.as} ${args.go} | ${row.failed ?? `status ${row.status}, by ${row.by}, line made in ${row.connect} ms, words ${row.seen.words}, can be used ${row.seen.page}, photograph ${row.seen.hall}, ${row.timing.length} files, refused before leaving ${row.held}${row.unfinished ? ", NOT FINISHED" : ""}${chrome ? `, asked by ${[...new Set(row.methods)].join("+")}, ${new Set(row.streams.map((s) => s.line)).size} line(s)` : ""}`}`);
