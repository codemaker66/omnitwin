// Opens the public tour as a visitor does, reading only, and tells when its first and its sharp picture stand and in which order the pictures' bytes came. Runs in the room "out" (wire.sh), whose line to the internet is narrow.
// node live.mjs --as=<public|change> --line=<oldphone|phone> --go=<n> [--site=<host:port of our own build>] [--at=<page address>,<pictures address>, when the room cannot look names up]
//   public: the page and the pictures at their public addresses.   change: our own build of the page, the pictures from their public address.
// What it never does: only GET and HEAD, no address but these two (error reports, visitor counting, sign-in and the app's own server are never found), nothing under /_vercel or /api, no form, no planner. One visit at a time.
import { createRequire } from "node:module"; import fs from "node:fs"; import os from "node:os"; import path from "node:path";
const o = Object.fromEntries(process.argv.slice(2).map((a) => { const [k, ...v] = a.replace(/^--/u, "").split("="); return [k, v.join("=")]; }));
const LAB = process.env.TENX_HOME; const { chromium } = createRequire(`${process.env.TENX_TREE}/packages/web/package.json`)("@playwright/test");
const slower = o.line === "oldphone" ? 6 : 4; const ours = o.site !== undefined; const folder = fs.mkdtempSync(path.join(os.tmpdir(), "open-")); const log = path.join(folder, "net.json");
const [pageAt, picturesAt] = (o.at ?? "").split(","); const rules = [ours ? `MAP venviewer.com:443 ${o.site}` : pageAt ? `MAP venviewer.com ${pageAt}` : "", picturesAt ? `MAP twin.venviewer.com ${picturesAt}` : "", "MAP * ~NOTFOUND", picturesAt ? `EXCLUDE ${picturesAt}` : "EXCLUDE twin.venviewer.com", ours ? `EXCLUDE ${o.site.split(":")[0]}` : `EXCLUDE ${pageAt || "venviewer.com"}`].filter(Boolean).join(", ");
const context = await chromium.launchPersistentContext(path.join(folder, "profile"), { channel: "chromium", headless: true, serviceWorkers: "block", locale: "en-GB", viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true,
  userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Mobile Safari/537.36",
  args: [`--host-resolver-rules=${rules}`, ...(ours ? [`--ignore-certificate-errors-spki-list=${fs.readFileSync(`${LAB}/bench/cert/spki.txt`, "utf8")}`] : []), `--log-net-log=${log}`, "--disable-background-networking", "--enable-unsafe-swiftshader", "--use-angle=swiftshader"] });
await context.addInitScript(() => { const seen = window.__seen = {}; const look = setInterval(() => { const now = performance.now(); if (seen.first === undefined && document.querySelector(".vv-twin-viewer--live") !== null) seen.first = now;
  const label = document.querySelector("[data-testid=twin-load-shimmer]"); if (seen.first !== undefined && (label === null || /--out/u.test(label.className))) { seen.sharp = now; clearInterval(look); } }, 25); });
const row = { as: o.as, line: o.line, go: Number(o.go) }; let refused = 0;
try {
  const page = await context.newPage(); const cdp = await context.newCDPSession(page);
  cdp.on("Fetch.requestPaused", (e) => { const u = new URL(e.request.url); const fine = /^(GET|HEAD)$/u.test(e.request.method) && !/^\/(_vercel|api|plan)/u.test(u.pathname); if (!fine) refused += 1; void cdp.send(fine ? "Fetch.continueRequest" : "Fetch.failRequest", { requestId: e.requestId, ...(fine ? {} : { errorReason: "BlockedByClient" }) }).catch(() => undefined); });
  await cdp.send("Fetch.enable", { patterns: [{ urlPattern: "https://venviewer.com/*" }] }); await cdp.send("Emulation.setCPUThrottlingRate", { rate: slower });
  const answer = await page.goto("https://venviewer.com/tour", { waitUntil: "commit", timeout: 60_000 }); row.status = answer?.status();
  const h = await page.waitForFunction(() => window.__seen?.sharp !== undefined ? window.__seen : null, null, { polling: 50, timeout: 90_000 }); const seen = await h.jsonValue(); row.first = Math.round(seen.first); row.sharp = Math.round(seen.sharp);
  // One step on, as a visitor takes it: the pictures that are on their way stop.
  await page.waitForTimeout(500); row.stepAt = Math.round(await page.evaluate(() => performance.now())); await page.keyboard.press("ArrowUp"); await page.waitForTimeout(8000);
} catch (e) { row.failed = String(e.message).split("\n")[0].slice(0, 160); row.title = await context.pages().at(-1)?.title().catch(() => undefined); }
row.refused = refused; await context.close();
// The browser's own record of its lines: every header sent and every piece received, with its time.
let text = fs.readFileSync(log, "utf8"); let net; try { net = JSON.parse(text); } catch { text = text.replace(/,?\s*$/u, ""); net = JSON.parse(`${text}]}`); }
const asIs = `${LAB}/results/open-${o.line}-${o.as}-${o.go}`;
const kind = Object.fromEntries(Object.entries(net.constants.logEventTypes).map(([k, v]) => [v, k])); const at = (e) => Number(e.time); let zero = null; const streams = new Map(); const pieces = []; const other = new Set();
// Kept as it is, without the headers' values that say nothing here, so that it can be read again another way.
fs.writeFileSync(`${asIs}-line.json`, JSON.stringify(net.events.filter((e) => /^HTTP2_(SESSION|STREAM)|^URL_REQUEST_START_JOB|^SOCKET_BYTES_RECEIVED/u.test(kind[e.type] ?? "")).map((e) => [Number(e.time), kind[e.type], e.source?.id, e.params?.stream_id, e.params?.size ?? e.params?.byte_count, e.params?.fin, e.params?.url, /SEND_HEADERS/u.test(kind[e.type]) ? { ...e.params, headers: (e.params?.headers ?? []).filter((h) => /^(:|priority)/u.test(h)) } : undefined])));
for (const e of net.events) { const k = kind[e.type], p = e.params ?? {};
  if (zero === null && k === "URL_REQUEST_START_JOB" && String(p.url ?? "").startsWith("https://venviewer.com/tour")) zero = at(e);
  if (/^QUIC_SESSION_STREAM_FRAME_RECEIVED/u.test(k ?? "")) other.add("quic");
  const id = `${e.source?.id}/${p.stream_id}`;
  if (k === "HTTP2_SESSION_SEND_HEADERS") { const head = Object.fromEntries((p.headers ?? []).map((x) => { const i = x.indexOf(": ", 1); return [x.slice(0, i), x.slice(i + 2)]; })); streams.set(id, { host: head[":authority"], path: head[":path"], method: head[":method"], priority: head.priority ?? "", tree: `${p.weight ?? "-"}${p.exclusive ? "x" : ""}<${p.parent_stream_id ?? "-"}`, n: p.stream_id, asked: at(e), got: 0 }); }
  const s = streams.get(id); if (s === undefined) continue;
  if (k === "HTTP2_SESSION_RECV_HEADERS") s.answered ??= at(e);
  if (k === "HTTP2_SESSION_RECV_DATA" && p.size > 0) { s.first ??= at(e); s.last = at(e); s.got += p.size; if (s.stopped !== undefined) s.late = (s.late ?? 0) + p.size; pieces.push([at(e), s, p.size]); }
  if (k === "HTTP2_SESSION_RECV_DATA" && p.fin) s.whole = at(e);
  if (k === "HTTP2_SESSION_SEND_RST_STREAM") s.stopped = at(e); }
const short = (s) => (s.path ?? "").split("?")[0].replace("/trades-hall/", "").replace("tiles/scan_", "").replace("/equirect_", " ").replace(".webp", ""); const t = (x) => x === undefined ? "-" : ((x - zero) / 1000).toFixed(2);
const shown = [...streams.values()].filter((s) => s.host === "twin.venviewer.com"); row.notRead = [...streams.values()].filter((s) => !/^(GET|HEAD)$/u.test(s.method)).length; row.other = [...other].join();
row.pictures = shown.map((s) => ({ what: short(s), n: s.n, priority: s.priority, tree: s.tree, asked: t(s.asked), answered: t(s.answered), firstPiece: t(s.first), lastPiece: t(s.last), whole: s.whole !== undefined, stopped: t(s.stopped), kb: Math.round(s.got / 1000), lateKb: Math.round((s.late ?? 0) / 1000) }));
const own = shown.find((s) => /equirect_512/u.test(s.path) && /scan_045/u.test(s.path)), big = shown.find((s) => /equirect_4096/u.test(s.path) && /scan_045/u.test(s.path)); row.ownPreviewFile = own?.whole === undefined ? null : own.whole - zero; row.ownFile = big?.whole === undefined ? null : big.whole - zero;
// The order on the line: a run of pieces of one picture after another, until the view's own large picture is there.
const until = big?.whole ?? Infinity; const runs = []; for (const [time, s, size] of pieces) { if (time > until) break; if (s.host !== "twin.venviewer.com") continue; const last = runs.at(-1); if (last?.s === s) { last.kb += size / 1000; last.to = time; } else runs.push({ s, kb: size / 1000, from: time, to: time }); }
row.runs = runs.map((r) => `${short(r.s)} ${t(r.from)}-${t(r.to)} ${Math.round(r.kb)}kB`); row.runMiddleKb = Math.round(runs.map((r) => r.kb).sort((a, b) => a - b)[Math.floor(runs.length / 2)] ?? 0); const sizes = pieces.filter(([, s]) => s.host === "twin.venviewer.com").map((p) => p[2]).sort((a, b) => a - b); row.pieceMiddle = sizes[Math.floor(sizes.length / 2)]; row.pieceMost = sizes.at(-1);
const { pictures, runs: all, ...rest } = row; console.log(JSON.stringify({ ...rest, runs: all.length }));
if (row.go === 1) { console.log(pictures.map((p) => `   ${p.what} | ${p.priority} | tree ${p.tree} (stream ${p.n}) | asked ${p.asked} answered ${p.answered} pieces ${p.firstPiece} to ${p.lastPiece} | ${p.kb} kB ${p.whole ? "whole" : `stopped ${p.stopped}, ${p.lateKb} kB after that`}`).join("\n")); console.log(`   on the line: ${all.slice(0, 60).join(" | ")}`); }
fs.writeFileSync(`${asIs}.json`, JSON.stringify(row)); fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
