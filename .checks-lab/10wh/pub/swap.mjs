// What does the change win on the live server itself? One visit, read only: the browser asks the live site for "/" on its own connection, over the slowed line. When that answer is there, the test puts
// one of two documents in its place: A = the live document as it came; B = the change's document, with the name of every file replaced by the live file of the same stem. All else comes from the live
// server, untouched. A goes through the same steps as B. The live app does not know the new first screen, so only the clock counts here, not how the page takes over.
//   node swap.mjs --engine=chromium|webkit --line=oldphone|phone|office --as=A|B --go=1 --site=https://host[:port] --ip=<its address> --change=<index.html of the change's build>
// Chrome: the answer is taken where it has arrived (Fetch, response stage), so the line, the connection and the wait for the document are real.
// --called=C gives a visit another letter: the change's whole build on our own server, to see how far "B with the files of today" stands in for it.
// Safari's engine cannot do that: there the test answers "/" itself with the document that Chrome was given, after robots.txt has opened the connection. Only the differences count there.
// The public address is only read: GET and HEAD of its own files. Any other method, any other host, a beacon and a socket are refused in the page before they leave, no other name can be found in
// this room, and its firewall lets nothing else out. Nothing is pressed, nothing is filled in, nobody signs in. One visit a call, and no second try.
import { createRequire } from "node:module";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brotliCompressSync, constants } from "node:zlib";
import { HOME, TREE, RESULTS } from "../bench/home.mjs";
const args = Object.fromEntries(process.argv.slice(2).map((x) => { const [k, ...v] = x.replace(/^--/u, "").split("="); return [k, v.join("=")]; }));
const playwright = createRequire(`${TREE}/packages/web/package.json`)("@playwright/test"), chrome = args.engine === "chromium", site = new URL(args.site), live = site.hostname === "venviewer.com", folder = mkdtempSync(join(tmpdir(), "visit-")), log = join(folder, "net.json");
const kept = `${RESULTS}/live-document-${site.hostname}.json`, small = (t) => brotliCompressSync(Buffer.from(t), { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } }).length;
/** Every file that a document names: its stem ("RoomsHomePage.js") and its whole name. Two files of one stem are told apart by which comes first. */
function named(html) {
  const names = [...new Set([...html.matchAll(/\/assets\/[\w.-]+\.(?:js|css)/gu)].map(([p]) => p))], seen = new Map(), all = new Map();
  for (const p of names) { const file = p.slice("/assets/".length), dot = file.lastIndexOf("."), stem = file.slice(0, dot - 9) + file.slice(dot), n = (seen.get(stem) ?? 0) + 1; seen.set(stem, n); all.set(`${stem}#${n}`, p); }
  return all;
}
/** The document with some names replaced and some files left out, tag or entry of a list. */
function rewrite(html, names, without) {
  let out = html;
  for (const p of without) out = out.replaceAll(new RegExp(`\\s*<(?:link|script)[^>]*"${p.replaceAll(".", "\\.")}"[^>]*>(?:</script>)?`, "gu"), "").replaceAll(`,"${p}"`, "").replaceAll(`"${p}",`, "");
  return out.replace(/\/assets\/[\w.-]+\.(?:js|css)/gu, (p) => names.get(p) ?? p);
}
/** A and B from the live document as it came and the change's own. A file without a partner stands in neither. */
function documents(came) {
  const own = readFileSync(args.change, "utf8"), theirs = named(came), ours = named(own), lonelyLive = [...theirs].filter(([k]) => !ours.has(k)), lonelyOurs = [...ours].filter(([k]) => !theirs.has(k));
  const A = rewrite(came, new Map([...theirs.values()].map((p) => [p, p])), lonelyLive.map(([, p]) => p)), B = rewrite(own, new Map([...ours].filter(([k]) => theirs.has(k)).map(([k, p]) => [p, theirs.get(k)])), lonelyOurs.map(([, p]) => p));
  return { A, B, alone: [...lonelyLive.map(([k]) => `live ${k}`), ...lonelyOurs.map(([k]) => `change ${k}`)], files: ours.size };
}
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
const called = args.called ?? args.as, row = { engine: args.engine, line: args.line, as: called, go: Number(args.go) };
const context = await playwright[args.engine].launchPersistentContext(join(folder, "own"), { headless: true, ...(args.line === "office" ? { viewport: { width: 1440, height: 900 } } : { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3 }), locale: "en-GB", serviceWorkers: "block", ignoreHTTPSErrors: !live && !chrome,
  ...(chrome ? { channel: "chromium", args: [`--host-resolver-rules=MAP ${site.hostname} ${args.ip}, MAP * ~NOTFOUND, EXCLUDE ${args.ip}`, `--log-net-log=${log}`, "--disable-background-networking", "--disable-quic", ...(live ? [] : [`--ignore-certificate-errors-spki-list=${readFileSync(`${HOME}/bench/cert/spki.txt`, "utf8")}`])] } : {}) });
let begun = 0;
try {
  const page = await context.newPage(); await page.addInitScript(guard);
  const tell = (came, d) => { row.document = { came: small(came), A: small(d.A), B: small(d.B), same: d.A === came, alone: d.alone, files: d.files }; };
  if (chrome) {
    const cdp = await context.newCDPSession(page); await cdp.send("Emulation.setCPUThrottlingRate", { rate: { oldphone: 6, phone: 4, office: 1 }[args.line] });
    cdp.on("Fetch.requestPaused", (e) => void (async () => {
      const at = Date.now(), { body, base64Encoded } = await cdp.send("Fetch.getResponseBody", { requestId: e.requestId }), came = Buffer.from(body, base64Encoded ? "base64" : "utf8").toString("utf8"), d = documents(came), whole = Date.now();
      const headers = e.responseHeaders.filter((h) => !/^(content-encoding|content-length|transfer-encoding|:.*)$/iu.test(h.name));
      await cdp.send("Fetch.fulfillRequest", { requestId: e.requestId, responseCode: e.responseStatusCode, responseHeaders: headers, body: Buffer.from(d[args.as]).toString("base64") }); tell(came, d);
      row.answered = at - begun; row.put = Date.now() - begun; row.whole = whole - begun; if (!existsSync(kept)) writeFileSync(kept, JSON.stringify({ came, headers }));
    })().catch((error) => { row.failed = `the document was not put in place: ${String(error.message).split("\n")[0].slice(0, 150)}`; }));
    await cdp.send("Fetch.enable", { patterns: [{ urlPattern: `${args.site}/`, requestStage: "Response" }] });
  } else {
    const { came, headers } = JSON.parse(readFileSync(kept, "utf8")), d = documents(came); tell(came, d);
    await page.goto(`${args.site}/robots.txt`, { waitUntil: "load", timeout: 60000 });
    await page.route(`${args.site}/`, (route) => route.fulfill({ status: 200, headers: Object.fromEntries(headers.map((h) => [h.name.toLowerCase(), h.value])), body: d[args.as] }));
  }
  await page.waitForTimeout(500); begun = Date.now();
  const answer = await page.goto(`${args.site}/`, { waitUntil: "load", timeout: 60000 }); row.status = answer?.status();
  await page.waitForFunction(() => window.__seen.page !== null && window.__seen.hall !== null, undefined, { timeout: 40000 }).catch(() => { row.unfinished = true; }); await page.waitForTimeout(700);
  const got = await page.evaluate(() => { const own = [...document.scripts].map((s) => /var modules = (\[[^\]]*\]), styles = (\[[^\]]*\])/u.exec(s.textContent)).find(Boolean), full = (l) => l.map((x) => new URL(x, location.href).pathname);
    const of = (e) => ({ path: new URL(e.name).pathname, host: new URL(e.name).host, start: e.startTime, asked: e.requestStart, first: e.responseStart, last: e.responseEnd, bytes: e.encodedBodySize, sent: e.transferSize, by: e.nextHopProtocol, joined: e.connectEnd - e.connectStart });
    const [nav] = performance.getEntriesByType("navigation");
    return { origin: performance.timeOrigin, seen: window.__seen, held: window.__held, modules: full(JSON.parse(own?.[1] ?? "[]")), styles: full(JSON.parse(own?.[2] ?? "[]")), sheets: full([...document.querySelectorAll("link[rel=stylesheet]")].map((l) => l.href)), app: full([...document.querySelectorAll("script[type=module][src]")].map((s) => s.src)),
      nav: { ...of(nav), connect: nav.connectEnd - nav.connectStart }, files: performance.getEntriesByType("resource").map(of) }; });
  const own = new Set([...got.modules, ...got.styles]), sheets = new Set(got.sheets.filter((p) => !own.has(p))), app = new Set(got.app);
  row.kinds = { own: [...own], sheets: [...sheets], app: [...app] }; row.seen = Object.fromEntries(Object.entries(got.seen).map(([k, at]) => [k, at === null ? null : at - begun])); row.held = got.held.length; row.connect = Math.round(got.nav.connect); row.by = got.nav.by;
  const at = (t) => t > 0 ? Math.round(got.origin + t - begun) : null;
  row.timing = [{ ...got.nav, path: "/" }, ...got.files].filter((f) => f.host === undefined || f.host === site.host).map((f) => ({ path: f.path, start: at(f.start) ?? Math.round(got.origin - begun), asked: at(f.asked), first: at(f.first), last: at(f.last), bytes: f.bytes, sent: f.sent, by: f.by, joined: Math.round(f.joined) }));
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
writeFileSync(`${RESULTS}/swap-${args.engine}-${args.line}-${called}-${args.go}.json`, JSON.stringify(row)); rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
const missed = (row.streams ?? []).filter((f) => f["x-vercel-cache"] === "MISS").length;
console.log(`visit | ${args.engine} ${args.line} ${called} ${args.go} | ${row.failed ?? `status ${row.status}, words ${row.seen.words}, can be used ${row.seen.page}, photograph ${row.seen.hall}, refused before leaving ${row.held}${row.unfinished ? ", NOT FINISHED" : ""}${chrome ? `, asked by ${[...new Set(row.methods)].join("+")}, the document there at ${row.answered}, put in place at ${row.put}, not kept at the edge ${missed}` : `, new connections ${row.timing.filter((f) => f.joined > 0).length}`}, document ${row.document.came} came, A ${row.document.A}, B ${row.document.B} bytes (compressed the same way), A is what came: ${row.document.same}, ${row.document.files} files named, without a partner: ${row.document.alone.join(" ") || "none"}`}`);
