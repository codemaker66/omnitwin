// A built site with the real API behind it, live connections included. 10x win hunt, part background, 24 Dec 2026.
// Like bench/site.mjs (HTTP/2, Brotli), but the API address also passes WebSockets on, and the API can be taken away in three ways.
//
//   node front.mjs --dist=<built site> --public=<packages/web/public> --config=<vercel.json> --port=5690 --api=3629 [--rtt=20] [--address=same|each]
//
//   site https://site.localhost:<port>   API https://api.localhost:<port + 1> (wss there too)   side door http://127.0.0.1:<port + 2>
//   --address=same  every request comes from one public address, as a whole office behind one line does (the default)
//   --address=each  each request from an address of its own (the limiter never counts two together)
//   side door: /log, /reset, /net?api=up|gone|silent (gone = 502 and refused sockets, as the host answers while a server is away; silent = no answer at all)&cut=1 (end every open socket)
import { createHash, X509Certificate } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import http from "node:http";
import http2 from "node:http2";
import { connect } from "node:net";
import { extname, join, normalize, sep } from "node:path";
import { brotliCompressSync, constants } from "node:zlib";

const args = Object.fromEntries(process.argv.slice(2).map((one) => { const [k, ...v] = one.replace(/^--/u, "").split("="); return [k, v.join("=")]; }));
const port = Number(args.port ?? 5690);
const apiPort = Number(args.api);
const net = { rtt: Number(args.rtt ?? 0), api: "up" };
const HERE = args.cert ?? join(import.meta.dirname, "cert");
if (!existsSync(join(HERE, "cert.pem"))) {
  mkdirSync(HERE, { recursive: true });
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "9", "-subj", "/CN=tenx", "-addext", "subjectAltName=DNS:*.localhost",
    "-keyout", join(HERE, "key.pem"), "-out", join(HERE, "cert.pem")], { stdio: "ignore", env: { ...process.env, MSYS_NO_PATHCONV: "1" } });
}
const cert = readFileSync(join(HERE, "cert.pem"));
const key = readFileSync(join(HERE, "key.pem"));
writeFileSync(join(HERE, "spki.txt"), createHash("sha256").update(new X509Certificate(cert).publicKey.export({ type: "spki", format: "der" })).digest("base64"));

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json",
  ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".avif": "image/avif", ".ico": "image/x-icon", ".woff2": "font/woff2", ".mp4": "video/mp4", ".mp3": "audio/mpeg", ".glb": "model/gltf-binary", ".wasm": "application/wasm", ".bin": "application/octet-stream" };
const TEXT = new Set([".html", ".js", ".mjs", ".css", ".json", ".svg", ".webmanifest"]);
const config = args.config !== undefined && existsSync(args.config) ? JSON.parse(readFileSync(args.config, "utf8")) : { headers: [], rewrites: [] };
const pattern = (source) => new RegExp(`^${source.replace(/:(\w+)\(([^)]*)\)/gu, "($2)").replace(/:(\w+)\*/gu, "(.*)").replace(/:(\w+)/gu, "([^/]+)")}$`, "u");
const cacheRules = (config.headers ?? []).filter((h) => h.has === undefined).flatMap((h) => h.headers.filter((x) => x.key.toLowerCase() === "cache-control").map((x) => [pattern(h.source), x.value]));
const rewrites = (config.rewrites ?? []).filter((r) => r.has === undefined).map((r) => [pattern(r.source), r.destination]);
const cacheFor = (path) => { let found = "public, max-age=0, must-revalidate"; for (const [rule, value] of cacheRules) if (rule.test(path)) found = value; return found; };
const roots = [args.dist, args.public].filter((r) => r !== undefined && r !== "").map(normalize);
const held = new Map();
function fileAt(path) {
  for (const root of roots) {
    let file;
    try { file = normalize(join(root, decodeURIComponent(path))); } catch { return null; }
    if (file.startsWith(root + sep) && existsSync(file) && statSync(file).isFile()) return file;
  }
  return null;
}
function read(file) {
  const known = held.get(file);
  if (known !== undefined) return known;
  const text = TEXT.has(extname(file));
  let bytes = readFileSync(file);
  if (text && bytes.includes("https://api.localhost:5612")) bytes = Buffer.from(bytes.toString("utf8").replaceAll("https://api.localhost:5612", `https://api.localhost:${port + 1}`));
  const one = { type: TYPES[extname(file)] ?? "application/octet-stream", text, body: text ? brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 4 } }) : bytes };
  held.set(file, one);
  return one;
}

let log = [];
const began = Date.now();
const note = (row) => { log.push({ at: Date.now() - began, ...row }); if (log.length > 200_000) log = log.slice(-100_000); };
const after = (stream, send) => { setTimeout(() => { if (!stream.destroyed) send(); }, net.rtt); };
const listen = (server, at) => new Promise((done, failed) => { server.once("error", failed); server.listen(at, "127.0.0.1", () => { done(server); }); });

const site = http2.createSecureServer({ key, cert, allowHTTP1: false });
site.on("sessionError", () => undefined);
site.on("stream", (stream, headers) => {
  stream.on("error", () => undefined);
  const path = new URL(headers[":path"], "https://site.localhost").pathname;
  let file = fileAt(path);
  if (file === null) {
    const rule = rewrites.find(([p]) => p.test(path));
    file = rule !== undefined ? fileAt(rule[1]) ?? fileAt("/index.html") : extname(path) === "" ? fileAt("/index.html") : null;
  }
  after(stream, () => {
    if (file === null) { stream.respond({ ":status": 404 }); stream.end("not here"); return; }
    const one = read(file);
    stream.respond({ ":status": 200, "content-type": one.type, "content-length": one.body.length, "cache-control": cacheFor(path), ...(one.text ? { "content-encoding": "br" } : {}) });
    stream.end(one.body);
  });
});
await listen(site, port);

let turn = 0;
const address = () => { turn += 1; return args.address === "each" ? `10.9.${(turn >> 8) & 255}.${turn & 255}` : "203.0.113.7"; };
const api = http2.createSecureServer({ key, cert, allowHTTP1: true });
api.on("sessionError", () => undefined);
api.on("stream", (stream, headers) => {
  stream.on("error", () => undefined);
  const path = headers[":path"];
  const method = headers[":method"];
  const allowed = { "access-control-allow-origin": headers.origin ?? "*", "access-control-allow-credentials": "true", vary: "Origin" };
  if (net.api === "silent") { note({ method, path, status: "silent" }); return; }
  if (method === "OPTIONS") {
    after(stream, () => {
      note({ method, path, status: 204, bytes: 0 });
      stream.respond({ ...allowed, ":status": net.api === "gone" ? 502 : 204, "access-control-max-age": "7200", "access-control-allow-methods": "GET, HEAD, POST, PUT, PATCH, DELETE", "access-control-allow-headers": headers["access-control-request-headers"] ?? "*" });
      stream.end();
    });
    return;
  }
  // The host answers for a server that is away; its answer carries no permission for the page to read it.
  if (net.api === "gone") { after(stream, () => { note({ method, path, status: 502 }); stream.respond({ ":status": 502 }); stream.end(); }); return; }
  const started = performance.now();
  const on = Object.fromEntries(Object.entries(headers).filter(([name]) => !name.startsWith(":") && !["connection", "host"].includes(name)));
  // A real sign-in token lives a minute, so its text changes; the made-up one never would. This gives it a new text every so many seconds.
  if (Number(args.fresh ?? 0) > 0 && /^Bearer \{/u.test(on.authorization ?? "")) on.authorization = on.authorization.replace(/\}$/u, `,"turn":${Math.floor(Date.now() / 1000 / Number(args.fresh))}}`);
  const upstream = http.request({ host: "127.0.0.1", port: apiPort, method, path, headers: { ...on, host: `127.0.0.1:${apiPort}`, "x-forwarded-for": address() } }, (answer) => {
    const parts = [];
    answer.on("data", (c) => parts.push(c));
    answer.on("end", () => {
      const body = Buffer.concat(parts);
      note({ method, path, status: answer.statusCode, bytes: body.length, ms: Math.round(performance.now() - started) });
      after(stream, () => {
        const out = Object.fromEntries(Object.entries(answer.headers).filter(([name]) => !["connection", "keep-alive", "transfer-encoding", "content-length"].includes(name)));
        stream.respond({ ...out, ...allowed, ":status": answer.statusCode, "content-length": body.length });
        stream.end(body);
      });
    });
  });
  upstream.on("error", () => { note({ method, path, status: 502 }); if (!stream.destroyed) { stream.respond({ ":status": 502 }); stream.end(); } });
  stream.pipe(upstream);
});
const lines = new Set();
// --line=stand-in: the live line is answered here and not by the API, with the real server's own frames: hello, a ping every 20 s, a pong for every ping of the page's, and now and then
// a colleague's change. /line?speed=160&from=<ms> makes its clock and its day run that much faster from that moment; /line?burst=<frames per second>&speed=1 sends the quiet frames of a day quickly.
const day = { speed: 1, from: Date.now(), at: Date.now(), changesEveryMs: 12 * 60_000, timers: [], sent: 0, heard: 0, changes: 0 };
const dayNow = () => day.at + (Date.now() - day.from) * day.speed;
const talk = new Set();
const V = "7a000000-0000-4000-8000-000000000001";
const tellAll = (frame) => { for (const w of talk) { day.sent += 1; w.send(JSON.stringify({ ...frame, serverNowMs: Math.round(dayNow()) })); } };
function dayRuns() {
  for (const t of day.timers) clearInterval(t);
  day.timers = [];
  if (day.burst < 0) return; // a still line, to compare with
  if (day.burst > 0) { let n = 0; day.timers.push(setInterval(() => { n += 1; tellAll({ type: n % 7 < 3 ? "ping" : "pong" }); }, 1000 / day.burst)); return; }
  day.timers.push(setInterval(() => { tellAll({ type: "ping" }); }, 20_000 / day.speed));
  if (day.speed > 1) day.timers.push(setInterval(() => { day.changes += 1; tellAll({ type: "diary.event", kind: "booking.updated", bookingId: args.booking ?? V, actorUserId: null, at: new Date(dayNow()).toISOString() }); }, day.changesEveryMs / day.speed));
}
let lineServer = null;
if (args.line === "stand-in") {
  const { createRequire } = await import("node:module");
  const need = createRequire(`${process.env.TENX_TREE}/packages/api/package.json`);
  const { WebSocketServer } = createRequire(need.resolve("@fastify/websocket"))("ws");
  lineServer = new WebSocketServer({ noServer: true });
  dayRuns();
}
const standIn = (request, socket, head) => { lineServer.handleUpgrade(request, socket, head, (w) => {
  w.on("error", () => undefined); w.on("close", () => { talk.delete(w); });
  w.on("message", (m) => {
    day.heard += 1;
    const d = JSON.parse(String(m));
    if (d.type === "auth") { talk.add(w); w.send(JSON.stringify({ type: "hello", venueId: V, presence: [{ userId: "7a000000-0000-4000-8000-000000000011", name: "Made Up", role: "admin", devices: ["desk"] }], serverNowMs: Math.round(dayNow()) })); }
    else if (d.type === "ping") { day.sent += 1; w.send(JSON.stringify({ type: "pong", serverNowMs: Math.round(dayNow()) })); }
  });
}); };
api.on("upgrade", (request, socket, head) => {
  socket.on("error", () => undefined);
  if (lineServer !== null) { note({ method: "WS", path: request.url, status: 101 }); standIn(request, socket, head); return; }
  if (net.api === "silent") { note({ method: "WS", path: request.url, status: "silent" }); return; }
  if (net.api === "gone") { note({ method: "WS", path: request.url, status: 502 }); socket.end("HTTP/1.1 502 Bad Gateway\r\ncontent-length: 0\r\nconnection: close\r\n\r\n"); return; }
  note({ method: "WS", path: request.url, status: 101 });
  const server = connect(apiPort, "127.0.0.1");
  server.setNoDelay(true);
  server.on("connect", () => {
    const words = Object.entries({ ...request.headers, host: `127.0.0.1:${apiPort}`, "x-forwarded-for": address() }).map(([k, v]) => `${k}: ${v}`).join("\r\n");
    server.write(`${request.method} ${request.url} HTTP/1.1\r\n${words}\r\n\r\n`);
    if (head.length > 0) server.write(head);
    server.pipe(socket); socket.pipe(server);
  });
  const end = () => { lines.delete(socket); socket.destroy(); server.destroy(); };
  server.on("error", end); server.on("close", end); socket.on("close", end);
  lines.add(socket);
});
await listen(api, port + 1);

await listen(http.createServer((request, response) => {
  const url = new URL(request.url ?? "/", "http://x");
  if (url.pathname === "/reset") log = [];
  if (url.pathname === "/line") {
    // The page's hurried clock is reckoned in just this way, so that the two always tell the same time.
    const from = Number(url.searchParams.get("from") ?? Date.now());
    day.at = url.searchParams.has("at") ? Number(url.searchParams.get("at")) : day.at + (from - day.from) * day.speed;
    day.from = from; day.speed = Number(url.searchParams.get("speed") ?? day.speed); day.burst = Number(url.searchParams.get("burst") ?? 0);
    dayRuns();
    response.writeHead(200, { "content-type": "application/json" }); response.end(JSON.stringify({ ...day, timers: day.timers.length, lines: talk.size })); return;
  }
  if (url.pathname === "/net") {
    if (url.searchParams.has("api")) net.api = url.searchParams.get("api");
    if (url.searchParams.has("rtt")) net.rtt = Number(url.searchParams.get("rtt"));
    if (url.searchParams.get("cut") === "1") for (const line of lines) line.destroy();
  }
  response.writeHead(200, { "content-type": "application/json" });
  response.end(JSON.stringify(url.pathname === "/log" ? log : { net, sockets: lines.size, now: Date.now() - began }));
}), port + 2);
process.stdout.write(`${JSON.stringify({ ready: true, port })}\n`);
