// A built site on this machine, served as the live one is, with the real API of stack.mjs behind it. 10x win hunt.
//
//   node site.mjs --dist=<built site> --public=<worktree>/packages/web/public --port=5611 --api=3611 [--rtt=20] [--config=<vercel.json>]
//
//   the site:  https://site.localhost:<port>       (HTTP/2, Brotli, the cache rules and page addresses of vercel.json, ETag and 304)
//   the API:   https://api.localhost:<port + 1>    (HTTP/2, handed on to 127.0.0.1:<api>; the browser's permission request answered as the API answers it)
//
// Build with bench/build-site.mjs (the API address in it is put right for this port as it is served). rtt = milliseconds for one round trip on the line (two more on a new connection).
// How fast bytes come is the browser's side (Network.emulateNetworkConditions, latency 0, because the round trip is here).
// GET http://127.0.0.1:<port + 2>/log gives every request since the last /reset; /net?rtt=..&down=1 changes the line (down = nothing answers).
// Idea and certificate handling: the neighbouring lane's scripts/page-moves/server.mjs (T-1064). Listens on this machine only.
import { execFileSync } from "node:child_process";
import { createHash, X509Certificate } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import http2 from "node:http2";
import { extname, join, normalize, sep } from "node:path";
import { brotliCompressSync, constants } from "node:zlib";
import { HOME } from "../bench/home.mjs";

const args = Object.fromEntries(process.argv.slice(2).map((one) => { const [k, ...v] = one.replace(/^--/u, "").split("="); return [k, v.join("=")]; }));
const port = Number(args.port ?? 5611);
const apiPort = Number(args.api ?? 0);
const net = { rtt: Number(args.rtt ?? 0), down: false, apiDown: false };
const HERE = `${HOME}/bench/cert`;
if (!existsSync(join(HERE, "cert.pem"))) {
  mkdirSync(HERE, { recursive: true });
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "9", "-subj", "/CN=tenx", "-addext", "subjectAltName=DNS:*.localhost",
    "-keyout", join(HERE, "key.pem"), "-out", join(HERE, "cert.pem")], { stdio: "ignore", env: { ...process.env, MSYS_NO_PATHCONV: "1" } });
}
const cert = readFileSync(join(HERE, "cert.pem"));
const key = readFileSync(join(HERE, "key.pem"));
const spki = createHash("sha256").update(new X509Certificate(cert).publicKey.export({ type: "spki", format: "der" })).digest("base64");
writeFileSync(join(HERE, "spki.txt"), spki);

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".txt": "text/plain; charset=utf-8", ".json": "application/json", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json",
  ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".avif": "image/avif", ".ico": "image/x-icon", ".woff2": "font/woff2", ".mp4": "video/mp4", ".mp3": "audio/mpeg", ".glb": "model/gltf-binary", ".wasm": "application/wasm", ".bin": "application/octet-stream" };
const TEXT = new Set([".html", ".js", ".mjs", ".css", ".json", ".svg", ".webmanifest"]);

const config = args.config !== undefined && existsSync(args.config) ? JSON.parse(readFileSync(args.config, "utf8")) : { headers: [], rewrites: [] };
/** Vercel's path patterns: :name, :name*, :name(rule) and (rule), nothing else is used in this file. */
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
  // One build serves every port: the API address that was built in (port 5612) is answered with this server's own.
  if (text && bytes.includes("https://api.localhost:5612")) bytes = Buffer.from(bytes.toString("utf8").replaceAll("https://api.localhost:5612", `https://api.localhost:${port + 1}`));
  const one = { type: TYPES[extname(file)] ?? "application/octet-stream", text, body: text ? brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 6 } }) : bytes, size: bytes.length, etag: `W/"${createHash("md5").update(bytes).digest("hex")}"` };
  held.set(file, one);
  return one;
}

let log = [];
const began = performance.now();
const note = (row) => { log.push({ wall: Date.now(), at: Math.round(performance.now() - began), ...row }); };
function after(stream, extra, send) {
  const connecting = Math.max(0, (stream.session?.readyAt ?? 0) - performance.now());
  setTimeout(() => { if (!stream.destroyed) send(); }, connecting + net.rtt + extra);
}
const sessions = new Set();
function listen(at, onStream) {
  const server = http2.createSecureServer({ key, cert, allowHTTP1: false });
  server.on("session", (session) => {
    session.readyAt = performance.now() + 2 * net.rtt;
    sessions.add(session);
    session.on("close", () => sessions.delete(session));
    session.on("error", () => undefined);
  });
  server.on("stream", (stream, headers) => { stream.on("error", () => undefined); onStream(stream, headers); });
  return new Promise((done, failed) => { server.once("error", failed); server.listen(at, args.host ?? "127.0.0.1", () => { done(server); }); });
}

await listen(port, (stream, headers) => {
  if (net.down) return; // a line that has gone quiet: no answer, no refusal
  const path = new URL(headers[":path"], "https://site.localhost").pathname;
  let file = fileAt(path);
  if (file === null) {
    const rule = rewrites.find(([p]) => p.test(path));
    file = rule !== undefined ? fileAt(rule[1]) ?? fileAt("/index.html") : extname(path) === "" ? fileAt("/index.html") : null;
  }
  after(stream, 0, () => {
    if (file === null) { note({ what: "site", path, status: 404, bytes: 0 }); stream.respond({ ":status": 404, "content-type": "text/html" }); stream.end("not here"); return; }
    const one = read(file);
    if (headers["if-none-match"] === one.etag) { note({ what: "site", path, status: 304, bytes: 0 }); stream.respond({ ":status": 304, etag: one.etag, "cache-control": cacheFor(path) }); stream.end(); return; }
    const range = /^bytes=(\d+)-(\d*)$/u.exec(headers.range ?? "");
    if (range !== null && !one.text) {
      const from = Number(range[1]);
      const to = range[2] === "" ? one.body.length - 1 : Math.min(Number(range[2]), one.body.length - 1);
      note({ what: "site", path, status: 206, bytes: to - from + 1 });
      stream.respond({ ":status": 206, "content-type": one.type, "content-range": `bytes ${from}-${to}/${one.body.length}`, "accept-ranges": "bytes", "content-length": to - from + 1, "cache-control": cacheFor(path), etag: one.etag });
      stream.end(one.body.subarray(from, to + 1));
      return;
    }
    note({ what: "site", path, status: 200, bytes: one.body.length, size: one.size });
    stream.respond({ ":status": 200, "content-type": one.type, "content-length": one.body.length, "cache-control": cacheFor(path), etag: one.etag, "cross-origin-opener-policy": "same-origin", ...(one.text ? { "content-encoding": "br" } : { "accept-ranges": "bytes" }) });
    stream.end(one.body);
  });
});

let turn = 0;
await listen(port + 1, (stream, headers) => {
  if (net.down || net.apiDown) return;
  const path = headers[":path"];
  const method = headers[":method"];
  const allowed = { "access-control-allow-origin": headers.origin ?? "*", "access-control-allow-credentials": "true", vary: "Origin" };
  if (method === "OPTIONS") {
    after(stream, 0, () => {
      note({ what: "ask-first", path, status: 204, bytes: 0 });
      stream.respond({ ...allowed, ":status": 204, "access-control-max-age": "7200", "access-control-allow-methods": "GET, HEAD, POST, PUT, PATCH, DELETE", "access-control-allow-headers": headers["access-control-request-headers"] ?? "*" });
      stream.end();
    });
    return;
  }
  const started = performance.now();
  turn += 1;
  // One person may ask 100 times a minute; the bench asks for one page again and again, so each request comes from a made-up address of its own.
  const on = Object.fromEntries(Object.entries(headers).filter(([name]) => !name.startsWith(":") && !["connection", "host"].includes(name)));
  const upstream = http.request({ host: "127.0.0.1", port: apiPort, method, path, headers: { ...on, host: `127.0.0.1:${apiPort}`, "x-forwarded-for": `10.9.${(turn >> 8) & 255}.${turn & 255}` } }, (answer) => {
    const parts = [];
    answer.on("data", (c) => parts.push(c));
    answer.on("end", () => {
      const body = Buffer.concat(parts);
      const ms = Math.round((performance.now() - started) * 10) / 10;
      after(stream, 0, () => {
        note({ what: "api", method, path, status: answer.statusCode, bytes: body.length, ms });
        const out = Object.fromEntries(Object.entries(answer.headers).filter(([name]) => !["connection", "keep-alive", "transfer-encoding", "content-length"].includes(name)));
        stream.respond({ ...out, ...allowed, ":status": answer.statusCode, "content-length": body.length });
        stream.end(body);
      });
    });
  });
  upstream.on("error", () => { stream.respond({ ...allowed, ":status": 502 }); stream.end(); });
  stream.pipe(upstream);
});

http.createServer((request, response) => {
  const url = new URL(request.url ?? "/", "http://x");
  if (url.pathname === "/reset") log = [];
  if (url.pathname === "/net") { for (const [k, v] of url.searchParams) net[k] = k === "rtt" ? Number(v) : v === "1"; if (url.searchParams.get("cut") === "1") for (const s of sessions) s.destroy(); }
  response.writeHead(200, { "content-type": "application/json" });
  response.end(JSON.stringify(url.pathname === "/log" ? log : { net, spki }));
}).listen(port + 2, "127.0.0.1");
process.stdout.write(`${JSON.stringify({ ready: true, site: `https://site.localhost:${port}`, api: `https://api.localhost:${port + 1}`, spki })}\n`);
